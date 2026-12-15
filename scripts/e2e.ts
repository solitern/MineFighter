/** 端到端测试：用真实的键鼠与触屏操作跑完整流程，截图存到 .shots/。先 npm run build，再 npm run e2e；加网址参数则测试已部署的站点 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { chromium, type BrowserContextOptions, type Page } from 'playwright';
import { createApp } from '../server/app.ts';
import { neighbors } from '../src/core/grid.ts';
import { reachable } from '../src/core/turf.ts';
import { HIDDEN } from '../src/core/solver.ts';
import type { Match } from '../src/core/match.ts';
import type { Game } from '../src/client/game.ts';

declare global { interface Window { __game: Game & { session: { match: Match } } } }

const server = createApp(resolve(import.meta.dirname, '../dist'));
await new Promise<void>((ok) => server.listen(0, ok));
const base = process.argv[2] ?? `http://localhost:${(server.address() as AddressInfo).port}/`;
console.log('测试', base);
const browser = await chromium.launch();
await mkdir('.shots', { recursive: true });
const errors: string[] = [];

async function open(opts: BrowserContextOptions, path = ''): Promise<Page> {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(() => localStorage.setItem('ms.debug', '1'));
  // Cloudflare 给公网网页自动插入的访问统计，有的网络连不上，会让网页一直停在加载中，测试时拦掉
  await ctx.route(/static\.cloudflareinsights\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.location().url.includes('cloudflareinsights')) errors.push(m.text()); });
  // 测公网时线路偶尔丢连接，打开网页超时就重试，不把线路抖动当成故障
  for (let k = 0; ; k++) {
    try { await page.goto(base + path, { timeout: 20_000 }); break; } catch (e) { if (k >= 2) throw e; console.log('  （打开网页超时，重试）'); }
  }
  await page.waitForTimeout(900);
  return page;
}
const shot = (p: Page, name: string) => p.screenshot({ path: `.shots/${name}.png` });
const started = (p: Page) => p.waitForFunction(() => window.__game?.session.time > 50);
const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click();
const mineAt = (p: Page, seat: number, k = 0) => p.evaluate(([s, j]) => window.__game.session.match.players[s!]!.board.mine.reduce<number[]>((a, v, i) => (v ? [...a, i] : a), [])[j!]!, [seat, k]);
const spot = (p: Page, seat: number, i: number) => p.evaluate(([s, c]) => {
  const { stage, session } = window.__game, q = stage.panelOf(s!), n = session.n;
  const x = q.bx + ((c! % n) + 0.5) * q.cell, y = q.by + (Math.floor(c! / n) + 0.5) * q.cell;
  return q.rot ? { x: q.x + q.w - x, y: q.y + q.h - y } : { x: q.x + x, y: q.y + y };
}, [seat, i]);
const view = (p: Page, seat: number) => p.evaluate((s) => window.__game.session.views[s]!, seat);
/** E2E_FROM=名称前缀：从这一步开始跑，网络不稳时补跑后半段用 */
let skipping = !!process.env.E2E_FROM;
const step = async (name: string, f: () => Promise<void>) => { if (skipping && name.startsWith(process.env.E2E_FROM!)) skipping = false; if (skipping) return; await f(); assert.deepEqual(errors, [], name); console.log('✓', name); };

const desktop = { viewport: { width: 1280, height: 760 } };
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

await step('同屏两人：键盘移动、拆、挖', async () => {
  const p = await open(desktop);
  await shot(p, 'home');
  await btn(p, '同屏对战'); await shot(p, 'setup'); await btn(p, '开始');
  // 开局 3-2-1 时谁都没在停手，不应画出停手的遮罩
  await p.waitForFunction(() => window.__game?.session.time < -1000);
  assert.deepEqual(await p.evaluate(() => [0, 1].map((k) => (window.__game.stage as unknown as { stunLeft(p: number): number }).stunLeft(k))), [0, 0]);
  await shot(p, 'countdown');
  await started(p);
  for (const [seat, keys] of [[0, ['KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyG']], [1, ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyL']]] as const) {
    const n = 11, i = await mineAt(p, seat), dx = (i % n) - 5, dy = Math.floor(i / n) - 5;
    for (let k = 0; k < Math.abs(dx); k++) await p.keyboard.press(dx < 0 ? keys[0] : keys[1]);
    for (let k = 0; k < Math.abs(dy); k++) await p.keyboard.press(dy < 0 ? keys[2] : keys[3]);
    await p.keyboard.press(keys[4]);
    await p.waitForTimeout(60);
    assert.equal((await view(p, seat)).mines, 22);
  }
  await p.waitForTimeout(700); await shot(p, 'duel');
  await btn(p, '退出');
  const t = await p.evaluate(() => window.__game.session.time);
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => window.__game.session.time), t, '弹窗时应暂停');
  await btn(p, '继续玩');
  await p.context().close();
});

