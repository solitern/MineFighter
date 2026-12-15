import { DurableObject } from 'cloudflare:workers';
import type { ModeId, SizeId } from '../src/core/types.ts';
import { Peer } from './peer.ts';
import { randomInt, Room } from './room.ts';

interface Env { ROOMS: DurableObjectNamespace<RoomObject>; CONNECT_LIMIT: RateLimit; }

const SWEEP_MS = 10_000;

/** 一个房间一个实例，名字就是房号。只用内存，不写存储。 */
export class RoomObject extends DurableObject<Env> {
  private room: Room | null = null;
  private peers = new Set<Peer>();
  private sweeper: ReturnType<typeof setInterval> | null = null;

  override async fetch(req: Request): Promise<Response> {
    const params = new URL(req.url).searchParams, code = params.get('code')!;
    const busy = this.peers.size > 0 || (this.room !== null && !this.room.empty);
    if (params.has('new') && busy) return new Response(null, { status: 409 });

    const { 0: client, 1: ws } = new WebSocketPair();
    ws.accept();
    const peer = new Peer(
      { send: (m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); } },
      { find: (c) => (c === code ? this.room ?? undefined : undefined), create: (mode: ModeId, size: SizeId) => (this.room && !this.room.empty ? null : (this.room = new Room(code, mode, size))) },
      () => { ws.close(1008); gone(); },
    );
    const gone = () => { if (this.peers.delete(peer)) peer.closed(); };
    this.peers.add(peer);
    ws.addEventListener('message', (e) => { if (typeof e.data === 'string') peer.message(e.data); });
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);
    this.sweeper ??= setInterval(() => this.sweep(), SWEEP_MS);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** 没人也没连接时停掉定时器，实例随后被系统回收，不再计时长。 */
  private sweep(): void {
    for (const p of this.peers) p.check();
    this.room?.sweep();
    if (this.room?.empty) this.room = null;
    if (this.room || this.peers.size || !this.sweeper) return;
    clearInterval(this.sweeper);
    this.sweeper = null;
  }
}

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname !== '/ws') return new Response('Not found', { status: 404 });
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    if (req.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    const { success } = await env.CONNECT_LIMIT.limit({ key: req.headers.get('cf-connecting-ip') ?? 'local' });
    if (!success) return new Response('Too many connections', { status: 429 });

    const enter = (code: string, fresh: boolean) => {
      const to = new URL('/ws', url);
      to.searchParams.set('code', code);
      if (fresh) to.searchParams.set('new', '1');
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(to, req));
    };
    const code = url.searchParams.get('code');
    if (code !== null) return /^\d{4}$/.test(code) ? enter(code, false) : new Response('Bad code', { status: 400 });
    for (let k = 0; k < 6; k++) {
      const res = await enter(String(1000 + randomInt(9000)), true);
      if (res.status !== 409) return res;
    }
    return new Response('Busy', { status: 503 });
  },
} satisfies ExportedHandler<Env>;
