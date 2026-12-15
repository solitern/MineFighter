import { BLOWN, FLAG, HIDDEN } from '../core/solver.ts';
import { reachable } from '../core/turf.ts';
import { RULES } from '../core/types.ts';
import type { GameEvent, Incoming } from '../core/types.ts';
import { audio } from './audio.ts';
import { mood } from './backdrop.ts';
import { cellCenter, computeLayout, toLocal, toScreen, type Layout, type Panel } from './layout.ts';
import type { Session } from './session.ts';
import * as art from './sprites.ts';

type Point = { x: number; y: number };
interface Bit { x: number; y: number; vx: number; vy: number; g: number; life: number; max: number; size: number; u: number; color: string; }
interface Ring { x: number; y: number; r0: number; r1: number; t: number; dur: number; color: string; u: number; }
interface Blast { x: number; y: number; t: number; r: number; u: number; }
interface Label { x: number; y: number; text: string; t: number; dur: number; size: number; color: string; rot: boolean; }
/** 化解：守方的花撞向来袭的花 */
interface Clash { a: Point; b: Point; from: number; foe: number; t: number; u: number; }
/** 雷花的出发点 */
interface Flight extends Point { born: number; }

/** 每个座位的动画时间戳（毫秒，performance 时钟） */
class SeatFx {
  lift: Float64Array; drop: Float64Array; pulse: Float64Array; bloom: Float64Array;
  num: Int8Array; mended: Uint8Array;
  shake = 0; flash = 0; lost = 0; bump = 0; hp = RULES.hp as number; mines = -1; fire = 0;
  cx: number; cy: number;
  constructor(n: number, cells: number[]) {
    this.lift = new Float64Array(n * n); this.drop = new Float64Array(n * n);
    this.pulse = new Float64Array(n * n); this.bloom = new Float64Array(n * n);
    this.num = Int8Array.from(cells); this.mended = new Uint8Array(n * n);
    this.cx = this.cy = (n - 1) / 2;
  }
}

const LIFT_MS = 170, DROP_MS = 190, FLY_MS = 1000, CLASH_MS = 220, BLAST_MS = 620, MAX_BITS = 700;
const FIRE = ['#fff8dc', '#ffd23e', '#ff9838', '#f2503f', '#7d2b35'];
const ease = (t: number) => 1 - (1 - t) ** 3;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;
/** 稳定的伪随机，同一格每次取值相同 */
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

export interface SeatControl {
  /** 触屏主操作 */
  mode: 'dig' | 'defuse';
  /** 键盘光标；null 表示未启用 */
  cursor: Point | null;
}

export class Stage {
  layout!: Layout;
  readonly controls: SeatControl[];
  hover: { p: number; i: number } | null = null;
  /** 正在长按的格子，用来画蓄力条 */
  holds = new Map<number, { p: number; i: number; t: number }>();
  private ctx: CanvasRenderingContext2D;
  private W = 0; private H = 0; private dpr = 1;
  private fx: SeatFx[];
  private bits: Bit[] = [];
  private rings: Ring[] = [];
  private blasts: Blast[] = [];
  private labels: Label[] = [];
  private clashes: Clash[] = [];
  private flights = new Map<number, Flight>();
  /** 雷潮很密时别每颗都响 */
  private dropSound = -Infinity;
  private ready = new Set<number>();
  private lastFrame = 0;
  private lastCount = 4;
  private winner = -1;
  private ended = false;
  /** 结束那一刻的对局时间；联机的时钟在结束后仍会往前走，要定住 */
  private endedAt = 0;
  /** 抢地盘：所有人共用一张图 */
  private readonly shared: boolean;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(readonly canvas: HTMLCanvasElement, readonly session: Session, readonly touch: boolean) {
    this.ctx = canvas.getContext('2d')!;
    this.shared = session.mode === 'turf';
    this.fx = session.views.map((v) => new SeatFx(session.n, v.cells));
    this.controls = session.views.map(() => ({ mode: 'dig' as const, cursor: null }));
    this.resize();
  }

  resize(): void {
    const { clientWidth: W, clientHeight: H } = this.canvas;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.W = W; this.H = H;
    this.canvas.width = Math.round(W * this.dpr); this.canvas.height = Math.round(H * this.dpr);
    this.layout = computeLayout(W, H, this.session.n, this.session.views.length, { aimed: this.session.mode === 'shift', shared: this.shared }, this.session.locals, this.touch, this.dpr);
  }

  /** 几位本机玩家共看一块大图 */
  get communal(): boolean { return this.shared && this.layout.panels.length === 1 && this.session.locals.length > 1; }
  panelOf(p: number): Panel { return this.layout.panels.find((q) => q.p === p) ?? this.layout.panels[0]!; }
  /** p 的盘面出现在哪些画面区域里；共用一张图时每块都是 */
  private panelsOf(p: number): Panel[] { return this.shared ? this.layout.panels : [this.panelOf(p)]; }

  /** 屏幕坐标命中哪块盘的哪一格或哪个按钮 */
  hit(x: number, y: number): { p: number; i?: number; button?: Panel['buttons'][number]['id'] } | null {
    const { n } = this.session;
    for (const q of this.layout.panels) {
      const l = toLocal(q, x, y);
      if (l.x < 0 || l.y < 0 || l.x > q.w || l.y > q.h) continue;
      const b = q.buttons.find((k) => l.x >= k.x && l.x <= k.x + k.w && l.y >= k.y && l.y <= k.y + k.h);
      if (b) return { p: q.p, button: b.id };
      const cx = Math.floor((l.x - q.bx) / q.cell), cy = Math.floor((l.y - q.by) / q.cell);
      return cx >= 0 && cy >= 0 && cx < n && cy < n ? { p: q.p, i: cy * n + cx } : { p: q.p };
    }
    return null;
  }

