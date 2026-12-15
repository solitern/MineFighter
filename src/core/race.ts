import type { Board } from './board.ts';
import { neighbors } from './grid.ts';
import { Match } from './match.ts';
import { BLOWN, FLAG } from './solver.ts';
import type { PlayerView, SizeId } from './types.ts';

/** 竞速：经典扫雷，雷不会移动，先挖开所有安全格者胜。 */
export class RaceMatch extends Match {
  /** 未翻开格子上的标记：0、FLAG 或 BLOWN */
  private marks: Int8Array[];

  constructor(count: number, size: SizeId, seed: number, boards?: Board[]) {
    super('race', count, size, seed, boards);
    this.marks = this.players.map((s) => new Int8Array(s.board.n ** 2));
  }

  protected left(p: number): number { const b = this.players[p]!.board; return b.n ** 2 - b.mines - b.openCount(); }

  override view(p: number): PlayerView {
    const v = super.view(p), m = this.marks[p]!;
    return { ...v, cells: v.cells.map((c, i) => m[i] || c), mines: v.mines - m.filter((x) => x).length };
  }

  protected play(p: number, i: number, a: 'dig' | 'defuse'): void {
    const b = this.players[p]!.board, m = this.marks[p]!;
    if (b.open[i]) this.chord(p, i);
    else if (m[i] === BLOWN) return;
    else if (a === 'defuse') {
      m[i] = m[i] ? 0 : FLAG;
      this.emit({ t: 'flag', p, i, on: m[i] === FLAG });
    } else if (m[i] === FLAG) return;
    else if (b.mine[i]) this.boom(p, i);
    else this.open(p, [i]);
  }

  protected exploded(p: number, i: number): void { this.marks[p]![i] = BLOWN; }

  /** 连锁展开会盖过插错的旗 */
  protected override open(p: number, cells: number[]): void {
    super.open(p, cells);
    const { open } = this.players[p]!.board;
    this.marks[p]!.forEach((x, i, m) => { if (x && open[i]) m[i] = 0; });
  }

  /** 旗数够了，一次挖开数字周围其余的格子。旗插错会踩雷，但只踩一颗。 */
  private chord(p: number, i: number): void {
    const b = this.players[p]!.board, m = this.marks[p]!, around = neighbors(b.n)[i]!;
    if (around.filter((j) => m[j]).length !== b.count(i)) return;
    const rest = around.filter((j) => !b.open[j] && !m[j]), hit = rest.find((j) => b.mine[j]);
    this.open(p, rest);
    if (hit !== undefined) this.boom(p, hit);
  }
}
