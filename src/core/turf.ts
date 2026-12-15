import { Board, solvableStatic } from './board.ts';
import { neighbors, patch } from './grid.ts';
import { Match } from './match.ts';
import { Rng } from './rng.ts';
import { BLOWN, HIDDEN } from './solver.ts';
import { presetOf, RULES } from './types.ts';
import type { PlayerView, SizeId } from './types.ts';

/** 各座位的起点：两人在对角；三人是下边正中与上方两角。 */
export function turfStarts(n: number, count: number): number[] {
  const at = (x: number, y: number) => y * n + x;
  return count === 2 ? [at(1, n - 2), at(n - 2, 1)] : [at((n - 1) / 2, n - 2), at(1, 1), at(n - 2, 1)];
}

/** 生成共用的大图：各起点开局面积相近、互不相连，并且单独从任一起点出发都不用猜。 */
export function dealTurf(n: number, mines: number, count: number, rng: Rng): number[] {
  const starts = turfStarts(n, count), clear = new Set(starts.flatMap((s) => patch(n, s, 1)));
  const pool = Array.from({ length: n * n }, (_, i) => i).filter((i) => !clear.has(i));
  for (let tries = 0; ; tries++) {
    const layout = rng.sample(pool, mines);
    if (tries >= 40000) return layout;
    const board = Board.from(n, layout), sizes = starts.map((s) => board.reveal([s]).length);
    // 两个起点连成一片时，后一个翻不出新格子，也会在这里被淘汰
    if (Math.max(...sizes) - Math.min(...sizes) <= 2 && starts.every((s) => solvableStatic(n, layout, s))) return layout;
  }
}

/**
 * p 此刻能动哪些格子：与自己地盘相邻的空格；四面被围时为全部空格。
 * 规则、机器人和画面共用这一份判断。
 */
export function reachable(n: number, cells: ArrayLike<number>, owner: ArrayLike<number>, p: number): boolean[] {
  const nb = neighbors(n), hidden = Array.from(cells, (c) => c === HIDDEN);
  const near = hidden.map((h, i) => h && nb[i]!.some((j) => owner[j] === p));
  return near.includes(true) ? near : hidden;
}

/** 抢地盘：共用一张大图，用对动作的格子归自己，地盘最大者胜。 */
export class TurfMatch extends Match {
  private readonly board: Board;
  /** 每格的主人，-1 为没有 */
  private readonly owner: Int8Array;
  /** 已插旗或现形的雷 */
  private readonly known: Uint8Array;
  private readonly misfires: number[];

  constructor(count: number, size: SizeId, seed: number, board?: Board) {
    const { n, mines } = presetOf('turf', size);
    const shared = board ?? Board.from(n, dealTurf(n, mines, count, new Rng(seed)));
    super('turf', count, size, seed, Array<Board>(count).fill(shared));
    this.board = shared;
    this.owner = new Int8Array(shared.n ** 2).fill(-1);
    this.known = new Uint8Array(shared.n ** 2);
    this.misfires = this.players.map(() => 0);
    turfStarts(shared.n, count).forEach((s, p) => { for (const { i } of shared.reveal([s])) this.owner[i] = p; });
  }

  private cells(): number[] { return this.board.view().map((c, i) => (this.known[i] ? BLOWN : c)); }
  private area(p: number): number { return this.owner.reduce((a, o) => a + (o === p ? 1 : 0), 0); }

  override view(p: number): PlayerView {
    return { ...super.view(p), cells: this.cells(), owner: [...this.owner], mines: this.board.mines - this.known.reduce((a, b) => a + b, 0) };
  }

  protected play(p: number, i: number, a: 'dig' | 'defuse'): void {
    const b = this.board;
    if (b.open[i]) { this.chord(p, i); return; }
    if (this.known[i]) return;
    if (!reachable(b.n, this.cells(), this.owner, p)[i]) { this.emit({ t: 'far', p, i }); return; }
    if (a === 'dig') { if (b.mine[i]) this.boom(p, i); else this.open(p, [i]); }
    else if (b.mine[i]) {
      this.misfires[p] = 0;
      this.known[i] = 1;
      this.owner[i] = p;
      this.emit({ t: 'defuse', p, i, combo: 1 });
    } else {
      this.stun(this.players[p]!, Math.min(RULES.misfireMaxMs, RULES.misfireStunMs + this.misfires[p]!++ * RULES.misfireStepMs));
      this.emit({ t: 'misfire', p, i });
    }
  }

  protected exploded(_p: number, i: number): void { this.known[i] = 1; }

  protected override open(p: number, cells: number[]): void {
    const opened = this.board.reveal(cells);
    for (const { i } of opened) this.owner[i] = p;
    if (opened.length) this.emit({ t: 'open', p, cells: opened });
  }

  /** 自己的数字周围，雷都已插旗或现形：一次挖开其余格子 */
  private chord(p: number, i: number): void {
    const around = neighbors(this.n)[i]!;
    if (this.owner[i] === p && around.filter((j) => this.known[j]).length === this.board.count(i)) this.open(p, around);
  }

  /** 图上还没人动的格子 */
  protected left(_p: number): number { return this.cells().filter((c) => c === HIDDEN).length; }
  protected override score(p: number): number[] { const s = this.players[p]!; return [s.alive ? 1 : 0, this.area(p), s.hp]; }

  protected override checkEnd(): void {
    if (this.over) return;
    const areas = this.players.flatMap((s, p) => (s.alive ? [this.area(p)] : [])).sort((a, b) => b - a), left = this.left(0);
    if (areas.length <= 1) this.finish('survive');
    else if (!left) this.finish('clear');
    else if (areas[0]! - areas[1]! > left) this.finish('lead');
  }
}