  // ───────────────────────── 事件 → 特效 ─────────────────────────

  handle(events: GameEvent[], now: number): void {
    const { n, locals } = this.session;
    const mine = (p: number) => locals.includes(p);
    const mid = { x: this.W / 2, y: this.H / 2 };
    for (const e of events) switch (e.t) {
      case 'go': audio.go(); this.say(mid, '开扫！', 72, art.YELLOW, 900); break;
      case 'rush': audio.rush(); this.say(mid, this.session.mode === 'shift' || this.session.mode === 'survive' ? '急流！' : '最后一分钟', 72, '#ff7468', 1400); break;
      case 'open': {
        for (const q of this.panelsOf(e.p)) {
          const f = this.fx[q.p]!;
          for (const { i, d } of e.cells) { f.lift[i] = now + d * 24; f.drop[i] = 0; f.mended[i] = 0; }
          if (this.shared && e.cells.length >= 4) this.say(cellCenter(q, n, e.cells[0]!.i), `+${e.cells.length}`, q.cell * 0.9, art.SIDES[e.p]!.light, 900, q.rot);
        }
        if (mine(e.p)) audio.open(e.cells.length);
        break;
      }
      case 'defuse': {
        const z = art.SIDES[e.p]!;
        for (const q of this.panelsOf(e.p)) {
          const c = cellCenter(q, n, e.i);
          this.fx[q.p]!.pulse[e.i] = now;
          this.ring(c, q.cell * 0.4, q.cell * 1.7, 300, art.WHITE, q.u);
          this.burst(c, [z.base, z.light, art.WHITE], 14, q);
          if (e.combo >= 2) this.say({ x: c.x, y: c.y - q.cell }, `连击×${e.combo}`, Math.min(q.cell * 0.55 + e.combo * 1.5, 48), art.YELLOW, 850, q.rot);
        }
        if (mine(e.p)) audio.defuse(e.combo);
        break;
      }
      case 'launch':
        this.flights.set(e.inc.id, { ...this.center(e.p, e.i), born: now });
        if (mine(e.to)) audio.incoming();
        break;
      case 'drop': {
        // 从落区正上方掉下来
        const c = this.center(e.p, e.inc.c), q = this.panelOf(e.p);
        this.flights.set(e.inc.id, { x: c.x, y: c.y + (q.rot ? 1 : -1) * q.cell * 7, born: now });
        if (mine(e.p) && now - this.dropSound > 1500) { this.dropSound = now; audio.incoming(); }
        break;
      }
      case 'crush': {
        const q = this.panelOf(e.p), c = this.center(e.p, e.inc.c), f = this.fx[e.p]!;
        this.flights.delete(e.inc.id);
        f.shake = 8; f.flash = now;
        this.blasts.push({ ...c, t: now, r: q.cell * 2.6, u: q.u });
        this.burst(c, FIRE, 34, q, 1.7);
        this.say({ x: c.x, y: c.y - q.cell * 1.2 }, '满了！', q.cell * 0.8, '#ff7468', 1000, q.rot);
        if (mine(e.p)) { audio.boom(); navigator.vibrate?.(180); }
        break;
      }
      case 'intercept': {
        this.clashes.push({ a: this.center(e.p, e.i), b: this.pose(e.p, e.inc, now), from: e.p, foe: e.inc.from, t: now, u: this.panelOf(e.p).u });
        this.flights.delete(e.inc.id);
        break;
      }
      case 'land': {
        const f = this.fx[e.p]!, q = this.panelOf(e.p), c = this.center(e.p, e.inc.c), z = art.sideOf(e.inc.from);
        for (const i of e.cells) {
          const d = Math.max(Math.abs((i % n) - (e.inc.c % n)), Math.abs(Math.floor(i / n) - Math.floor(e.inc.c / n)));
          f.drop[i] = now + d * 55; f.lift[i] = 0; f.mended[i] = 1;
        }
        this.flights.delete(e.inc.id);
        this.ring(c, q.cell, q.cell * (e.inc.r + 2), 340, z.light, q.u);
        this.burst(c, [z.base, z.light, '#5d6f6a'], 20, q);
        f.shake = Math.max(f.shake, e.inc.r === 2 ? 5 : 3);
        if (mine(e.p)) audio.land();
        break;
      }
      case 'fizzle': {
        const z = art.sideOf(e.inc.from);
        this.burst(this.pose(e.p, e.inc, now), [z.light, z.base], 8, this.panelOf(e.p));
        this.flights.delete(e.inc.id);
        break;
      }
      case 'boom': {
        for (const q of this.panelsOf(e.p)) {
          const f = this.fx[q.p]!, c = cellCenter(q, n, e.i);
          // 共用一张图时，别人踩雷不晃自己的画面
          if (!this.shared || q.p === e.p || (this.communal && mine(e.p))) { f.shake = 8; f.flash = now; }
          this.blasts.push({ ...c, t: now, r: q.cell * 2.6, u: q.u });
          this.burst(c, FIRE, 34, q, 1.7);
        }
        if (mine(e.p)) { audio.boom(); navigator.vibrate?.(180); }
        break;
      }
      case 'flag':
        this.fx[e.p]!.pulse[e.i] = now;
        if (mine(e.p)) audio.flag(e.on);
        break;
      case 'far': {
        if (!mine(e.p)) break;
        const q = this.panelOf(e.p), c = cellCenter(q, n, e.i);
        this.say({ x: c.x, y: c.y - q.cell * 0.6 }, '够不着', q.cell * 0.6, art.WHITE, 600, q.rot);
        break;
      }
      case 'misfire': {
        for (const q of this.panelsOf(e.p)) {
          const c = cellCenter(q, n, e.i);
          if (!this.shared || q.p === e.p) this.fx[q.p]!.shake = 4;
          this.say({ x: c.x, y: c.y - q.cell }, '误拆', q.cell * 0.6, '#ff7468', 850, q.rot);
        }
        if (mine(e.p)) { audio.misfire(); navigator.vibrate?.(60); }
        break;
      }
      case 'ko': {
        const q = this.panelOf(e.p), z = art.SIDES[e.p]!;
        if (this.shared) { this.say(mid, `${this.session.names[e.p]!}出局`, 48, z.light, 1400); break; }
        this.burst(toScreen(q, q.w / 2, q.by + (q.cell * n) / 2), [z.base, z.dark, z.light], 80, q, 2.4);
        break;
      }
      case 'over': {
        this.ended = true;
        this.endedAt = this.session.time;
        const best = e.rank.flatMap((r, p) => (r === 1 ? [p] : []));
        if (best.length === 1) {
          this.winner = best[0]!;
          const o = (n - 1) / 2, owner = this.session.views[0]!.owner;
          for (const q of this.panelsOf(this.winner)) for (let i = 0; i < n * n; i++)
            if (!owner || owner[i] === this.winner) this.fx[q.p]!.bloom[i] = now + 200 + Math.hypot((i % n) - o, Math.floor(i / n) - o) * 90;
        }
        if (best.some(mine)) audio.win(); else audio.lose();
        break;
      }
    }
  }