await step('同屏三人：鼠标座位与目标切换', async () => {
  const p = await open(desktop);
  await btn(p, '同屏对战');
  await p.getByRole('radio', { name: '三人' }).click(); await shot(p, 'setup3'); await btn(p, '开始');
  await started(p);
  await p.keyboard.press('KeyR');
  await p.waitForTimeout(50);
  assert.equal((await view(p, 0)).target, 1);
  const c = await spot(p, 2, await mineAt(p, 2));
  await p.mouse.click(c.x, c.y, { button: 'right' });
  await p.waitForTimeout(500); await shot(p, 'three');
  assert.equal((await view(p, 2)).mines, 22);
  await p.context().close();
});

await step('化解、踩爆与清场结算', async () => {
  const p = await open(desktop);
  await btn(p, '同屏对战'); await p.getByRole('radio', { name: '两人' }).click(); await btn(p, '开始');
  await started(p);
  const click = async (seat: number, button: 'left' | 'right', k = 0) => { const c = await spot(p, seat, await mineAt(p, seat, k)); await p.mouse.click(c.x, c.y, { button }); };
  await click(0, 'right');
  await p.waitForTimeout(2900); await shot(p, 'ready');
  await click(1, 'right');
  await p.waitForTimeout(340); await shot(p, 'intercept');
  assert.deepEqual([(await view(p, 1)).mines, (await view(p, 1)).incoming.length], [22, 0]);
  await click(1, 'left'); await p.waitForTimeout(120); await shot(p, 'boom');
  assert.equal((await view(p, 1)).hp, 2);
  while ((await view(p, 0)).mines) { await click(0, 'right'); await p.waitForTimeout(30); }
  await p.waitForTimeout(1500); await shot(p, 'win');
  await p.getByText('蓝方胜').waitFor(); await shot(p, 'result');
  await btn(p, '再来一局'); await p.waitForTimeout(200);
  assert.equal((await view(p, 0)).mines, 23);
  await p.context().close();
});

await step('竞速：插旗、点数字一次挖开、踩雷、扫完获胜', async () => {
  const p = await open(desktop);
  await btn(p, '玩法'); await p.getByRole('radio', { name: '竞速' }).click(); await shot(p, 'race-howto'); await btn(p, '返回');
  await btn(p, '同屏对战');
  assert.equal(await p.getByRole('radio', { name: '竞速' }).getAttribute('aria-checked'), 'true', '应记住上次选的模式');
  await shot(p, 'race-setup'); await btn(p, '开始');
  await started(p);
  const click = async (seat: number, i: number, button: 'left' | 'right') => { const c = await spot(p, seat, i); await p.mouse.click(c.x, c.y, { button }); };
  // 找一个数字：先把它周围的雷都插上旗，再点它
  const { cells } = await view(p, 0), mine = await p.evaluate(() => [...window.__game.session.match.players[0]!.board.mine]);
  const safeOf = (i: number) => neighbors(11)[i]!.filter((j) => cells[j] === HIDDEN && !mine[j]);
  const i = cells.findIndex((c, k) => c > 0 && safeOf(k).length > 0);
  const t = { i, safe: safeOf(i), mines: neighbors(11)[i]!.filter((j) => mine[j]) };
  for (const m of t.mines) await click(0, m, 'right');
  await p.waitForTimeout(150);
  assert.equal((await view(p, 0)).mines, 23 - t.mines.length);
  await click(0, t.i, 'left'); await p.waitForTimeout(60);
  for (const j of t.safe) assert.ok((await view(p, 0)).cells[j]! >= 0, '应一次挖开');
  await click(1, await mineAt(p, 1), 'left'); await p.waitForTimeout(900); await shot(p, 'race');
  assert.deepEqual([(await view(p, 1)).hp, (await view(p, 1)).incoming.length], [2, 0]);
  for (;;) {
    const i = await p.evaluate(() => { const { session } = window.__game, b = session.match.players[0]!.board; return session.views[0]!.cells.findIndex((c, k) => c === -1 && !b.mine[k]); });
    if (i < 0) break;
    await click(0, i, 'left'); await p.waitForTimeout(25);
  }
  await p.getByText('最先扫完').waitFor(); await shot(p, 'race-result');
  await p.context().close();
});

