import type { Session } from './session.ts';
import { turfStarts } from '../core/turf.ts';
import type { Stage } from './stage.ts';

const HOLD_MS = 260, REPEAT_DELAY = 170, REPEAT_MS = 48;

interface Keys { up: string; down: string; left: string; right: string; dig: string; defuse: string; target: string; }
const KEYS: Keys[] = [
  { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', dig: 'KeyF', defuse: 'KeyG', target: 'KeyR' },
  { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', dig: 'KeyK', defuse: 'KeyL', target: 'KeyO' },
];
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as const;

/** 键盘、鼠标、触屏统一翻译成座位动作。返回解绑函数。 */
export class Input {
  private off = new AbortController();
  private held = new Map<string, { p: number; d: readonly [number, number]; next: number }>();
  private touches = new Map<number, { p: number; i: number; timer: number }>();

  constructor(private stage: Stage, private session: Session) {
    const o = { signal: this.off.signal }, c = stage.canvas;
    addEventListener('keydown', (e) => this.key(e), o);
    addEventListener('keyup', (e) => this.held.delete(e.code), o);
    addEventListener('blur', () => this.held.clear(), o);
    c.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    c.addEventListener('pointerdown', (e) => this.down(e), o);
    c.addEventListener('pointermove', (e) => this.move(e), o);
    c.addEventListener('pointerup', (e) => this.up(e), o);
    c.addEventListener('pointercancel', (e) => this.cancel(e.pointerId), o);
    c.addEventListener('pointerleave', () => { stage.hover = null; }, o);
  }

  dispose(): void { this.off.abort(); for (const t of this.touches.keys()) this.cancel(t); }

  /** 单人时两套键位都归自己；同屏时第一、二位真人各用一套。 */
  private seatOf(scheme: number): number | undefined {
    const { locals } = this.session;
    return locals.length === 1 ? locals[0] : locals[scheme];
  }

  private key(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    for (let s = 0; s < KEYS.length; s++) {
      const name = (Object.keys(KEYS[s]!) as (keyof Keys)[]).find((k) => KEYS[s]![k] === e.code);
      const p = this.seatOf(s);
      if (!name || p === undefined) continue;
      e.preventDefault();
      if (e.repeat) return;
      const ctl = this.stage.controls[p]!, { n } = this.session;
      if (!ctl.cursor) {
        const at = this.session.mode === 'turf' ? turfStarts(n, this.session.views.length)[p]! : (n * n - 1) / 2;
        ctl.cursor = { x: at % n, y: Math.floor(at / n) };
      }
      if (name in DIRS) {
        const d = DIRS[name as keyof typeof DIRS];
        this.held.set(e.code, { p, d, next: performance.now() + REPEAT_DELAY });
        this.nudge(p, d);
      } else if (name === 'target') this.cycleTarget(p);
      else this.session.act(p, { a: name as 'dig' | 'defuse', i: ctl.cursor.y * n + ctl.cursor.x });
      return;
    }
  }

  private nudge(p: number, [dx, dy]: readonly [number, number]): void {
    const c = this.stage.controls[p]!.cursor!, m = this.session.n - 1;
    c.x = Math.max(0, Math.min(m, c.x + dx)); c.y = Math.max(0, Math.min(m, c.y + dy));
  }

  /** 每帧调用，处理方向键连发。 */
  update(now: number): void {
    for (const h of this.held.values()) while (now >= h.next) { this.nudge(h.p, h.d); h.next = Math.max(h.next + REPEAT_MS, now - REPEAT_MS); }
  }

  private cycleTarget(p: number): void {
    if (this.session.mode !== 'shift') return;
    const v = this.session.views, opts: (number | null)[] = [null, ...v.map((_, k) => k).filter((k) => k !== p && v[k]!.alive)];
    this.session.act(p, { a: 'target', to: opts[(opts.indexOf(v[p]!.target) + 1) % opts.length]! });
  }

  private at(e: PointerEvent) {
    const r = this.stage.canvas.getBoundingClientRect();
    const h = this.stage.hit(e.clientX - r.left, e.clientY - r.top);
    // 多人共看一块大图时，鼠标归最后一位，前两位用键盘
    return h && this.stage.communal ? { ...h, p: this.session.locals.at(-1)! } : h;
  }

  private down(e: PointerEvent): void {
    const h = this.at(e);
    if (!h || !this.session.locals.includes(h.p)) return;
    e.preventDefault();
    if (h.button === 'target') return this.cycleTarget(h.p);
    if (h.button) { this.stage.controls[h.p]!.mode = h.button; return; }
    if (h.i === undefined) return;
    const { p, i } = h;
    if (e.pointerType === 'mouse') {
      if (e.button === 0) this.session.act(p, { a: 'dig', i });
      else if (e.button === 2) this.session.act(p, { a: 'defuse', i });
      return;
    }
    // 触屏：松手执行当前模式，长按执行"拆"
    const timer = window.setTimeout(() => {
      this.cancel(e.pointerId);
      navigator.vibrate?.(18);
      this.session.act(p, { a: 'defuse', i });
    }, HOLD_MS);
    this.touches.set(e.pointerId, { p, i, timer });
    this.stage.holds.set(e.pointerId, { p, i, t: performance.now() });
  }

  private move(e: PointerEvent): void {
    const h = this.at(e), t = this.touches.get(e.pointerId);
    if (e.pointerType === 'mouse') this.stage.hover = h?.i !== undefined && this.session.locals.includes(h.p) ? { p: h.p, i: h.i } : null;
    // 手指滑出原格视为放弃
    if (t && (h?.p !== t.p || h.i !== t.i)) this.cancel(e.pointerId);
  }

  private up(e: PointerEvent): void {
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    this.cancel(e.pointerId);
    this.session.act(t.p, { a: this.stage.controls[t.p]!.mode, i: t.i });
  }

  private cancel(id: number): void {
    const t = this.touches.get(id);
    if (t) clearTimeout(t.timer);
    this.touches.delete(id);
    this.stage.holds.delete(id);
  }
}