  private center(p: number, i: number): Point { return cellCenter(this.panelOf(p), this.session.n, i); }
  private say(c: Point, text: string, size: number, color: string, dur: number, rot = false): void {
    this.labels.push({ ...c, text, size, color, dur, t: performance.now(), rot });
  }
  private ring(c: Point, r0: number, r1: number, dur: number, color: string, u: number): void {
    this.rings.push({ x: c.x, y: c.y, r0, r1, dur, color, u, t: performance.now() });
  }
  private bit(b: Bit): void { if (this.bits.length < MAX_BITS) this.bits.push(b); }
  private burst(c: Point, colors: readonly string[], count: number, q: Panel, force = 1): void {
    for (let k = 0; k < count; k++) {
      const a = rand(0, 6.283), v = rand(1.5, 6.5) * q.cell * force;
      this.bit({ x: c.x, y: c.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - q.cell * 1.5, g: q.cell * 15, life: 0, max: rand(0.3, 0.75), size: pick([1, 2, 2, 3]), u: q.u, color: pick(colors) });
    }
  }

  // ───────────────────────── 基本画法 ─────────────────────────

  private snap(v: number): number { return Math.round(v * this.dpr) / this.dpr; }

  /** 切角方块，角上缺一个逻辑像素 */
  private box(x: number, y: number, w: number, h: number, u: number, color: string): void {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.fillRect(x + u, y, w - u * 2, h);
    ctx.fillRect(x, y + u, w, h - u * 2);
  }

  /** 像素字号只能是 12 物理像素的整数倍 */
  private setFont(css: number): number {
    const k = Math.max(1, Math.round((css * this.dpr) / 12)), size = (12 * k) / this.dpr;
    this.ctx.font = `${size}px ${art.FONT}`;
    return size;
  }

  /** 以 y 为竖直中线写字，下方带一个像素的硬阴影。返回宽度。 */
  private text(s: string, x: number, y: number, css: number, color: string, align: 0 | 0.5 | 1 = 0.5, shadow: string | null = art.SHADOW): number {
    const { ctx } = this, size = this.setFont(css), w = ctx.measureText(s).width;
    const X = this.snap(x - w * align), Y = this.snap(y + size * 0.36);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    if (shadow) { ctx.fillStyle = shadow; ctx.fillText(s, X, Y + size / 12); }
    ctx.fillStyle = color; ctx.fillText(s, X, Y);
    return w;
  }

  /** 四角框：len、th 为臂长与粗细 */
  private corners(x: number, y: number, s: number, len: number, th: number, color: string): void {
    const { ctx } = this;
    ctx.fillStyle = color;
    for (const ex of [0, 1]) for (const ey of [0, 1]) {
      ctx.fillRect(ex ? x + s - len : x, ey ? y + s - th : y, len, th);
      ctx.fillRect(ex ? x + s - th : x, ey ? y + s - len : y, th, len);
    }
  }

  /** size 为边长，单位是逻辑像素 */
  private flower(x: number, y: number, p: number, size: number, u: number, frame: number): void {
    const s = art.flower(p, frame, size), w = s.width * u;
    this.ctx.drawImage(s, this.snap(x - w / 2), this.snap(y - w / 2), w, w);
  }

  // ───────────────────────── 绘制 ─────────────────────────

  draw(now: number): void {
    const { ctx, session: s } = this;
    const dt = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;
    mood.heat = s.time > s.limitMs - RULES.rushMs && this.winner < 0 ? 1 : 0;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.imageSmoothingEnabled = false;

    for (const q of this.layout.panels) this.drawPanel(q, now, dt);
    this.drawTimer(now);
    this.drawEffects(now, dt);
    if (!this.ended) s.views.forEach((v, p) => v.incoming.forEach((inc) => this.drawFlight(p, inc, now)));

    if (s.time < 0) {
      const left = Math.ceil(-s.time / 1000);
      if (left !== this.lastCount) { this.lastCount = left; audio.tick(); this.say({ x: this.W / 2, y: this.H / 2 }, String(left), 108, art.WHITE, 850); }
    }
    // 胜者彩纸
    if (this.winner >= 0 && Math.random() < (this.calm ? 0.1 : 0.7)) {
      const z = art.SIDES[this.winner]!;
      this.bit({ x: rand(0, this.W), y: -10, vx: rand(-30, 30), vy: rand(90, 190), g: 12, life: 0, max: 6, size: 3, u: this.panelOf(this.winner).u, color: pick([z.base, z.light, art.YELLOW, art.WHITE]) });
    }
  }