await step('抢地盘：共用大图，键盘与鼠标抢格子，扫到分出胜负', async () => {
  const p = await open(desktop);
  await btn(p, '玩法'); await p.getByRole('radio', { name: '抢地盘' }).click(); await shot(p, 'turf-howto'); await btn(p, '返回');
  await btn(p, '同屏对战'); await shot(p, 'turf-setup'); await btn(p, '开始');
  await started(p);
  assert.equal(await p.evaluate(() => window.__game.stage.layout.panels.length), 1, '应只有一块大图');
  const land = async (seat: number) => (await view(p, 0)).owner!.filter((o) => o === seat).length;
  /** seat 手边的一格，want 为是否有雷；没有则 -1 */
  const edge = async (seat: number, want: number) => {
    const { cells, owner } = await view(p, 0), mine = await p.evaluate(() => [...window.__game.session.match.players[0]!.board.mine]), can = reachable(13, cells, owner!, seat);
    return cells.findIndex((_, i) => can[i] && mine[i] === want);
  };
  const click = async (i: number, button: 'left' | 'right') => { const c = await spot(p, 1, i); await p.mouse.click(c.x, c.y, { button }); await p.waitForTimeout(30); };
  // 蓝方用键盘：从起点 (1, 11) 走过去挖
  const to = await edge(0, 0), dx = (to % 13) - 1, dy = Math.floor(to / 13) - 11, own = await land(0);
  for (let k = 0; k < Math.abs(dx); k++) await p.keyboard.press(dx < 0 ? 'KeyA' : 'KeyD');
  for (let k = 0; k < Math.abs(dy); k++) await p.keyboard.press(dy < 0 ? 'KeyW' : 'KeyS');
  await p.keyboard.press('KeyF'); await p.waitForTimeout(60);
  assert.ok(await land(0) > own, '蓝方应占到新格子');
  // 红方用鼠标
  for (let k = 0; k < 6; k++) { const m = await edge(1, 1); if (m >= 0) await click(m, 'right'); await click(await edge(1, 0), 'left'); }
  await p.waitForTimeout(500); await shot(p, 'turf');
  assert.equal((await view(p, 1)).hp, 3);
  while (!(await p.evaluate(() => window.__game.session.match.over))) { const s = await edge(1, 0); await click(s >= 0 ? s : await edge(1, 1), s >= 0 ? 'left' : 'right'); }
  await p.waitForTimeout(1500); await shot(p, 'turf-win');
  await p.getByText('红方胜').waitFor(); await p.waitForTimeout(400); await shot(p, 'turf-result');
  await p.context().close();
});

await step('生存：天上落雷、拆雷、满了挨砸、出局结算', async () => {
  const p = await open(desktop);
  await btn(p, '玩法'); await p.getByRole('radio', { name: '生存' }).click(); await shot(p, 'survive-howto'); await btn(p, '返回');
  await btn(p, '人机对战'); await p.getByRole('radio', { name: '生存' }).click(); await btn(p, '开始');
  await started(p);
  await p.waitForFunction(() => window.__game.session.views[0]!.incoming.length > 0, undefined, { timeout: 15000 });
  const [me, bot] = [await view(p, 0), await view(p, 1)];
  assert.equal(me.incoming[0]!.from, -1, '应是天上落的雷');
  assert.equal(me.incoming[0]!.landAt, bot.incoming[0]!.landAt, '两人的雷同时落地');
  assert.ok(me.cap! > me.mines, '计数牌要有上限');
  // 拆一颗：雷数减一，木人那边没有多出来雷
  const i = await mineAt(p, 0), c = await spot(p, 0, i), before = me.mines, theirs = bot.incoming.length;
  await p.mouse.click(c.x, c.y, { button: 'right' }); await p.waitForTimeout(80);
  assert.equal((await view(p, 0)).mines, before - 1);
  assert.ok((await view(p, 1)).incoming.length <= theirs, '拆下的雷不该飞去对手那边');
  await p.waitForTimeout(1500); await shot(p, 'survive');
  // 塞满自己的雷区，等下一颗落地：扣命但不停手
  const fill = () => p.evaluate(() => { const m = window.__game.session.match as unknown as { cap: number; players: { board: { n: number; mines: number; open: Uint8Array; add(i: number): void } }[] }, b = m.players[0]!.board; for (let k = 0; b.mines < m.cap && k < b.n * b.n; k++) if (!b.open[k]) b.add(k); });
  await fill();
  await p.waitForFunction(() => window.__game.session.views[0]!.hp < 3, undefined, { timeout: 20000 });
  assert.equal((await view(p, 0)).stunMs, 0, '挨砸不停手');
  await p.waitForTimeout(150); await shot(p, 'survive-crush');
  await p.evaluate(() => { (window.__game.session.match as unknown as { players: { hp: number }[] }).players[0]!.hp = 1; });
  await fill();
  await p.getByText('你输了').waitFor({ timeout: 20000 });
  await p.getByText('只剩最后一人').waitFor(); await shot(p, 'survive-result');
  await p.context().close();
});

