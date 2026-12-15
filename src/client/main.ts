import type { BotLevel } from '../core/bot.ts';
import { MAX_SEATS, type RoomInfo } from '../core/protocol.ts';
import { MODES, presetOf, type ModeId, type SizeId } from '../core/types.ts';
import { audio } from './audio.ts';
import { startBackdrop } from './backdrop.ts';
import { Game, type Result } from './game.ts';
import { Net } from './net.ts';
import { LEVEL_NAMES, LocalSession, type Session } from './session.ts';
import * as art from './sprites.ts';
import './style.css';

const app = document.getElementById('app')!;
const canvas = document.getElementById('stage') as HTMLCanvasElement;
const coarse = matchMedia('(pointer: coarse)').matches;

type Child = Node | string | null | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag), { class: cls, ...rest } = props;
  if (cls) el.className = cls;
  Object.assign(el, rest);
  el.append(...kids.filter((k): k is Node | string => !!k));
  return el;
}
const button = (text: string, cls: string, onclick: () => void) => h('button', { class: cls, type: 'button', onclick: () => { audio.unlock(); onclick(); } }, text);

function choice<T extends string | number>(label: string, opts: [T, string, string?][], value: T, set: (v: T) => void, cls = 'field'): HTMLElement {
  const row = h('div', { class: 'opts', role: 'radiogroup', ariaLabel: label });
  for (const [v, text, hint] of opts) {
    const b = h('button', { type: 'button', role: 'radio', ariaChecked: String(v === value), onclick: () => {
      row.querySelectorAll('button').forEach((x) => { x.ariaChecked = 'false'; });
      b.ariaChecked = 'true';
      set(v);
    } }, h('b', {}, text), hint ? h('small', {}, hint) : null);
    row.append(b);
  }
  return h('div', { class: cls }, h('span', {}, label), row);
}

// ───────────────────────── 偏好 ─────────────────────────

const prefs = { mode: 'shift' as ModeId, size: 'medium' as SizeId, players: 2, level: 'normal' as BotLevel, foes: 1, name: '', ...(JSON.parse(localStorage.getItem('ms.prefs') ?? '{}') as object) };
const save = () => localStorage.setItem('ms.prefs', JSON.stringify(prefs));
const SIZES: Record<SizeId, string> = { small: '小园', medium: '中园', large: '大园' };
const sizeField = (mode: ModeId, value: SizeId, set: (v: SizeId) => void = () => {}) => choice<SizeId>('雷区', (Object.keys(SIZES) as SizeId[]).map((k) => { const { n } = presetOf(mode, k); return [k, SIZES[k], `${n}×${n}`]; }), value, (v) => { prefs.size = v; save(); set(v); });

const MODE_INFO: Record<ModeId, { name: string; hint: string; verb: string }> = {
  shift: { name: '移花接雷', hint: '拆雷丢对手', verb: '拆' },
  race: { name: '竞速', hint: '比谁先扫完', verb: '插旗' },
  turf: { name: '抢地盘', hint: '同图抢格子', verb: '拆' },
  survive: { name: '生存', hint: '雷越落越快', verb: '拆' },
};
const modeField = (value: ModeId, set: (v: ModeId) => void) => choice<ModeId>('模式', MODES.map((m) => [m, MODE_INFO[m].name, MODE_INFO[m].hint]), value, (v) => { prefs.mode = v; save(); set(v); }, 'field mode');

// ───────────────────────── 场景切换 ─────────────────────────

let game: Game | null = null;
let net: Net | null = null;

function endGame(): void { game?.dispose(); game = null; document.body.classList.remove('playing'); }

function screen(cls: string, ...kids: Child[]): void {
  app.replaceChildren(h('main', { class: `screen ${cls}` }, ...kids));
}

const back = (to: () => void) => button('返回', 'ghost', to);