  private drawPanel(q: Panel, now: number, dt: number): void {
    const { ctx, session: s } = this, { n } = s, { u, cell } = q, v = s.views[q.p]!, f = this.fx[q.p]!, B = cell * n;
    ctx.save();
    if (q.rot) { ctx.translate(q.x + q.w, q.y + q.h); ctx.rotate(Math.PI); } else ctx.translate(q.x, q.y);
    if (f.shake > 0.4 && !this.calm) ctx.translate(Math.round(rand(-1, 1) * f.shake) * u, Math.round(rand(-1, 1) * f.shake) * u);
    f.shake *= Math.exp(-dt * 9);

    const m = u * 3;
    this.box(q.bx - m, q.by - m + u * 3, B + m * 2, B + m * 2, u, art.SHADOW);
    this.box(q.bx - m, q.by - m, B + m * 2, B + m * 2, u, art.PANEL);
    if (this.shared) this.drawChips(q, now); else this.drawHead(q, now);
    if (s.mode === 'race') this.drawProgress(q);

    const at = (i: number) => [q.bx + (i % n) * cell, q.by + Math.floor(i / n) * cell] as const;
    const near = (i: number) => {
      const x = i % n, y = Math.floor(i / n);
      for (let Y = Math.max(0, y - 1); Y <= Math.min(n - 1, y + 1); Y++) for (let X = Math.max(0, x - 1); X <= Math.min(n - 1, x + 1); X++) if (v.cells[Y * n + X]! < 0) return true;
      return false;
    };
    const { owner } = v, blank = this.shared ? art.NEAR : q.p, players = this.communal ? s.locals : [q.p];
    const reach = owner && players.filter((p) => s.views[p]!.alive).map((p) => reachable(n, v.cells, owner, p));
    const hv = this.hover && s.views[this.hover.p]!, can = q.hero && !!hv && hv.alive && s.time >= hv.stunUntil && this.panelOf(this.hover!.p) === q;
    const falling: number[] = [];

    for (let i = 0; i < n * n; i++) {
      const c = v.cells[i]!, [x, y] = at(i);
      const odd = ((i % n) + Math.floor(i / n)) % 2 === 1;
      if (c === BLOWN && owner && owner[i]! >= 0) {
        const hop = now - f.pulse[i]! < 110 ? u * 2 : 0;
        ctx.drawImage(art.bare(odd), x, y, cell, cell);
        ctx.drawImage(art.tile(owner[i]!), x, y - hop, cell, cell);
        ctx.drawImage(art.flag(), x, y - hop * 2, cell, cell);
        continue;
      }
      if (c === BLOWN) {
        ctx.fillStyle = '#93303a'; ctx.fillRect(x, y, cell, cell);
        ctx.drawImage(art.mine(), x + u / 2, y + u / 2, u * 11, u * 11);
        continue;
      }
      if (c < 0) {
        f.num[i] = HIDDEN;
        if (f.drop[i]! && now < f.drop[i]! + DROP_MS) {
          ctx.drawImage(art.bare(odd), x, y, cell, cell);
          if (now >= f.drop[i]!) falling.push(i);
        } else {
          const near = !reach || reach.some((r) => r[i]);
          const hot = can && !this.touch && this.hover!.i === i && near;
          ctx.drawImage(art.tile(near ? blank : art.FAR, !!f.mended[i], hot), x, y - (hot ? u : 0), cell, cell);
          if (c === FLAG) ctx.drawImage(art.flag(), x, y - (hot ? u : 0) - (now - f.pulse[i]! < 90 ? u * 2 : 0), cell, cell);
        }
        continue;
      }
      if (f.lift[i]! > now) { ctx.drawImage(art.tile(blank), x, y, cell, cell); continue; }
      ctx.drawImage(art.bare(odd, owner?.[i]), x, y, cell, cell);
      const t = f.lift[i] ? (now - f.lift[i]!) / LIFT_MS : 1;
      if (t < 1) {
        // 翻牌：横向压扁
        const w = cell * (1 - t);
        ctx.drawImage(art.tile(owner ? owner[i]! : q.p, false, true), x + (cell - w) / 2, y - u * 3 * t, w, cell);
        if (t < 0.5) continue;
      }
      if (f.num[i] !== c) { if (f.num[i] !== HIDDEN) f.pulse[i] = (c > f.num[i]! ? -1 : 1) * now; f.num[i] = c; }
      if (c === 0 && !near(i)) continue;
      const k = f.pulse[i] ? (now - Math.abs(f.pulse[i]!)) / 320 : 1;
      if (k < 1) {
        ctx.globalAlpha = k < 0.4 ? 0.55 : 0.25;
        ctx.fillStyle = f.pulse[i]! > 0 ? art.WHITE : '#ff7468';
        ctx.fillRect(x, y, cell, cell);
        ctx.globalAlpha = 1;
      }
      ctx.drawImage(art.digit(c), x, y - (k < 1 ? Math.round(Math.sin(k * Math.PI) * 3) * u : 0), cell, cell);
    }
    for (const i of falling) {
      const t = (now - f.drop[i]!) / DROP_MS, [x, y] = at(i);
      ctx.drawImage(art.tile(q.p, true), x, y - Math.round((1 - t * t) * 14) * u, cell, cell);
    }

    if (!this.ended) {
      for (const inc of v.incoming) this.drawZone(q, inc, now);
      if (q.hero) for (const p of players) if (s.views[p]!.alive) this.drawCursors(q, p, now, dt);
    }
    if (!this.communal && (v.alive || !this.shared)) this.drawStatus(q);
    if (f.flash && now - f.flash < 110 && !this.calm) { ctx.fillStyle = '#fff8dc'; ctx.fillRect(q.bx, q.by, B, B); }
    if (this.winner === q.p || (this.shared && this.winner >= 0)) for (let i = 0; i < n * n; i++) {
      const t = (now - f.bloom[i]!) / 260;
      if (t <= 0 || !f.bloom[i]) continue;
      const [x, y] = at(i), w = 11 * ease(Math.min(1, t));
      this.flower(x + cell / 2, y + cell / 2 + Math.round(Math.sin(now / 260 + (i % n) * 0.6) * 1.2) * u, this.winner, w, u, Math.floor(now / 160) + i);
    }
    for (const b of q.buttons) this.drawButton(q, b);
    ctx.restore();
  }

