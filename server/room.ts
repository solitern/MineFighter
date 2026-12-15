import { Bot, type BotLevel } from '../src/core/bot.ts';
import type { Match } from '../src/core/match.ts';
import { createMatch } from '../src/core/modes.ts';
import { MAX_SEATS, type ClientMsg, type RoomInfo, type ServerMsg } from '../src/core/protocol.ts';
import { MODES, PRESETS, type Action, type ModeId, type SizeId } from '../src/core/types.ts';

/** 对局中断线保留席位的时间 */
export const GRACE_MS = 20_000;
/** 大厅里断线保留席位的时间：要够玩家切出去发邀请链接 */
export const LOBBY_GRACE_MS = 180_000;
/** 大厅无人操作多久后关闭 */
export const IDLE_MS = 600_000;
const TICK_MS = 50;
const BOT_LEVELS: readonly BotLevel[] = ['easy', 'normal', 'hard'];

/** 传输层只需能发消息，房间逻辑不关心它是不是 WebSocket。 */
export interface Link { send(msg: ServerMsg): void; }

/** 均匀随机整数 [0, max)，用 Web Crypto，Node 与 Cloudflare 通用 */
export function randomInt(max: number): number {
  return Math.floor((crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32) * max);
}
const newToken = () => crypto.randomUUID() + crypto.randomUUID();

export interface Seat { name: string; token: string; link: Link | null; bot: BotLevel | null; goneAt: number; }

export class Room {
  readonly seats: Seat[] = [];
  private match: Match | null = null;
  /** 开局时的座位快照；中途有人离开也不影响编号 */
  private players: Seat[] = [];
  private bots: (Bot | null)[] = [];
  private sent: string[] = [];
  private last = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private activeAt = Date.now();

  constructor(readonly code: string, public mode: ModeId, public size: SizeId) {}

  get playing(): boolean { return !!this.match; }
  /** 没有真人席位（含断线保留中的）时房间可以回收 */
  get empty(): boolean { return !this.seats.some((s) => !s.bot); }
  /** 房主：第一位在线真人；都不在线则第一位真人 */
  private get host(): Seat | undefined { return this.seats.find((s) => s.link) ?? this.seats.find((s) => !s.bot); }

  info(): RoomInfo {
    const { host } = this;
    return { code: this.code, mode: this.mode, size: this.size, playing: this.playing, seats: this.seats.map((s) => ({ name: s.name, bot: s.bot, online: !!s.bot || !!s.link, host: s === host })) };
  }

  private broadcastRoom(): void {
    const room = this.info();
    this.seats.forEach((s, you) => s.link?.send({ t: 'room', room, you }));
  }

  join(name: string, link: Link): Seat {
    this.activeAt = Date.now();
    const seat: Seat = { name: this.unique(name), token: newToken(), link, bot: null, goneAt: 0 };
    this.seats.push(seat);
    link.send({ t: 'joined', code: this.code, token: seat.token });
    this.broadcastRoom();
    return seat;
  }

  private unique(name: string): string {
    let out = name, k = 2;
    while (this.seats.some((s) => s.name === out)) out = `${name}${k++}`;
    return out;
  }

  rejoin(token: string, link: Link): Seat | null {
    const seat = this.seats.find((s) => s.token === token && !s.bot);
    if (!seat) return null;
    seat.link = link;
    seat.goneAt = 0;
    link.send({ t: 'joined', code: this.code, token });
    this.broadcastRoom();
    const you = this.players.indexOf(seat);
    if (this.match && you >= 0) this.sendStart(seat, you);
    return seat;
  }

  /** 断线：席位先保留，到期由 advance（对局中）或 sweep（大厅）清掉。 */
  drop(seat: Seat, link: Link): void {
    if (seat.link !== link) return;
    seat.link = null;
    seat.goneAt = Date.now();
    this.broadcastRoom();
  }

  leave(seat: Seat): void {
    const i = this.seats.indexOf(seat);
    if (i < 0) return;
    this.seats.splice(i, 1);
    seat.link = null;
    const p = this.players.indexOf(seat);
    if (this.match && p >= 0) { this.match.forfeit(p); this.flush(); }
    if (this.empty) this.stop();
    this.broadcastRoom();
  }

  /** 每隔几秒调用：清掉大厅里断线太久的人，关闭闲置的大厅。 */
  sweep(now = Date.now()): void {
    if (this.match) { this.activeAt = now; return; }
    for (const s of this.seats.filter((x) => !x.bot && !x.link && now - x.goneAt > LOBBY_GRACE_MS)) this.leave(s);
    if (now - this.activeAt <= IDLE_MS) return;
    for (const s of this.seats.filter((x) => !x.bot)) {
      s.link?.send({ t: 'error', code: 'gone', msg: '房间太久没人操作，已关闭' });
      this.leave(s);
    }
  }