await step('手机竖屏对坐：点按、长按、按钮切换', async () => {
  const p = await open(phone);
  await shot(p, 'm-home');
  await btn(p, '玩法'); await shot(p, 'm-howto'); await btn(p, '返回');
  await btn(p, '同屏对战'); await shot(p, 'm-setup'); await btn(p, '开始');
  await started(p);
  const cdp = await p.context().newCDPSession(p);
  const press = async (c: { x: number; y: number }, ms: number) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] });
    await p.waitForTimeout(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await p.waitForTimeout(60);
  };
  await press(await spot(p, 1, await mineAt(p, 1)), 400);
  assert.equal((await view(p, 1)).mines, 22, '长按应拆雷');
  const b = await p.evaluate(() => { const q = window.__game.stage.panelOf(0), k = q.buttons.find((x) => x.id === 'defuse')!; return { x: q.x + k.x + k.w / 2, y: q.y + k.y + k.h / 2 }; });
  await press(b, 40);
  await press(await spot(p, 0, await mineAt(p, 0)), 40);
  assert.equal((await view(p, 0)).mines, 22, '切到“拆”后轻点应拆雷');
  await p.waitForTimeout(600); await shot(p, 'm-duel');
  await btn(p, '退出'); await p.locator('.card').getByRole('button', { name: '退出' }).click();
  // 抢地盘：两人面前各有一份同样的图，点在哪份上就算谁
  await btn(p, '同屏对战'); await p.getByRole('radio', { name: '抢地盘' }).click(); await shot(p, 'm-turf-setup'); await btn(p, '开始');
  await started(p);
  const top = await view(p, 1), mines = await p.evaluate(() => [...window.__game.session.match.players[0]!.board.mine]);
  const m = reachable(13, top.cells, top.owner!, 1).findIndex((c, i) => c && mines[i]);
  await press(await spot(p, 1, m), 400);
  assert.equal((await view(p, 0)).owner![m], 1, '上方的人长按应占下有雷的格子');
  await p.waitForTimeout(500); await shot(p, 'm-turf');
  await p.context().close();
});

await step('人机：一对二', async () => {
  for (const [name, opts] of [['bot', desktop], ['m-bot', phone]] as const) {
    const p = await open(opts);
    await btn(p, '人机对战'); await p.getByRole('radio', { name: '两名' }).click(); await btn(p, '开始');
    await started(p); await p.waitForTimeout(9000); await shot(p, name);
    await btn(p, '退出'); await p.locator('.card').getByRole('button', { name: '退出' }).click();
    await btn(p, '人机对战'); await p.getByRole('radio', { name: '竞速' }).click(); await btn(p, '开始');
    await started(p);
    const opened = async () => (await view(p, 1)).cells.filter((c) => c >= 0).length, before = await opened();
    await p.waitForTimeout(12000); await shot(p, `${name}-race`);
    assert.ok(await opened() > before + 3, '竞速中的木人应在推进');
    await btn(p, '退出'); await p.locator('.card').getByRole('button', { name: '退出' }).click();
    await btn(p, '人机对战'); await p.getByRole('radio', { name: '抢地盘' }).click(); await btn(p, '开始');
    await started(p);
    const taken = async () => (await view(p, 0)).owner!.filter((o) => o > 0).length, start = await taken();
    await p.waitForTimeout(12000); await shot(p, `${name}-turf`);
    assert.ok(await taken() > start + 6, '抢地盘中的木人应在扩张');
    await p.context().close();
  }
});