  private drawHead(q: Panel, now: number): void {
    const { ctx, session: s } = this, v = s.views[q.p]!, f = this.fx[q.p]!, z = art.SIDES[q.p]!, B = q.cell * s.n;
    const h = q.hu, H = h * 17, left = q.bx - q.u * 3, right = q.bx + B + q.u * 3;
    const top = this.snap(q.by - q.u * 3 - h * 3 - H), mid = top + H / 2;
    if (f.mines !== v.mines) { if (f.mines >= 0) f.bump = now; f.mines = v.mines; }
    const pop = now - f.bump < 130 ? h : 0;

    // 计数牌：连击时牌顶起火。生存里显示"剩余/上限"，快满时闪白
    const label = v.cap ? `${v.mines}/${v.cap}` : String(v.mines), danger = !!v.cap && v.mines >= v.cap - 2 && v.alive && Math.floor(now / 250) % 2 === 0;
    const W = h * (label.length * 6 + 22);
    f.fire += ((v.combo >= 2 ? Math.min(v.combo + 2, 11) : 0) - f.fire) * 0.12;
    if (f.fire > 0.5) {
      const cols = Math.round(W / h) - 2;
      for (let k = 0; k < cols; k++) {
        const wave = 0.5 + 0.3 * Math.sin(now / 90 + k * 0.9) + 0.35 * Math.sin(now / 57 - k * 1.7), tall = Math.max(1, Math.round(f.fire * wave));
        [[1, '#f2503f'], [0.65, '#ff9838'], [0.32, art.YELLOW]].forEach(([r, color]) => {
          const t = Math.round(tall * (r as number)) * h;
          ctx.fillStyle = color as string; ctx.fillRect(left + (k + 1) * h, top - t, h, t);
        });
      }
    }
    this.box(left, top + h * 2, W, H, h, art.SHADOW);
    this.box(left, top - pop, W, H, h, danger ? art.WHITE : z.base);
    ctx.drawImage(art.mine(), left + h * 3, this.snap(mid - h * 5.5) - pop, h * 11, h * 11);
    this.text(label, left + h * 17, mid - pop, h * 12, danger ? art.SHADOW : art.WHITE, 0, danger ? undefined : z.dark);

    // 命
    const hearts = h * (RULES.hp * 9 - 2);
    if (v.hp < f.hp) f.lost = now;
    f.hp = v.hp;
    for (let k = 0; k < RULES.hp; k++) {
      const hit = k === v.hp && now - f.lost < 500, jump = hit ? Math.round(Math.sin((now - f.lost) / 40) * 2) * h : 0;
      ctx.drawImage(art.heart(k < v.hp || (hit && Math.floor(now / 70) % 2 === 0)), right - hearts + k * h * 9, this.snap(mid - h * 3.5) + jump, h * 7, h * 7);
    }
    // 名字：放不下先缩小字号，再截断
    const room = right - left - W - hearts - h * 8, cx = left + W + h * 4 + room / 2;
    this.fitText(s.names[q.p]!, cx, mid, room, h * 12, z.light);
  }

  /** 居中写一段不超过 room 宽的字 */
  private fitText(name: string, cx: number, mid: number, room: number, size: number, color: string, shadow?: string): void {
    const { ctx } = this, one = 12 / this.dpr;
    const fits = () => { this.setFont(size); return ctx.measureText(name).width <= room; };
    while (!fits() && size - one >= 12) size -= one;
    if (!fits()) { do name = name.slice(0, -1); while (name && (this.setFont(size), ctx.measureText(`${name}…`).width > room)); if (name) name += '…'; }
    this.text(name, cx, mid, size, color, 0.5, shadow);
  }