  handle(seat: Seat, m: ClientMsg): void {
    const host = this.host === seat;
    this.activeAt = Date.now();
    switch (m.t) {
      case 'act': {
        const p = this.players.indexOf(seat);
        if (this.match && p >= 0) { this.advance(); this.match?.act(p, m.action); this.flush(); }
        break;
      }
      case 'mode': if (host && !this.match) { this.mode = m.mode; this.broadcastRoom(); } break;
      case 'size': if (host && !this.match) { this.size = m.size; this.broadcastRoom(); } break;
      case 'bot':
        if (!host || this.match) break;
        if (m.level && this.seats.length < MAX_SEATS) this.seats.push({ name: this.unique('木人'), token: '', link: null, bot: m.level, goneAt: 0 });
        else if (!m.level) { const i = this.seats.findLastIndex((s) => s.bot); if (i >= 0) this.seats.splice(i, 1); }
        this.broadcastRoom();
        break;
      case 'start':
        if (!host || this.match || this.seats.filter((s) => s.bot || s.link).length < 2) break;
        for (const s of this.seats.filter((x) => !x.bot && !x.link)) this.leave(s);
        this.start();
        break;
      case 'leave': this.leave(seat); break;
    }
  }

  private start(): void {
    const seed = randomInt(2 ** 32);
    this.match = createMatch(this.mode, this.seats.length, this.size, seed);
    this.players = [...this.seats];
    this.bots = this.players.map((s) => (s.bot ? new Bot(s.bot, this.match!, randomInt(2 ** 32)) : null));
    this.sent = this.players.map((_, p) => JSON.stringify(this.match!.view(p)));
    this.last = performance.now();
    this.players.forEach((s, p) => this.sendStart(s, p));
    this.broadcastRoom();
    this.timer = setInterval(() => { this.advance(); this.flush(); }, TICK_MS);
  }

  private sendStart(seat: Seat, you: number): void {
    const m = this.match!;
    seat.link?.send({ t: 'start', you, mode: m.mode, n: m.n, limitMs: m.preset.limitMs, names: this.players.map((s) => s.name), time: m.time, views: this.players.map((_, p) => m.view(p)) });
  }

  private advance(): void {
    const m = this.match;
    if (!m) return;
    const now = performance.now();
    m.step(now - this.last);
    this.last = now;
    this.bots.forEach((b, p) => {
      const a = b && m.time > 0 ? b.update(m.time, m.view(p), p) : null;
      if (a) m.act(p, a);
    });
    this.players.forEach((s, p) => { if (!s.bot && !s.link && s.goneAt && Date.now() - s.goneAt > GRACE_MS) m.forfeit(p); });
  }

  private flush(): void {
    const m = this.match;
    if (!m) return;
    const events = m.drain(), views: Record<number, ReturnType<Match['view']>> = {};
    let changed = events.length > 0;
    this.players.forEach((_, p) => {
      const v = m.view(p), s = JSON.stringify(v);
      if (s !== this.sent[p]) { this.sent[p] = s; views[p] = v; changed = true; }
    });
    if (changed) for (const s of this.players) s.link?.send({ t: 'tick', time: m.time, events, views });
    if (!m.over) return;
    this.stop();
    this.activeAt = Date.now();
    this.broadcastRoom();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.match = null;
    this.players = [];
  }
}

/** 校验来自网络的消息，非法则返回 null。 */
export function parse(raw: string): ClientMsg | null {
  let m: Record<string, unknown>;
  try { m = JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  const size = (s: unknown): s is SizeId => typeof s === 'string' && Object.hasOwn(PRESETS, s);
  const mode = (s: unknown): s is ModeId => MODES.includes(s as ModeId);
  const name = (s: unknown) => (typeof s === 'string' ? s.replace(/[\p{C}]/gu, '').trim().slice(0, 10) : '') || '无名';
  const code = (s: unknown) => (typeof s === 'string' ? s : '').slice(0, 8);
  switch (m.t) {
    case 'create': return mode(m.mode) && size(m.size) ? { t: 'create', name: name(m.name), mode: m.mode, size: m.size } : null;
    case 'join': return { t: 'join', code: code(m.code), name: name(m.name) };
    case 'rejoin': return typeof m.token === 'string' ? { t: 'rejoin', code: code(m.code), token: m.token } : null;
    case 'mode': return mode(m.mode) ? { t: 'mode', mode: m.mode } : null;
    case 'size': return size(m.size) ? { t: 'size', size: m.size } : null;
    case 'bot': return m.level === null || BOT_LEVELS.includes(m.level as BotLevel) ? { t: 'bot', level: m.level as BotLevel | null } : null;
    case 'ping': return { t: 'ping' };
    case 'start': return { t: 'start' };
    case 'leave': return { t: 'leave' };
    case 'act': {
      const a = m.action as Record<string, unknown> | null;
      if (!a || typeof a !== 'object') return null;
      let action: Action;
      if ((a.a === 'dig' || a.a === 'defuse') && Number.isInteger(a.i)) action = { a: a.a, i: a.i as number };
      else if (a.a === 'target' && (a.to === null || Number.isInteger(a.to))) action = { a: 'target', to: a.to as number | null };
      else return null;
      return { t: 'act', action };
    }
    default: return null;
  }
}