await step('联机：建房、邀请链接加入、对战、刷新重连、认输', async () => {
  const a = await open(desktop), b0 = await open(phone);
  await btn(a, '联机对战'); await a.getByPlaceholder('给自己起个名字').fill('阿甲'); await shot(a, 'lobby'); await btn(a, '新建房间');
  await a.waitForURL(/room=\d{4}/);
  await b0.goto(a.url()); await b0.waitForTimeout(700);
  await btn(b0, '加入房间');
  await a.getByText('无名').waitFor();
  await btn(a, '加木人·简单'); await a.getByText('木人', { exact: true }).waitFor();
  await a.getByRole('radio', { name: '竞速' }).click(); await b0.getByText('竞速，中园').waitFor();
  await shot(a, 'room'); await shot(b0, 'm-room');
  await a.getByRole('radio', { name: '移花接雷' }).click(); await b0.getByText('移花接雷，中园').waitFor();
  await btn(a, '开始');
  await Promise.all([started(a), started(b0)]);
  const i = (await view(a, 0)).cells.indexOf(-1), c = await spot(a, 0, i);
  await a.mouse.click(c.x, c.y, { button: 'right' });
  await b0.waitForFunction((k) => window.__game.session.views[0]!.cells[k] !== -1, i);
  assert.equal(await a.evaluate(() => 'match' in window.__game.session), false, '联机客户端不应持有雷的位置');
  await b0.reload(); await started(b0);
  await a.waitForTimeout(1500); await shot(a, 'online'); await shot(b0, 'm-online');
  await btn(b0, '退出'); await b0.locator('.card').getByRole('button', { name: '退出' }).click();
  await a.waitForFunction(() => !window.__game.session.views[1]!.alive);
  await a.context().close(); await b0.context().close();
});

await step('联机：抢地盘，两端看到同一张图', async () => {
  const a = await open(desktop), b = await open(phone);
  await btn(a, '联机对战'); await btn(a, '新建房间'); await a.waitForURL(/room=\d{4}/);
  await a.getByRole('radio', { name: '抢地盘' }).click();
  await b.goto(a.url()); await b.waitForTimeout(600); await btn(b, '加入房间');
  await b.getByText('抢地盘，中园').waitFor();
  await btn(a, '开始'); await Promise.all([started(a), started(b)]);
  const v = await view(a, 0), can = reachable(13, v.cells, v.owner!, 0), i = can.indexOf(true);
  const c = await spot(a, 0, i);
  await a.mouse.click(c.x, c.y, { button: 'right' });
  // 拆对则归蓝方，拆错则停手；无论哪种，对面都应看到
  for (const q of [a, b]) await q.waitForFunction((k) => { const w = window.__game.session.views[0]!; return w.owner![k!] === 0 || w.stunMs > 0; }, i);
  assert.deepEqual((await view(a, 0)).owner, (await view(b, 1)).owner);
  await b.reload(); await started(b); await b.waitForTimeout(400); await shot(b, 'm-turf-online');
  assert.deepEqual((await view(a, 0)).owner, (await view(b, 1)).owner, '重连后应一致');
  await a.context().close(); await b.context().close();
});

await step('联机：生存，两端同时落雷', async () => {
  const a = await open(desktop), b = await open(phone);
  await btn(a, '联机对战'); await btn(a, '新建房间'); await a.waitForURL(/room=\d{4}/);
  await a.getByRole('radio', { name: '生存' }).click();
  await b.goto(a.url()); await b.waitForTimeout(600); await btn(b, '加入房间');
  await b.getByText('生存，中园').waitFor();
  await btn(a, '开始'); await Promise.all([started(a), started(b)]);
  for (const q of [a, b]) await q.waitForFunction(() => window.__game.session.views.every((v) => v.incoming.length > 0), undefined, { timeout: 15000 });
  const [x, y] = [await view(a, 0), await view(b, 1)];
  assert.equal(x.incoming[0]!.landAt, y.incoming[0]!.landAt, '两人的雷同时落地');
  assert.ok(x.cap && x.cap === y.cap);
  await shot(b, 'm-survive-online');
  await a.context().close(); await b.context().close();
});