  /** 抢地盘的顶栏：每人一块牌（地盘数、名字、命），盘面上沿是按地盘比例分色的横条。 */
  private drawChips(q: Panel, now: number): void {
    const { ctx, session: s } = this, { u } = q, B = q.cell * s.n, h = q.hu, H = h * 17, count = s.views.length;
    const left = q.bx - u * 3, gap = h * 4, W = this.snap((B + u * 6 - gap * (count - 1)) / count), top = this.snap(q.by - u * 3 - h * 4 - H), mid = top + H / 2;
    ctx.fillStyle = art.SHADOW; ctx.fillRect(q.bx, q.by - u * 3, B, u * 2);
    let bar = 0;
    s.views.forEach((v, p) => {
      const f = this.fx[p]!, z = art.SIDES[p]!, x = this.snap(left + p * (W + gap)), area = v.owner!.reduce((a, o) => a + (o === p ? 1 : 0), 0);
      const w = Math.round((B * area) / s.n ** 2 / u) * u;
      ctx.fillStyle = z.light; ctx.fillRect(q.bx + bar, q.by - u * 3, w, u * 2);
      bar += w;
      if (f.mines !== area) { if (f.mines >= 0) f.bump = now; f.mines = area; }
      const y = top - (now - f.bump < 130 ? h : 0);
      // 白框标出自己
      if (!this.communal && p === q.p) this.box(x - h, y - h, W + h * 2, H + h * 2, h, art.WHITE);
      else this.box(x, top + h * 2, W, H, h, art.SHADOW);
      this.box(x, y, W, H, h, z.base);
      const tw = this.text(String(area), x + h * 4, mid - (top - y), h * 12, art.WHITE, 0, z.dark);
      const hearts = h * (RULES.hp * 8 - 1), hx = x + W - h * 4 - hearts, room = hx - x - tw - h * 10;
      if (v.hp < f.hp) f.lost = now;
      f.hp = v.hp;
      const stun = Math.ceil(this.stunLeft(p) / 1000), cy = mid - (top - y);
      if (!v.alive) this.text('出局', x + W - h * 4, cy, h * 12, z.light, 1, z.dark);
      else if (stun > 0 && !this.ended) this.text(`停手 ${stun}`, x + W - h * 4, cy, h * 12, art.WHITE, 1, z.dark);
      else {
        for (let k = 0; k < RULES.hp; k++) ctx.drawImage(art.heart(k < v.hp, true), hx + k * h * 8, this.snap(cy - h * 3.5), h * 7, h * 7);
        if (room > h * 12) this.fitText(s.names[p]!, hx - h * 3 - room / 2, cy, room, h * 12, art.WHITE, z.dark);
      }
    });
  }

  /** 已挖开的安全格占比 */
  private progress(p: number): number {
    const v = this.session.views[p]!;
    let opened = 0, hidden = 0;
    for (const c of v.cells) if (c >= 0) opened++; else if (c === HIDDEN) hidden++;
    // 计数牌已扣掉旗数，所以没插旗的格子减去它就是还没挖的安全格
    return opened / (opened + hidden - v.mines);
  }

  /** 盘面上沿的进度条；对手的位置用其颜色的竖标标出，像在同一条跑道上。 */
  private drawProgress(q: Panel): void {
    const { ctx, session: s } = this, { u } = q, w = q.cell * s.n, y = q.by - u * 3;
    ctx.fillStyle = art.SHADOW; ctx.fillRect(q.bx, y, w, u * 2);
    const at = (p: number) => Math.round((w * this.progress(p)) / u) * u;
    ctx.fillStyle = art.SIDES[q.p]!.light; ctx.fillRect(q.bx, y, at(q.p), u * 2);
    s.views.forEach((v, p) => {
      if (p === q.p || !v.alive) return;
      const x = q.bx + Math.min(at(p), w - u * 2);
      ctx.fillStyle = art.SHADOW; ctx.fillRect(x - u, y - u * 2, u * 4, u * 4);
      ctx.fillStyle = art.SIDES[p]!.base; ctx.fillRect(x, y - u, u * 2, u * 3);
    });
  }

  private drawZone(q: Panel, inc: Incoming, now: number): void {
    const { ctx, session: s } = this, { n } = s, { u } = q, left = inc.landAt - s.time;
    const ready = left <= RULES.catchMs && s.mode !== 'survive', size = (inc.r * 2 + 1) * q.cell, blink = Math.floor(now / 90) % 2 === 0;
    const x = q.bx + ((inc.c % n) - inc.r) * q.cell, y = q.by + (Math.floor(inc.c / n) - inc.r) * q.cell;
    if (ready && !this.ready.has(inc.id)) {
      this.ready.add(inc.id);
      if (q.hero) this.ring(toScreen(q, x + size / 2, y + size / 2), size, size * 0.6, 200, art.YELLOW, u);
    }
    // 平时用攻击者的颜色；黄色只留给"现在可以化解"
    const color = ready ? (blink ? '#fff3b8' : art.YELLOW) : art.sideOf(inc.from).light, off = ready && blink ? u : 0;
    ctx.globalAlpha = ready ? 0.3 : 0.16; ctx.fillStyle = color; ctx.fillRect(x, y, size, size); ctx.globalAlpha = 1;
    this.corners(x - off - u, y - off - u, size + (off + u) * 2, u * 10, u * 4, art.SHADOW);
    this.corners(x - off, y - off, size + off * 2, u * 8, u * 2, color);
    const bar = size - u * 8, k = Math.max(0, Math.min(1, left / inc.flight));
    ctx.fillStyle = art.SHADOW; ctx.fillRect(x + u * 4, y + size - u * 6, bar, u * 4);
    ctx.fillStyle = color; ctx.fillRect(x + u * 5, y + size - u * 5, Math.round(((bar - u * 2) * k) / u) * u, u * 2);
  }

