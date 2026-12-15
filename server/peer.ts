import { MAX_SEATS, type ServerMsg } from '../src/core/protocol.ts';
import type { ModeId, SizeId } from '../src/core/types.ts';
import { parse, type Link, type Room, type Seat } from './room.ts';

const MAX_MSGS_PER_SEC = 60, MAX_BYTES = 2048;
/** 多久没收到任何消息就视为断线。大厅放宽，因为后台标签页的定时器会被浏览器降到每分钟一次。 */
const SILENT_PLAYING_MS = 30_000, SILENT_LOBBY_MS = 90_000;

/** 由平台外壳提供：如何新建与查找房间 */
export interface Rooms { create(mode: ModeId, size: SizeId): Room | null; find(code: string): Room | undefined; }

/** 一条连接的会话逻辑，与具体的 WebSocket 实现无关。 */
export class Peer {
  private room: Room | null = null;
  private seat: Seat | null = null;
  private windowAt = 0;
  private count = 0;
  private seenAt = Date.now();

  constructor(private link: Link, private rooms: Rooms, private hangUp: () => void) {}

  message(raw: string): void {
    const now = this.seenAt = Date.now();
    if (now - this.windowAt > 1000) { this.windowAt = now; this.count = 0; }
    if (++this.count > MAX_MSGS_PER_SEC || raw.length > MAX_BYTES) { this.hangUp(); return; }
    const m = parse(raw);
    if (!m) { this.fail('bad', '无法识别的消息'); return; }
    if (m.t === 'ping') return;
    if (m.t !== 'create' && m.t !== 'join' && m.t !== 'rejoin') {
      if (this.room && this.seat) this.room.handle(this.seat, m);
      if (m.t === 'leave') this.room = this.seat = null;
      return;
    }
    if (this.room && this.seat) { this.room.leave(this.seat); this.room = this.seat = null; }
    if (m.t === 'create') {
      this.room = this.rooms.create(m.mode, m.size);
      if (this.room) this.seat = this.room.join(m.name, this.link);
      else this.fail('full', '服务器房间已满，请稍后再试');
      return;
    }
    const r = this.rooms.find(m.code);
    if (!r || r.empty) { this.fail('gone', m.t === 'join' ? '没有这个房间，请核对房号' : '房间已关闭'); return; }
    if (m.t === 'rejoin') {
      this.seat = r.rejoin(m.token, this.link);
      if (this.seat) this.room = r; else this.fail('gone', '对局已结束或席位已失效');
      return;
    }
    if (r.playing) { this.fail('playing', '这个房间正在对局，请等这局结束'); return; }
    if (r.seats.length >= MAX_SEATS) { this.fail('full', '房间已满（最多 3 人）'); return; }
    this.room = r;
    this.seat = r.join(m.name, this.link);
  }

  closed(): void {
    if (this.room && this.seat) this.room.drop(this.seat, this.link);
    this.room = this.seat = null;
  }

  /** 定期调用，挂断长时间没有动静的连接 */
  check(now = Date.now()): void {
    if (now - this.seenAt > (this.room?.playing ? SILENT_PLAYING_MS : SILENT_LOBBY_MS)) this.hangUp();
  }

  private fail(code: Extract<ServerMsg, { t: 'error' }>['code'], msg: string): void { this.link.send({ t: 'error', code, msg }); }
}
