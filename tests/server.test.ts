import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../src/core/protocol.ts';
import { HIDDEN } from '../src/core/solver.ts';
import { IDLE_MS, LOBBY_GRACE_MS, Room } from '../server/room.ts';
import { createApp } from '../server/app.ts';

const server = createApp(resolve(import.meta.dirname, '../public'));
let port = 0;
beforeAll(() => new Promise<void>((ok) => server.listen(0, () => { port = (server.address() as AddressInfo).port; ok(); })));
afterAll(() => { for (const c of clients) c.ws.terminate(); server.close(); });

const clients: Client[] = [];
class Client {
  ws: WebSocket; log: ServerMsg[] = []; private wake: (() => void)[] = [];
  constructor() {
    this.ws = new WebSocket(`ws://localhost:${port}/ws`);
    this.ws.on('message', (d) => { this.log.push(JSON.parse(String(d))); this.wake.splice(0).forEach((f) => f()); });
    clients.push(this);
  }
  send(m: ClientMsg | unknown) { const go = () => this.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); if (this.ws.readyState === 1) go(); else this.ws.once('open', go); }
  async wait<T extends ServerMsg['t']>(t: T, ok: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true): Promise<Extract<ServerMsg, { t: T }>> {
    for (;;) {
      const i = this.log.findIndex((m) => m.t === t && ok(m as never));
      if (i >= 0) return this.log.splice(i, 1)[0] as never;
      await new Promise<void>((r) => this.wake.push(r));
    }
  }
}

describe('房间规则', () => {
  const link = () => { const log: ServerMsg[] = []; return { log, send: (m: ServerMsg) => { log.push(m); } }; };

  it('大厅断线先保留席位，期间由在线的人代理房主，超时才移除', () => {
    const r = new Room('1234', 'shift', 'small'), la = link(), lb = link();
    const a = r.join('甲', la), b = r.join('乙', lb);
    r.drop(a, la);
    expect(r.info().seats).toMatchObject([{ online: false, host: false }, { online: true, host: true }]);
    r.handle(b, { t: 'start' });
    expect(r.playing).toBe(false);
    expect(r.rejoin(a.token, la)).toBe(a);
    expect(r.info().seats[0]).toMatchObject({ online: true, host: true });
    r.drop(a, la);
    r.sweep(Date.now() + LOBBY_GRACE_MS - 1000);
    expect(r.seats).toHaveLength(2);
    r.sweep(Date.now() + LOBBY_GRACE_MS + 1000);
    expect(r.seats).toEqual([b]);
  });

  it('大厅闲置过久会通知并关闭', () => {
    const r = new Room('1234', 'shift', 'small'), l = link();
    r.join('甲', l);
    r.sweep(Date.now() + IDLE_MS + 1000);
    expect(l.log.at(-1)).toMatchObject({ t: 'error', code: 'gone' });
    expect(r.empty).toBe(true);
  });
});

describe('联机服务', () => {
  it('建房、加入、开局、操作、掉线重连、离开判负', async () => {
    const a = new Client(), b = new Client();
    a.send({ t: 'create', name: '甲', mode: 'shift', size: 'small' });
    const { code } = await a.wait('joined');
    b.send({ t: 'join', code, name: '甲' });
    const { token } = await b.wait('joined');
    const { room } = await a.wait('room', (m) => m.room.seats.length === 2);
    expect(room.seats.map((s) => s.name)).toEqual(['甲', '甲2']);

    b.send({ t: 'start' }); // 非房主无效
    a.send({ t: 'start' });
    const sa = await a.wait('start'), sb = await b.wait('start');
    expect([sa.you, sb.you]).toEqual([0, 1]);
    expect(JSON.stringify(sa)).not.toContain('"mine"');
    await a.wait('tick', (m) => m.events.some((e) => e.t === 'go'));

    const i = sa.views[0]!.cells.indexOf(HIDDEN);
    a.send({ t: 'act', action: { a: 'defuse', i } });
    const seen = await b.wait('tick', (m) => m.events.some((e) => e.t === 'misfire' || e.t === 'defuse'));
    expect(seen.views[0]).toBeDefined();

    b.ws.terminate();
    await a.wait('room', (m) => m.room.seats[1]?.online === false);
    const b2 = new Client();
    b2.send({ t: 'rejoin', code, token });
    expect((await b2.wait('start')).you).toBe(1);

    b2.send({ t: 'leave' });
    const end = await a.wait('tick', (m) => m.events.some((e) => e.t === 'over'));
    expect(end.events.find((e) => e.t === 'over')).toMatchObject({ rank: [1, 2], reason: 'survive' });
    await a.wait('room', (m) => !m.room.playing && m.room.seats.length === 1);
  }, 15000);

  it('房主可换模式，开局按所选模式进行', async () => {
    const a = new Client(), b = new Client();
    a.send({ t: 'create', name: '甲', mode: 'shift', size: 'small' });
    const { code } = await a.wait('joined');
    b.send({ t: 'join', code, name: '乙' });
    await b.wait('joined');
    b.send({ t: 'mode', mode: 'race' }); // 非房主无效
    b.send({ t: 'ping' });
    a.send({ t: 'size', size: 'medium' });
    expect((await b.wait('room', (m) => m.room.size === 'medium')).room.mode).toBe('shift');
    a.send({ t: 'mode', mode: 'race' });
    await b.wait('room', (m) => m.room.mode === 'race');
    a.send({ t: 'start' });
    const start = await b.wait('start');
    expect(start.mode).toBe('race');
    await a.wait('tick', (m) => m.events.some((e) => e.t === 'go'));
    const i = start.views[0]!.cells.indexOf(HIDDEN);
    a.send({ t: 'act', action: { a: 'defuse', i } });
    await b.wait('tick', (m) => m.events.some((e) => e.t === 'flag'));
  }, 15000);

  it('机器人补位、满员与错误房号', async () => {
    const a = new Client(), b = new Client();
    a.send({ t: 'create', name: '', mode: 'shift', size: 'small' });
    const { code } = await a.wait('joined');
    a.send({ t: 'bot', level: 'easy' }); a.send({ t: 'bot', level: 'hard' }); a.send({ t: 'bot', level: 'hard' });
    const { room } = await a.wait('room', (m) => m.room.seats.length === 3);
    expect(room.seats[0]).toMatchObject({ name: '无名', host: true });
    b.send({ t: 'join', code, name: '乙' });
    expect((await b.wait('error')).code).toBe('full');
    b.send({ t: 'join', code: '0000', name: '乙' });
    expect((await b.wait('error')).code).toBe('gone');
  });

  it('非法消息不会让服务崩溃', async () => {
    const a = new Client();
    for (const m of ['{', 'null', '[]', '{"t":"create","mode":"shift","size":"__proto__"}', '{"t":"mode","mode":"toString"}', '{"t":"act","action":{"a":"dig","i":1.5}}']) a.send(m);
    for (let k = 0; k < 6; k++) expect((await a.wait('error')).code).toBe('bad');
    expect(await (await fetch(`http://localhost:${port}/healthz`)).text()).toBe('ok');
    expect((await fetch(`http://localhost:${port}/..%2fpackage.json`)).status).toBe(403);
  });
});
