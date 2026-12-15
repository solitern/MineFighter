import { neighbors, patch } from './grid.ts';
import { deduce, deduceStatic, HIDDEN } from './solver.ts';
import { Rng } from './rng.ts';
import type { ModeId } from './types.ts';

/** 一块雷区。不变式：open 的格子显示的数字恒等于 count(i)。 */
export class Board {
  readonly mine: Uint8Array;
  readonly open: Uint8Array;
  mines = 0;

  constructor(readonly n: number) {
    this.mine = new Uint8Array(n * n);
    this.open = new Uint8Array(n * n);
  }

  static from(n: number, mines: Iterable<number>): Board {
    const b = new Board(n);
    for (const i of mines) b.add(i);
    return b;
  }

  add(i: number): void { if (!this.mine[i]) { this.mine[i] = 1; this.mines++; } }
  remove(i: number): void { if (this.mine[i]) { this.mine[i] = 0; this.mines--; } }

  count(i: number): number {
    let c = 0;
    for (const j of neighbors(this.n)[i]!) c += this.mine[j]!;
    return c;
  }

  /** 从若干格子翻开；数字为 0 的继续向外展开。返回新翻开的格子及其离起点的步数。 */
  reveal(from: number[]): { i: number; d: number }[] {
    const out: { i: number; d: number }[] = [], queue: { i: number; d: number }[] = [];
    const push = (i: number, d: number) => {
      if (this.open[i] || this.mine[i]) return;
      this.open[i] = 1;
      const e = { i, d };
      out.push(e); queue.push(e);
    };
    for (const i of from) push(i, 0);
    while (queue.length) {
      const { i, d } = queue.shift()!;
      if (this.count(i) === 0) for (const j of neighbors(this.n)[i]!) push(j, d + 1);
    }
    return out;
  }

  /** 玩家看得见的内容：未翻开为 HIDDEN，其余为数字。 */
  view(): number[] {
    return Array.from(this.open, (o, i) => (o ? this.count(i) : HIDDEN));
  }

  openCount(): number { return this.open.reduce((a, b) => a + b, 0); }
}

/** 每人一块雷区的模式 */
export type SoloMode = Exclude<ModeId, 'turf'>;
const SOLVABLE: Record<SoloMode, (n: number, layout: number[]) => boolean> = { shift: solvableShift, race: solvableStatic, survive: solvableShift };

/** 生成在该模式下无需猜测即可解完的布雷方案；中央 3×3 必定无雷。 */
export function generate(mode: SoloMode, n: number, mines: number, rng: Rng): number[] {
  const center = (n * n - 1) / 2;
  const clear = new Set(patch(n, center, 1));
  const pool = Array.from({ length: n * n }, (_, i) => i).filter((i) => !clear.has(i));
  for (let tries = 0; ; tries++) {
    const layout = rng.sample(pool, mines);
    if (tries >= 3000 || SOLVABLE[mode](n, layout)) return layout;
  }
}

/** 移花接雷与生存：拆掉的雷会消失、数字随之下降。从中央开始，能否纯靠推理清完。 */
export function solvableShift(n: number, layout: number[]): boolean {
  const b = Board.from(n, layout);
  b.reveal([(n * n - 1) / 2]);
  while (b.mines) {
    const { safe, mine } = deduce(b.view(), n, b.mines);
    if (!safe.size && !mine.size) return false;
    b.reveal([...safe]);
    for (const i of mine) b.remove(i);
    b.reveal([...mine]);
    const zeros: number[] = [];
    for (let i = 0; i < n * n; i++) if (b.open[i] && b.count(i) === 0) zeros.push(...neighbors(n)[i]!);
    b.reveal(zeros);
  }
  return true;
}

/** 竞速与抢地盘：雷不会离开，少了"拆开后露出的数字"这条线索，因此比上面更严格。 */
export function solvableStatic(n: number, layout: number[], start = (n * n - 1) / 2): boolean {
  const b = Board.from(n, layout), goal = n * n - b.mines;
  b.reveal([start]);
  while (b.openCount() < goal) {
    const { safe } = deduceStatic(b.view(), n, b.mines);
    if (!safe.size) return false;
    b.reveal([...safe]);
  }
  return true;
}
