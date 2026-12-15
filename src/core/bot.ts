import { neighbors } from './grid.ts';
import { deduce, deduceStatic, BLOWN, FLAG, HIDDEN } from './solver.ts';
import { Rng } from './rng.ts';
import { reachable } from './turf.ts';
import type { Action, ModeId, PlayerView } from './types.ts';

export type BotLevel = 'easy' | 'normal' | 'hard';

/** think：每步思考时间（毫秒）；slip：把已推出的结论看错的概率。 */
const LEVELS: Record<BotLevel, { think: number; slip: number }> = {
  easy: { think: 2600, slip: 0.03 },
  normal: { think: 1500, slip: 0.015 },
  hard: { think: 850, slip: 0.004 },
};

/** 机器人只看公开视图，和真人信息对等。 */
export class Bot {
  private nextAt = 0;
  private last: number;
  private rng: Rng;
  private n: number;
  private mode: ModeId;
  /** 抢地盘：连续几步没找到有把握的格子 */
  private waits = 0;

  constructor(readonly level: BotLevel, { mode, n }: { mode: ModeId; n: number }, seed: number) {
    this.mode = mode;
    this.n = n;
    this.rng = new Rng(seed);
    this.last = (n * n - 1) / 2;
    this.nextAt = this.delay() + 600;
  }

  private delay(): number { return LEVELS[this.level].think * (0.6 + this.rng.next() * 0.8); }

  /** 到了出手时间就返回一个动作，否则返回 null。 */
  update(time: number, v: PlayerView, p: number): Action | null {
    if (time < this.nextAt || !v.alive) return null;
    if (time < v.stunUntil) { this.nextAt = v.stunUntil + this.delay() * 0.5; return null; }
    this.nextAt = time + this.delay();
    const move = this.mode === 'race' ? this.race(v) : this.mode === 'turf' ? this.turf(v, p) : this.shift(v, this.mode === 'survive');
    if (move && move.a !== 'target') this.last = move.i;
    return move;
  }

  private near(cells: Iterable<number>): number {
    const n = this.n, lx = this.last % n, ly = Math.floor(this.last / n);
    let best = -1, bd = Infinity;
    for (const i of cells) {
      const d = Math.hypot((i % n) - lx, Math.floor(i / n) - ly) + this.rng.next();
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** 竞速：只挖不插旗，看错时会挖到雷。 */
  private race(v: PlayerView): Action | null {
    const flags = v.cells.filter((c) => c === FLAG).length;
    const { safe, mine } = deduceStatic(v.cells, this.n, v.mines + flags);
    const slip = mine.size > 0 && this.rng.next() < LEVELS[this.level].slip;
    const open = v.cells.flatMap((c, i) => (c === HIDDEN && !mine.has(i) ? [i] : []));
    const i = this.near(slip ? mine : safe.size ? safe : open);
    return i < 0 ? null : { a: 'dig', i };
  }

  /** 抢地盘：先动手边有把握的格子；没有就等别人翻出新线索，等不到再估。 */
  private turf(v: PlayerView, p: number): Action | null {
    const can = reachable(this.n, v.cells, v.owner!, p), { safe, mine } = deduceStatic(v.cells, this.n, v.mines);
    const sure = [...safe, ...mine].filter((i) => can[i]);
    if (sure.length) { this.waits = 0; return this.commit(this.near(sure), mine); }
    if (this.waits++ < 2) return null;
    this.waits = 0;
    return this.guess(v, can.flatMap((c, i) => (c ? [i] : [])));
  }

  /** urgent：生存里雷在涨，先拆认出来的雷，再去翻新线索 */
  private shift(v: PlayerView, urgent = false): Action | null {
    const { safe, mine } = deduce(v.cells, this.n, v.mines);
    return safe.size || mine.size ? this.commit(this.near(urgent && mine.size ? mine : [...safe, ...mine]), mine) : this.guess(v, v.cells.flatMap((c, i) => (c === HIDDEN ? [i] : [])));
  }

  /** 按推出的结论出手，偶尔看错 */
  private commit(i: number, mine: Set<number>): Action {
    return { a: mine.has(i) !== this.rng.next() < LEVELS[this.level].slip ? 'defuse' : 'dig', i };
  }

  /** 推不出来：估算每格有雷的概率，挑把握最大的 */
  private guess(v: PlayerView, from: number[]): Action | null {
    if (!from.length) return null;
    const nb = neighbors(this.n), base = v.mines / v.cells.filter((c) => c === HIDDEN).length;
    const around = (j: number, kind: number) => nb[j]!.filter((k) => v.cells[k] === kind).length;
    let best = from[0]!, bp = base, conf = -1;
    for (const i of from) {
      const ps = nb[i]!.filter((j) => v.cells[j]! >= 0).map((j) => (v.cells[j]! - around(j, BLOWN)) / around(j, HIDDEN));
      const p = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : base;
      const c = Math.abs(p - 0.5) + this.rng.next() * 0.02;
      if (c > conf) { conf = c; best = i; bp = p; }
    }
    // 拆错只费时间，挖错会掉血，所以有三成把握是雷就选择拆
    return { a: bp > 0.3 ? 'defuse' : 'dig', i: best };
  }
}