/** 把精灵放大显示在页面里，scale 为每个像素的边长。 */
function pixel(s: HTMLCanvasElement, scale: number): HTMLCanvasElement {
  const c = h('canvas', { class: 'pixel', width: s.width, height: s.height, ariaHidden: 'true' });
  c.getContext('2d')!.drawImage(s, 0, 0);
  c.style.width = `${s.width * scale}px`;
  return c;
}

/** 标题：一块一个字母，分两行，像牌一样轻轻起伏。 */
function emblem(): HTMLElement {
  let k = 0;
  return h('h1', { class: 'title', ariaLabel: 'MineFighter' }, ...['MINE', 'FIGHTER'].map((word) => h('span', { class: 'word', ariaHidden: 'true' }, ...[...word].map((c) => {
    const t = h('span', { class: `brick s${k % 3}` }, c);
    t.style.setProperty('--k', String(k++));
    return t;
  }))));
}

const side = <T extends HTMLElement>(el: T, p: number): T => { el.classList.add(`s${p}`); return el; };

function home(): void {
  endGame(); net?.close(); net = null;
  history.replaceState(null, '', location.pathname);
  screen('home', emblem(),
    h('p', { class: 'lead' }, '两三个人，同时开扫。'),
    h('nav', {}, button('同屏对战', 'primary', localSetup), button('人机对战', 'primary alt', botSetup), button('联机对战', 'primary alt2', () => lobby())),
    h('div', { class: 'minor' }, button('玩法', 'ghost', () => howto()), soundButton()));
}

function soundButton(): HTMLElement {
  const b = button(audio.muted ? '声音 关' : '声音 开', 'ghost', () => { audio.toggle(); b.textContent = audio.muted ? '声音 关' : '声音 开'; });
  return b;
}

function localSetup(): void {
  const keys = h('div', { class: 'keys' }), size = h('div');
  const refresh = () => {
    size.replaceChildren(sizeField(prefs.mode, prefs.size));
    const three = prefs.players === 3, aim = three && prefs.mode === 'shift', { verb } = MODE_INFO[prefs.mode];
    keys.replaceChildren(...(coarse
      ? [h('p', {}, `点格子是挖，长按是${verb}。也可以用盘下的按钮切换。`),
        h('p', {}, three ? '三人同屏请横放平板。' : '竖放手机时，上方的盘面会转过去，两人面对面坐。')]
      : [keyCard(0, 'W A S D', 'F', 'G', aim ? 'R' : ''), keyCard(1, '方向键', 'K', 'L', aim ? 'O' : ''), three && keyCard(2, '鼠标', '左键', '右键', aim ? '按钮' : ''),
        !three && prefs.mode === 'turf' && h('p', {}, `红方也可以用鼠标：左键挖，右键${verb}。`)].filter((x): x is HTMLElement => !!x)));
  };
  refresh();
  screen('setup', h('h2', {}, '同屏对战'), modeField(prefs.mode, refresh),
    choice('人数', [[2, '两人'], [3, '三人']], prefs.players, (v) => { prefs.players = v; save(); refresh(); }),
    size, keys,
    h('div', { class: 'row' }, back(home), button('开始', 'primary', () => startLocal(Array(prefs.players).fill(null) as null[]))));
}

function keyCard(p: number, move: string, dig: string, defuse: string, target: string): HTMLElement {
  const line = (a: string, b: string) => h('div', {}, h('span', {}, a), h('kbd', {}, b));
  return side(h('section', { class: 'key' }, h('h3', {}, art.SIDES[p]!.name), line('移动', move), line('挖', dig), line(MODE_INFO[prefs.mode].verb, defuse), target ? line('换目标', target) : null), p);
}