await step('联机：房主切出去发链接时房间不解散', async () => {
  const a = await open(phone), b = await open(desktop);
  await btn(a, '联机对战'); await btn(a, '新建房间'); await a.waitForURL(/room=\d{4}/);
  const link = a.url();
  await a.context().setOffline(true);
  // 模拟系统挂起网页时连接被掐断
  await a.evaluate(() => (window as unknown as { __net: { ws: WebSocket } }).__net.ws.close());
  await a.waitForFunction(() => document.body.classList.contains('offline'));
  await b.goto(link); await b.waitForTimeout(600); await btn(b, '加入房间');
  await b.getByText('掉线').waitFor();
  await a.context().setOffline(false);
  await a.waitForFunction(() => !document.body.classList.contains('offline'));
  await b.getByText('掉线').waitFor({ state: 'detached' });
  await btn(a, '开始'); await Promise.all([started(a), started(b)]);
  errors.length = 0; // 断网期间的连接报错属预期
  await a.context().close(); await b.context().close();
});

await step('联机：新建、加入、刷新后的第一次连接失败时会自动再试', async () => {
  const flaky = async (opts: BrowserContextOptions) => {
    const p = await open(opts);
    await p.addInitScript(() => {
      const Real = WebSocket;
      let fail = 1;
      window.WebSocket = new Proxy(Real, { construct: (_, [u]: [string]) => new Real(fail-- > 0 ? 'wss://127.0.0.1:1/' : u) });
    });
    await p.reload(); await p.waitForTimeout(900);
    return p;
  };
  const a = await flaky(desktop), b = await flaky(phone);
  await btn(a, '联机对战'); await btn(a, '新建房间'); await a.waitForURL(/room=\d{4}/);
  await b.goto(a.url()); await b.waitForTimeout(600); await btn(b, '加入房间');
  await a.getByText('无名2').first().waitFor();
  await btn(a, '开始'); await Promise.all([started(a), started(b)]);
  await b.reload(); await started(b);
  await b.waitForFunction(() => !document.body.classList.contains('offline'));
  errors.length = 0; // 故意弄断的连接会报错
  await a.context().close(); await b.context().close();
});

await step('联机：房号错误时有提示且保留所填', async () => {
  const p = await open(desktop);
  await btn(p, '联机对战'); await p.getByPlaceholder('4 位房号').fill('12'); await btn(p, '加入房间');
  await p.getByText('房号是 4 位数字').waitFor();
  await p.getByPlaceholder('4 位房号').fill('0007'); await btn(p, '加入房间');
  await p.getByText('没有这个房间').waitFor(); await shot(p, 'lobby');
  assert.equal(await p.getByPlaceholder('4 位房号').inputValue(), '0007');
  await p.context().close();
});

await step('绘制耗时在预算内', async () => {
  const p = await open({ ...phone, deviceScaleFactor: 2 });
  await btn(p, '人机对战'); await btn(p, '开始'); await started(p);
  const ms = await p.evaluate(() => {
    const { stage } = window.__game, t = performance.now();
    for (let k = 0; k < 120; k++) stage.draw(performance.now());
    return (performance.now() - t) / 120;
  });
  console.log(`  每帧提交绘制 ${ms.toFixed(2)} ms`);
  assert.ok(ms < 30); // 放宽到 30，避免共享的 CI 机器偶发变慢
  await p.context().close();
});

await step('断网后仍能打开并开始人机', async () => {
  const p = await open(phone);
  // waitForFunction 不会等待异步结果，这里自己轮询
  // 网页、脚本、样式（常用字体已内嵌在样式里）
  const cached = () => p.evaluate(async () => (await (await caches.open('minefighter-v1')).keys()).filter((r) => /\/$|\.js$|\.css$/.test(r.url)).length);
  for (let k = 0; k < 100 && await cached() < 3; k++) await p.waitForTimeout(300);
  assert.ok(await cached() >= 3, '离线所需的文件应已存好');
  await p.context().setOffline(true);
  await p.reload(); await p.waitForTimeout(900);
  await btn(p, '人机对战'); await btn(p, '开始'); await started(p);
  errors.length = 0; // 离线时个别请求失败属预期
  await p.context().close();
});

await browser.close();
server.close();
