import type { ClientMsg, RoomInfo, ServerMsg } from '../core/protocol.ts';
import type { Action, GameEvent, ModeId, PlayerView } from '../core/types.ts';
import type { Session } from './session.ts';

const SAVED = 'ms.seat';

/** 默认连当前网页所在的服务器；网页与服务分开部署时用 VITE_SERVER 指定。 */
function url(first: ClientMsg): string {
  const env = import.meta.env.VITE_SERVER as string | undefined;
  const base = env || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  // 公网上每个房间是独立实例，要靠网址里的房号找到它；不带房号表示新建
  return 'code' in first ? `${base}?code=${encodeURIComponent(first.code)}` : base;
}

export interface NetHandlers {
  onRoom(room: RoomInfo, you: number): void;
  onStart(session: NetSession): void;
  onError(msg: string, fatal: boolean): void;
  onLink(up: boolean): void;
}

export class NetSession implements Session {
  readonly mode: ModeId; readonly n: number; readonly limitMs: number; readonly names: string[]; readonly locals: number[];
  views: PlayerView[];
  private offset: number;
  private queue: GameEvent[] = [];

  constructor(m: Extract<ServerMsg, { t: 'start' }>, private send: (m: ClientMsg) => void) {
    this.mode = m.mode; this.n = m.n; this.limitMs = m.limitMs; this.names = m.names; this.locals = [m.you]; this.views = m.views;
    this.offset = m.time - performance.now();
  }

  get time(): number { return performance.now() + this.offset; }

  receive(m: Extract<ServerMsg, { t: 'tick' }>): void {
    // 延迟越小的样本越可信：偏移变大立即采纳，变小则缓慢跟随
    const o = m.time - performance.now();
    this.offset = o > this.offset ? o : this.offset + (o - this.offset) * 0.05;
    this.queue.push(...m.events);
    for (const [p, v] of Object.entries(m.views)) this.views[Number(p)] = v;
  }

  act(_p: number, action: Action): void { this.send({ t: 'act', action }); }
  poll(): GameEvent[] { const q = this.queue; this.queue = []; return q; }
}

/** 一条到服务器的连接，断线后自动用席位令牌重连。 */
export class Net {
  private ws: WebSocket | null = null;
  private session: NetSession | null = null;
  private seat: { code: string; token: string } | null = null;
  private closed = false;
  private retries = 0;
  private beat = window.setInterval(() => this.send({ t: 'ping' }), 10_000);

  constructor(private on: NetHandlers) {}

  /** 上次刷新或断开时留下的席位 */
  static saved(): { code: string; token: string } | null {
    try { return JSON.parse(sessionStorage.getItem(SAVED) ?? 'null') as { code: string; token: string } | null; } catch { return null; }
  }

  open(first: ClientMsg): void {
    // 刷新后的第一次重连也可能碰上网络抖动，先记住席位才会继续重试
    if (first.t === 'rejoin') this.seat = { code: first.code, token: first.token };
    const ws = new WebSocket(url(first));
    let opened = false;
    this.ws = ws;
    const slow = setTimeout(() => { if (!opened) ws.close(); }, 8000);
    ws.onopen = () => { opened = true; clearTimeout(slow); this.on.onLink(true); ws.send(JSON.stringify(first)); };
    ws.onmessage = (e) => this.receive(JSON.parse(String(e.data)) as ServerMsg);
    ws.onclose = () => {
      clearTimeout(slow);
      if (this.closed || this.ws !== ws) return;
      this.on.onLink(false);
      const n = ++this.retries;
      if (!this.seat) {
        // 还没连上就断了，请求并未送出，可以放心再试
        if (opened || n > 3) this.on.onError('连不上对战服务器，请稍后再试', true);
        else setTimeout(() => { if (!this.closed) this.open(first); }, 400 * n);
        return;
      }
      if (n > 12) { this.on.onError('与服务器断开太久，已离开房间', true); return; }
      const { code, token } = this.seat;
      setTimeout(() => { if (!this.closed) this.open({ t: 'rejoin', code, token }); }, Math.min(400 * n, 2500));
    };
  }

  send = (m: ClientMsg): void => { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); };

  private receive(m: ServerMsg): void {
    switch (m.t) {
      case 'joined':
        this.retries = 0;
        this.seat = { code: m.code, token: m.token };
        sessionStorage.setItem(SAVED, JSON.stringify(this.seat));
        break;
      case 'room': this.on.onRoom(m.room, m.you); break;
      case 'start': this.session = new NetSession(m, this.send); this.on.onStart(this.session); break;
      case 'tick': this.session?.receive(m); break;
      case 'error': this.on.onError(m.msg, m.code !== 'bad'); break;
    }
  }

  close(): void {
    this.closed = true;
    this.on.onLink(true);
    clearInterval(this.beat);
    sessionStorage.removeItem(SAVED);
    this.send({ t: 'leave' });
    this.ws?.close();
  }
}
