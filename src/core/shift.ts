import type { Board } from './board.ts';
import { neighbors, patch } from './grid.ts';
import { Match, type Player } from './match.ts';
import { RULES } from './types.ts';
import type { Incoming, ModeId, SizeId } from './types.ts';

/** 移花接雷：拆掉的雷飞到对手盘上，先把自己的雷清空者胜。 */
export class ShiftMatch extends Match {
  protected nextId = 1;
  /** 连续误拆次数 */
  readonly misfires: number[];
  /** 刚落雷的格子在此时刻之前不可操作 */
  private settle: Float64Array[];
  /** 拆雷时能否化解快落地的来雷 */
  protected catches = true;

  constructor(count: number, size: SizeId, seed: number, boards?: Board[], mode: ModeId = 'shift') {
    super(mode, count, size, seed, boards);
    this.misfires = this.players.map(() => 0);
    this.settle = this.players.map((s) => new Float64Array(s.board.n ** 2).fill(-Infinity));
  }

  protected left(p: number): number { const s = this.players[p]!; return s.board.mines + s.incoming.length; }

  protected override tick(): void {
    const due = this.players.flatMap((s, p) => s.incoming.filter((x) => x.landAt <= this.time).map((inc) => ({ p, inc })));
    due.sort((a, b) => a.inc.landAt - b.inc.landAt);
    for (const { p, inc } of due) this.land(p, inc);
  }

  protected override aim(p: number, to: number | null): void {
    if (to === null || (to !== p && this.players[to]?.alive)) this.players[p]!.target = to;
  }

  protected play(p: number, i: number, a: 'dig' | 'defuse'): void {
    const b = this.players[p]!.board;
    if (this.time < this.settle[p]![i]!) return;
    if (b.open[i]) { if (b.count(i) === 0) this.open(p, neighbors(b.n)[i]!); }
    else if (a === 'dig') { if (b.mine[i]) this.boom(p, i); else this.open(p, [i]); }
    else if (b.mine[i]) this.defuse(p, i);
    else this.misfire(p, i);
  }

  protected exploded(p: number, i: number): void { this.vacate(p, i); }

  protected override eliminate(p: number): void {
    super.eliminate(p);
    for (const inc of this.players[p]!.incoming.splice(0)) this.emit({ t: 'fizzle', p, inc });
    for (const o of this.players) if (o.target === p) o.target = null;
  }

  /** 雷离开 i 格：该格翻开，周围降到 0 的数字触发连锁。 */
  private vacate(p: number, i: number): void {
    const b = this.players[p]!.board, nb = neighbors(b.n);
    b.remove(i);
    this.open(p, [i, ...nb[i]!.filter((j) => b.open[j] && b.count(j) === 0).flatMap((j) => nb[j]!)]);
  }

  private misfire(p: number, i: number): void {
    const s = this.players[p]!;
    this.stun(s, Math.min(RULES.misfireMaxMs, RULES.misfireStunMs + this.misfires[p]! * RULES.misfireStepMs));
    this.misfires[p]!++;
    this.emit({ t: 'misfire', p, i });
    this.open(p, [i]);
  }

  private defuse(p: number, i: number): void {
    const s = this.players[p]!;
    this.misfires[p] = 0;
    s.combo = this.time < s.comboUntil ? s.combo + 1 : 1;
    s.comboUntil = this.time + RULES.comboMs;
    this.emit({ t: 'defuse', p, i, combo: s.combo });
    const inc = this.catches && s.incoming.filter((x) => x.landAt - this.time <= RULES.catchMs).sort((a, b) => a.landAt - b.landAt)[0];
    if (inc) {
      s.incoming.splice(s.incoming.indexOf(inc), 1);
      this.emit({ t: 'intercept', p, i, inc });
    } else this.launch(p, i, s.combo % RULES.heavyEvery === 0 ? 2 : 1);
    this.vacate(p, i);
  }

  /** 拆下的雷飞去进攻；r 为落区半径 */
  protected launch(p: number, i: number, r: number): void {
    const foes = this.players.map((_, k) => k).filter((k) => k !== p && this.players[k]!.alive);
    if (!foes.length) return;
    const aim = this.players[p]!.target;
    const to = aim !== null && foes.includes(aim) ? aim : this.rng.pick(foes);
    const foe = this.players[to]!, n = foe.board.n;
    const flight = this.rushing ? RULES.flightMs / 2 : RULES.flightMs;
    const last = foe.incoming.reduce((m, x) => Math.max(m, x.landAt), 0);
    const landAt = Math.max(this.time + flight, last + RULES.landGapMs);
    const inc: Incoming = { id: this.nextId++, from: p, c: this.pickSite(foe, n, r), r, landAt, flight: landAt - this.time };
    foe.incoming.push(inc);
    this.emit({ t: 'launch', p, i, to, inc });
  }

  /** 雷区再也放不下雷了 */
  protected full(p: number): boolean { const b = this.players[p]!.board; return b.mines + 1 > b.open.length * RULES.maxDensity; }
  /** 放不下时这颗雷怎么办：移花接雷里直接消散 */
  protected overflow(p: number, inc: Incoming): void { this.emit({ t: 'fizzle', p, inc }); }
  /** 雷藏在落区里的哪一格 */
  protected spot(_inc: Incoming, free: number[]): number { return this.rng.pick(free); }

  /** 随机落点：完整落在盘内，尽量盖住已翻开的格子，并避开其他落区。 */
  private pickSite(foe: Player, n: number, r: number): number {
    let best = -1, bestScore = -Infinity;
    for (let k = 0; k < 6; k++) {
      const x = r + this.rng.int(n - 2 * r), y = r + this.rng.int(n - 2 * r), c = y * n + x;
      const opened = patch(n, c, r).reduce((a, j) => a + foe.board.open[j]!, 0);
      const clash = foe.incoming.some((q) => Math.max(Math.abs((q.c % n) - x), Math.abs(Math.floor(q.c / n) - y)) <= q.r + r);
      const score = (opened >= 3 ? 1 : 0) - (clash ? 2 : 0);
      if (score > bestScore) { best = c; bestScore = score; }
    }
    return best;
  }

  protected land(p: number, inc: Incoming): void {
    const s = this.players[p]!, b = s.board;
    const at = s.incoming.findIndex((x) => x.id === inc.id);
    if (at < 0) return;
    s.incoming.splice(at, 1);
    const area = patch(b.n, inc.c, inc.r), free = area.filter((j) => !b.mine[j]);
    if (!free.length || this.full(p)) {
      this.overflow(p, inc);
      this.checkEnd();
      return;
    }
    b.add(this.spot(inc, free));
    for (const j of area) { b.open[j] = 0; this.settle[p]![j] = this.time + RULES.settleMs; }
    this.emit({ t: 'land', p, inc, cells: area });
  }
}