function botSetup(): void {
  const hint = h('p', { class: 'hint' }), size = h('div');
  const refresh = () => { size.replaceChildren(sizeField(prefs.mode, prefs.size)); const { verb } = MODE_INFO[prefs.mode]; hint.textContent = coarse ? `点格子是挖，长按是${verb}。` : `鼠标左键挖，右键${verb}。也可以用 WASD 移动，F 挖，G ${verb}。`; };
  refresh();
  screen('setup', h('h2', {}, '人机对战'), modeField(prefs.mode, refresh),
    choice('对手', [[1, '一名'], [2, '两名']], prefs.foes, (v) => { prefs.foes = v; save(); }),
    choice<BotLevel>('水平', [['easy', '简单'], ['normal', '普通'], ['hard', '困难']], prefs.level, (v) => { prefs.level = v; save(); }),
    size, hint,
    h('div', { class: 'row' }, back(home), button('开始', 'primary', () => startLocal([null, ...Array<BotLevel>(prefs.foes).fill(prefs.level)]))));
}

function startLocal(seats: (BotLevel | null)[]): void {
  const session = new LocalSession(prefs.mode, prefs.size, seats, (Math.random() * 2 ** 32) >>> 0);
  play(session, (r) => result(r, session, button('再来一局', 'primary', () => startLocal(seats)), home));
}

function play(session: LocalSession | Parameters<NonNullable<ConstructorParameters<typeof Net>[0]['onStart']>>[0], onOver: (r: Result) => void): void {
  endGame();
  document.body.classList.add('playing');
  app.replaceChildren();
  game = new Game(canvas, session, onOver);
  const quit = button('退出', 'ghost small quit', () => {
    if (session instanceof LocalSession) session.paused = true;
    const close = () => { dlg.remove(); if (session instanceof LocalSession) session.paused = false; };
    const dlg = h('div', { class: 'veil' }, h('div', { class: 'card' }, h('h2', {}, '要退出这局吗？'),
      session instanceof LocalSession ? null : h('p', {}, '联机时退出算认输。'),
      h('div', { class: 'row' }, button('退出', 'ghost', home), button('继续玩', 'primary', close))));
    app.append(dlg);
  });
  const { faceoff, timer } = game.stage.layout;
  if (faceoff) { quit.style.top = `${timer.y}px`; quit.classList.add('mid'); }
  app.append(quit);
  // 供端到端测试读取状态
  if (localStorage.getItem('ms.debug')) (window as unknown as { __game: Game }).__game = game;
}

const REASONS: Record<ModeId, Record<Result['reason'], string>> = {
  shift: { clear: '雷区清空', survive: '对手全部出局', time: '时间到，雷少者胜', lead: '' },
  race: { clear: '最先扫完', survive: '对手全部出局', time: '时间到，扫得多者胜', lead: '' },
  turf: { clear: '图已扫完，地盘大者胜', survive: '对手全部出局', time: '时间到，地盘大者胜', lead: '领先太多，追不上了' },
  survive: { clear: '', survive: '只剩最后一人', time: '时间到，命多者胜', lead: '' },
};

function result(r: Result, { mode, names, locals, views }: Session, again: HTMLElement, leave: () => void): void {
  const winners = r.rank.flatMap((k, p) => (k === 1 ? [p] : []));
  const title = winners.length > 1 ? '平局' : locals.length === 1 ? (winners[0] === locals[0] ? '你赢了' : '你输了') : `${names[winners[0]!]}胜`;
  const order = names.map((_, p) => p).sort((a, b) => r.rank[a]! - r.rank[b]!);
  const list = h('ol', { class: 'ranks' }, ...order.map((p) => side(h('li', {}, h('b', {}, String(r.rank[p])), h('span', {}, names[p]!), views[p]!.owner ? h('small', {}, `${views[p]!.owner!.filter((o) => o === p).length} 格`) : null), p)));
  app.append(h('div', { class: 'veil' }, h('div', { class: 'card' }, h('h2', { class: 'big' }, title), h('p', {}, REASONS[mode][r.reason]), list, h('div', { class: 'row' }, button('离开', 'ghost', leave), again))));
}

// ───────────────────────── 联机 ─────────────────────────

let current: { room: RoomInfo; you: number } | null = null;
let showingResult = false;