  private drawCursors(q: Panel, p: number, now: number, dt: number): void {
    const { ctx } = this, { n } = this.session, { u, cell } = q, f = this.fx[p]!;
    const cur = this.controls[p]!.cursor;
    if (cur) {
      const k = 1 - Math.exp(-dt * 36);
      f.cx += (cur.x - f.cx) * k; f.cy += (cur.y - f.cy) * k;
      const o = u * (1 + (Math.floor(now / 260) % 2)), x = this.snap(q.bx + f.cx * cell) - o, y = this.snap(q.by + f.cy * cell) - o, w = cell - u + o * 2;
      this.corners(x - u, y - u, w + u * 2, u * 6, u * 4, art.SHADOW);
      this.corners(x, y, w, u * 4, u * 2, this.communal ? art.SIDES[p]!.light : art.WHITE);
    }
    // 手指会挡住格子，蓄力条画在上方
    for (const h of this.holds.values()) if (h.p === p) {
      const t = Math.min(1, (now - h.t) / 260), w = u * 30, x = this.snap(q.bx + ((h.i % n) + 0.5) * cell - w / 2), y = q.by + (Math.floor(h.i / n) - 1.4) * cell;
      this.box(x, y, w, u * 7, u, art.SHADOW);
      ctx.fillStyle = art.YELLOW; ctx.fillRect(x + u * 2, y + u * 2, Math.round(26 * t) * u, u * 3);
    }
  }

  private drawStatus(q: Panel): void {
    const { ctx, session: s } = this, v = s.views[q.p]!, B = q.cell * s.n, cx = q.bx + B / 2, cy = q.by + B / 2;
    const left = this.stunLeft(q.p);
    if (v.alive && (left <= 0 || this.ended)) return;
    ctx.globalAlpha = v.alive ? 0.6 : 0.8; ctx.fillStyle = art.SHADOW; ctx.fillRect(q.bx, q.by, B, B); ctx.globalAlpha = 1;
    if (!v.alive) { this.text('出局', cx, cy, B * 0.18, '#8fa39d'); return; }
    this.text(String(Math.ceil(left / 1000)), cx, cy - q.u * 4, B * 0.22, art.WHITE);
    const w = q.u * 42, x = this.snap(cx - w / 2), y = this.snap(cy + B * 0.12);
    this.box(x, y, w, q.u * 6, q.u, art.SHADOW);
    ctx.fillStyle = '#ff7468'; ctx.fillRect(x + q.u * 2, y + q.u * 2, Math.round((38 * left) / v.stunMs) * q.u, q.u * 2);
  }

  /** 还要停手多久。开局倒计时时对局时间是负的，不能拿来和停手截止时刻相减 */
  private stunLeft(p: number): number {
    const { time } = this.session, v = this.session.views[p]!;
    return time < 0 || !v.stunMs ? 0 : Math.max(0, v.stunUntil - time);
  }

  private drawButton(q: Panel, b: Panel['buttons'][number]): void {
    const z = art.SIDES[q.p]!, { target } = this.session.views[q.p]!, u = Math.max(2 / this.dpr, this.snap(2)), on = b.id === this.controls[q.p]!.mode;
    const x = this.snap(b.x), y = this.snap(b.y), w = this.snap(b.w), h = this.snap(b.h) - u * 2;
    const [face, edge] = b.id === 'target' ? (target === null ? [art.PANEL, art.SHADOW] : [art.SIDES[target]!.base, art.SIDES[target]!.dark]) : on ? [z.base, z.dark] : [art.PANEL, art.SHADOW];
    const down = on ? 0 : u;
    this.box(x, y + u * 2, w, h, u, edge);
    this.box(x, y + down, w, h, u, face);
    const label = b.id === 'dig' ? '挖' : b.id === 'defuse' ? (this.session.mode === 'race' ? '旗' : '拆') : `攻击 ${target === null ? '随机' : art.SIDES[target]!.name}`;
    this.text(label, x + w / 2, y + h / 2 + down, b.id !== 'target' ? 24 : w < 110 ? 15 : 19, on || b.id === 'target' ? art.WHITE : '#8fa39d');
  }

  private drawTimer(now: number): void {
    const { session: s } = this, { x, y } = this.layout.timer;
    const left = Math.max(0, Math.ceil((s.limitMs - Math.max(0, this.ended ? this.endedAt : s.time)) / 1000)), rush = left <= RULES.rushMs / 1000;
    const u = this.snap(2), w = u * 40, h = u * 17, X = this.snap(x - w / 2), Y = this.snap(y - h / 2) + (rush && now % 1000 < 120 ? u : 0);
    this.box(X, Y, w, h, u, art.PANEL);
    this.text(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, X + w / 2, Y + h / 2, 24, rush ? '#ff7468' : art.WHITE);
  }

  /** 雷花此刻的位置与大小：先抛到落区上空，悬停，再砸下。 */
  private pose(p: number, inc: Incoming, now: number): Point & { k: number; flying: boolean } {
    const q = this.panelOf(p), b = this.center(p, inc.c), fl = this.flights.get(inc.id), left = inc.landAt - this.session.time;
    const fall = Math.max(0, 1 - left / 260), up = q.rot ? 1 : -1;
    const ty = b.y + up * (q.cell * 0.5 * (1 - fall * fall) + Math.round(Math.sin(now / 220 + inc.id)) * q.u * 2 * (1 - fall));
    const fly = fl ? Math.min(1, (now - fl.born) / Math.min(FLY_MS, inc.flight * 0.5)) : 1;
    if (!fl || fly >= 1) return { x: b.x, y: ty, k: 1, flying: false };
    const t = fly < 0.5 ? 2 * fly * fly : 1 - (-2 * fly + 2) ** 2 / 2, o = 1 - t;
    const mx = (fl.x + b.x) / 2, my = Math.min(fl.y, ty) - Math.hypot(b.x - fl.x, ty - fl.y) * 0.25;
    return { x: o * o * fl.x + 2 * o * t * mx + t * t * b.x, y: o * o * fl.y + 2 * o * t * my + t * t * ty, k: 1 + Math.sin(t * Math.PI), flying: true };
  }

  private drawFlight(p: number, inc: Incoming, now: number): void {
    const q = this.panelOf(p), a = this.pose(p, inc, now), z = art.sideOf(inc.from);
    if (a.flying) this.bit({ x: a.x, y: a.y, vx: rand(-12, 12), vy: rand(-12, 12), g: 30, life: 0, max: rand(0.25, 0.6), size: pick([2, 3, 4]), u: q.u, color: pick([z.base, z.light, art.WHITE]) });
    this.flower(a.x, a.y, inc.from, art.FLOWER * (inc.r === 2 ? 1.6 : 1) * a.k, q.u, Math.floor(now / 70));
  }

  private drawEffects(now: number, dt: number): void {
    const { ctx } = this;
    this.blasts = this.blasts.filter((b) => {
      const t = (now - b.t) / BLAST_MS, g = b.u * 2, c = Math.ceil(b.r / g), grow = ease(Math.min(1, t * 2.4));
      if (t >= 1) return false;
      const x0 = this.snap(b.x), y0 = this.snap(b.y);
      for (let j = -c; j <= c; j++) for (let i = -c; i <= c; i++) {
        const d = Math.hypot(i, j) / (c * grow + 0.01), h = hash(i, j);
        if (d > 0.82 + h * 0.2) continue;
        const heat = 1.15 - t * 1.25 - d * 0.35 + (h - 0.5) * 0.45;
        if (heat < 0.05) continue;
        ctx.fillStyle = FIRE[heat > 0.82 ? 0 : heat > 0.6 ? 1 : heat > 0.4 ? 2 : heat > 0.2 ? 3 : 4]!;
        ctx.fillRect(x0 + i * g, y0 + j * g, g, g);
      }
      return true;
    });
    this.clashes = this.clashes.filter((c) => {
      const t = (now - c.t) / CLASH_MS, w = art.FLOWER;
      if (t >= 1) {
        this.ring(c.b, 4, c.u * 34, 360, art.YELLOW, c.u * 1.5);
        for (let k = 0; k < 40; k++) {
          const a = rand(0, 6.283), v = rand(60, 340);
          this.bit({ x: c.b.x, y: c.b.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, g: 600, life: 0, max: rand(0.35, 0.8), size: pick([2, 3, 4]), u: c.u, color: pick([art.YELLOW, art.YELLOW, art.WHITE, art.SIDES[c.from]!.light, art.sideOf(c.foe).light]) });
        }
        this.say({ x: c.b.x, y: c.b.y - c.u * 10 }, '化解！', c.u * 12, art.YELLOW, 850);
        audio.intercept();
        return false;
      }
      this.flower(c.b.x, c.b.y, c.foe, w, c.u, 0);
      this.flower(c.a.x + (c.b.x - c.a.x) * t * t, c.a.y + (c.b.y - c.a.y) * t * t, c.from, w, c.u, Math.floor(now / 40));
      return true;
    });
    this.rings = this.rings.filter((r) => {
      const t = (now - r.t) / r.dur;
      if (t >= 1) return false;
      const R = r.r0 + (r.r1 - r.r0) * ease(Math.max(0, t)), g = r.u * (t < 0.5 ? 3 : 2), steps = Math.max(12, Math.round((R * 6.283) / g));
      ctx.fillStyle = r.color;
      for (let k = 0; k < steps; k++) {
        if (hash(k, r.t) < t * 0.8) continue;
        const a = (k / steps) * 6.283;
        ctx.fillRect(this.snap(r.x + (Math.round((Math.cos(a) * R) / g) - 0.5) * g), this.snap(r.y + (Math.round((Math.sin(a) * R) / g) - 0.5) * g), g, g);
      }
      return true;
    });
    this.bits = this.bits.filter((b) => {
      b.life += dt;
      if (b.life >= b.max) return false;
      b.vy += b.g * dt; b.x += b.vx * dt; b.y += b.vy * dt;
      const w = Math.max(1, Math.ceil(b.size * Math.min(1, 1.6 * (1 - b.life / b.max)))) * b.u;
      ctx.fillStyle = b.color;
      ctx.fillRect(this.snap(b.x - w / 2), this.snap(b.y - w / 2), w, w);
      return true;
    });
    this.labels = this.labels.filter((l) => {
      const t = (now - l.t) / l.dur;
      if (t >= 1) return false;
      // 先大后小地弹出，末尾闪烁着消失
      if (t > 0.75 && Math.floor(now / 50) % 2) return true;
      const size = this.setFont(l.size * (t < 0.07 ? 0.6 : t < 0.16 ? 1.35 : 1)), px = size / 12;
      ctx.save();
      ctx.translate(this.snap(l.x), this.snap(l.y + (l.rot ? 1 : -1) * ease(t) * size * 0.4));
      if (l.rot) ctx.rotate(Math.PI);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      const half = ctx.measureText(l.text).width / 2;
      for (const pass of [0, 1]) {
        let x = this.snap(-half);
        [...l.text].forEach((ch, k) => {
          const y = this.snap(size * 0.36) + Math.round(Math.sin(now / 85 - k * 0.9) * 1.2) * px;
          if (pass) { ctx.fillStyle = l.color; ctx.fillText(ch, x, y); }
          else { ctx.fillStyle = art.SHADOW; for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, 1], [1, 1], [0, 2]] as const) ctx.fillText(ch, x + dx * px, y + dy * px); }
          x += ctx.measureText(ch).width;
        });
      }
      ctx.restore();
      return true;
    });
  }
}