function connect(): Net {
  net?.close();
  current = null; showingResult = false;
  net = new Net({
    onRoom(room, you) {
      current = { room, you };
      if (!game && !showingResult) roomScreen();
    },
    onStart(session) {
      showingResult = false;
      play(session, (r) => {
        showingResult = true;
        result(r, session, button('回到房间', 'primary', () => { showingResult = false; endGame(); roomScreen(); }), home);
      });
    },
    onError(msg, fatal) { if (fatal) { endGame(); net?.close(); net = null; lobby(msg); } else toast(msg); },
    onLink(up) { document.body.classList.toggle('offline', !up); },
  });
  if (localStorage.getItem('ms.debug')) (window as unknown as { __net: Net }).__net = net;
  return net;
}

function toast(msg: string): void {
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

function lobby(error = ''): void {
  const invited = new URLSearchParams(location.search).get('room') ?? '';
  const name = h('input', { value: prefs.name, maxLength: 10, placeholder: '给自己起个名字', autocomplete: 'off', oninput: () => { prefs.name = name.value; save(); } });
  const code = h('input', { value: invited, maxLength: 4, inputMode: 'numeric', placeholder: '4 位房号', autocomplete: 'off', class: 'code' });
  const msg = h('p', { class: 'error', role: 'alert' }, error);
  const who = () => prefs.name.trim() || '无名';
  const join = () => {
    if (!/^\d{4}$/.test(code.value.trim())) { msg.textContent = '房号是 4 位数字'; code.focus(); return; }
    msg.textContent = '正在连接…';
    // 记在网址里，失败返回时不用重填
    history.replaceState(null, '', `?room=${code.value.trim()}`);
    connect().open({ t: 'join', code: code.value.trim(), name: who() });
  };
  code.onkeydown = (e) => { if (e.key === 'Enter') join(); };
  screen('setup', h('h2', {}, '联机对战'),
    h('label', { class: 'field' }, h('span', {}, '名字'), name),
    h('div', { class: 'field' }, h('span', {}, '房号'), h('div', { class: 'join' }, code, button('加入房间', 'primary', join))),
    msg,
    h('div', { class: 'row' }, back(home), button('新建房间', 'primary alt', () => { msg.textContent = '正在连接…'; connect().open({ t: 'create', name: who(), mode: prefs.mode, size: prefs.size }); })));
}

function roomScreen(): void {
  if (!current || !net) return;
  const { room, you } = current, n = net, host = room.seats[you]?.host ?? false;
  const link = `${location.origin}${location.pathname}?room=${room.code}`;
  history.replaceState(null, '', `?room=${room.code}`);
  const seats = h('ul', { class: 'seats' }, ...Array.from({ length: MAX_SEATS }, (_, k) => {
    const s = room.seats[k];
    const li = h('li', { class: s ? '' : 'empty' }, s ? h('b', {}, s.name) : '空位', s ? h('small', {}, [s.bot && LEVEL_NAMES[s.bot], s.host && '房主', k === you && '你', !s.online && '掉线'].filter(Boolean).join(' · ')) : null);
    return side(li, k);
  }));
  const go = button('开始', 'primary', () => n.send({ t: 'start' }));
  go.disabled = room.seats.filter((s) => s.online).length < 2;
  screen('setup', h('h2', {}, '房间 ', h('span', { class: 'num' }, room.code)),
    button('复制邀请链接', 'ghost', () => { navigator.clipboard?.writeText(link).then(() => toast('已复制，发给朋友就能加入'), () => toast(`房号 ${room.code}`)) ?? toast(`房号 ${room.code}`); }),
    seats,
    host ? modeField(room.mode, (mode) => n.send({ t: 'mode', mode })) : null,
    host ? sizeField(room.mode, room.size, (size) => n.send({ t: 'size', size })) : h('p', { class: 'hint' }, `${MODE_INFO[room.mode].name}，${SIZES[room.size]}。等房主开始。`),
    host ? h('div', { class: 'bots' },
      ...(['easy', 'normal', 'hard'] as const).map((l) => { const b = button(`加木人·${LEVEL_NAMES[l]}`, 'ghost small', () => n.send({ t: 'bot', level: l })); b.disabled = room.seats.length >= MAX_SEATS; return b; }),
      room.seats.some((s) => s.bot) ? button('移除木人', 'ghost small', () => n.send({ t: 'bot', level: null })) : null) : null,
    h('div', { class: 'row' }, button('离开', 'ghost', home), host ? go : null));
}

// ───────────────────────── 玩法 ─────────────────────────

function howto(): void {
  const pic = (s: HTMLCanvasElement, scale: number) => h('div', { class: 'pic' }, pixel(s, scale));
  const item = (p: HTMLElement, t: string, d: string) => h('li', {}, p, h('div', {}, h('h3', {}, t), h('p', {}, d)));
  const RULES_OF: Record<ModeId, () => HTMLElement[]> = {
    shift: () => [
      item(pic(art.digit(2), 4), '数字永远是真的', '它等于周围 8 格里现在还剩几颗雷。雷被拆走，数字就减少；减到 0，周围自动翻开。'),
      item(pic(art.tile(0), 4), '没雷就挖，有雷就拆', '挖到雷丢一条命，停手 3 秒。把空格当雷去拆，也要停手 2 秒以上。'),
      item(pic(art.flower(0), 3), '拆下的雷飞向对手', '它会落在对方盘上，把 3×3 重新埋住，雷就藏在里面。连拆 4 颗，第 4 颗埋 5×5。'),
      item(h('div', { class: 'pic zone' }, pixel(art.flower(1), 2)), '变黄时再拆', '雷快落到你这边时，落区会变黄。这 1.5 秒里拆掉自己一颗雷，就能把它挡下，两颗一起消失。'),
      item(pic(art.heart(true), 6), '先清空的人赢', '自己盘上没有雷、也没有雷正飞来，立刻获胜。三条命丢光就出局。'),
    ],
    race: () => [
      item(pic(art.digit(2), 4), '就是经典扫雷', '数字是周围 8 格的雷数，始终不变。大家扫的是同一张图，方向不同，而且不用猜就能解完。'),
      item(h('div', { class: 'pic stack' }, pixel(art.tile(0), 4), pixel(art.flag(), 4)), '旗子随便插', '插旗不判对错，也不停手。插了旗的格子挖不动，防止手滑。'),
      item(pic(art.digit(1), 4), '点数字，一次挖开', '周围的旗够数了，点这个数字，其余格子全部挖开。旗插错就会踩雷。'),
      item(h('div', { class: 'pic blown' }, pixel(art.mine(), 4)), '踩雷停手 3 秒', '丢一条命，雷现形留在原地。三条命丢光就出局。'),
      item(h('div', { class: 'pic track' }, h('i', {})), '先扫完的人赢', '挖开所有没雷的格子就获胜。盘面上沿的进度条标着对手扫到哪了。'),
    ],
    turf: () => [
      item(h('div', { class: 'pic stack' }, pixel(art.bare(false, 0), 48), pixel(art.digit(2), 4)), '挖开就归你', '大家共用一张大图，各从一角出发。挖开的格子染成你的颜色，一片连开就全归你。'),
      item(h('div', { class: 'pic stack' }, pixel(art.tile(1), 4), pixel(art.flag(), 4)), '有雷的格子也能抢', '认准了就拆，插上你的旗，也算一格。拆错要停手 2 秒以上，对手还看见了那格没雷。'),
      item(h('div', { class: 'pic pair' }, pixel(art.tile(art.NEAR), 2), pixel(art.tile(art.FAR), 2)), '只能往外扩', '亮的格子挨着你的地盘，可以动；暗的还够不着。四面被围时，全图随便挖。'),
      item(h('div', { class: 'pic blown' }, pixel(art.mine(), 4)), '踩雷停手 3 秒', '丢一条命，那格谁也不归。三条命丢光就出局，地盘留在图上。'),
      item(h('div', { class: 'pic track' }, h('i', {})), '地盘最大的人赢', '图扫完，或者别人已经追不上时结束。点自己的数字，雷都认出来了就一次挖开其余格子。'),
    ],
    survive: () => [
      item(h('div', { class: 'pic zone sky' }, pixel(art.flower(-1), 2)), '雷从天上落', '开打几秒后，雷一波波落下，越落越快。每波每人各落一颗，时间、位置都一样。落区提前 4 秒亮出，落地时把 3×3 重新埋住。'),
      item(pic(art.tile(0), 4), '没雷就挖，有雷就拆', '拆掉的雷直接消失。挖到雷丢一条命，停手 3 秒；把空格当雷去拆，停手 2 秒以上。'),
      item(pic(art.digit(2), 4), '数字永远是真的', '它等于周围 8 格里现在还剩几颗雷。雷落进来就加，拆走就减。'),
      item(h('div', { class: 'pic blown' }, pixel(art.mine(), 4)), '满了就挨砸', '计数牌上是"剩余雷数/上限"，快满时会闪。雷区装满后，再落下的雷当场炸开，丢一条命。'),
      item(pic(art.heart(true), 6), '活到最后的人赢', '三条命丢光就出局。拆得比落得快，才能撑到最后。'),
    ],
  };
  const list = h('ul', { class: 'rules' });
  const show = () => list.replaceChildren(...RULES_OF[prefs.mode]());
  show();
  screen('howto', h('h2', {}, '玩法'), modeField(prefs.mode, show), list,
    h('div', { class: 'row' }, back(home), button('和木人练一局', 'primary', botSetup)));
}

// ───────────────────────── 启动 ─────────────────────────

addEventListener('pointerdown', () => audio.unlock());
addEventListener('keydown', () => audio.unlock());

/** 像素字体只有在 12 物理像素的整数倍时才清晰，按屏幕密度取最接近的字号。 */
function fitType(): void {
  const dpr = devicePixelRatio || 1, fit = (css: number) => `${(Math.max(1, Math.round((css * dpr) / 12)) * 12) / dpr}px`;
  document.documentElement.style.fontSize = fit(24);
  document.documentElement.style.setProperty('--small', fit(18));
}
addEventListener('resize', fitType);

async function boot(): Promise<void> {
  fitType();
  startBackdrop(document.getElementById('backdrop') as HTMLCanvasElement);
  // 画布文字不会触发字体加载，需先等字体就绪
  await Promise.race([document.fonts.load('12px "MS Pixel"', '雷'), new Promise((r) => setTimeout(r, 2500))]);
  const saved = Net.saved(), room = new URLSearchParams(location.search).get('room');
  home();
  if (saved) connect().open({ t: 'rejoin', ...saved });
  else if (room) { history.replaceState(null, '', `?room=${encodeURIComponent(room)}`); lobby(); }
  if ('serviceWorker' in navigator && import.meta.env.PROD) void installOffline();
}

/** 首次打开就把用到的文件存好，之后断网也能玩。 */
async function installOffline(): Promise<void> {
  await navigator.serviceWorker.register('./sw.js');
  await navigator.serviceWorker.ready;
  // /cdn-cgi/ 是 Cloudflare 自己注入的请求（如访问统计），混进来会让整批缓存失败
  const used = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.startsWith(location.origin) && !u.includes('/cdn-cgi/'));
  // 逐个存并重试：网络不稳时 addAll 只要有一个失败就整批作废
  const cache = await caches.open('minefighter-v1');
  await Promise.all(['./', ...new Set(used)].map(async (u) => {
    for (let k = 0; k < 4; k++) {
      try { await cache.add(u); return; } catch { await new Promise((r) => setTimeout(r, 1500 * (k + 1))); }
    }
  }));
}
void boot();
