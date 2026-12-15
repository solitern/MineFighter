import type { Board } from './board.ts';
import { patch, transform } from './grid.ts';
import { ShiftMatch } from './shift.ts';
import { RULES, SURVIVE } from './types.ts';
import type { Incoming, PlayerView, SizeId } from './types.ts';

/**
 * 生存：雷从天上一波波落下，越落越快。拆掉的雷直接消失；雷区满了，再落下的雷当场炸开扣命。
 * 每一波给每人落的雷时间相同、落点相同（按各人雷区的对称变换换算），最后活着的人赢。
 */
export class SurviveMatch extends ShiftMatch {
  readonly cap: number;
  private nextWave: number = SURVIVE.firstMs;
  /** 还没落地的各波在原图上的落区中心 */
  private sky: { c: number; landAt: number }[] = [];
  /** 来雷 id → 雷藏在哪一格的先后顺序（已换算到该玩家的雷区） */
  private spots = new Map<number, number[]>();
  private diedAt: number[];
  /** 正在结算同一时刻落地的雷：全部落完再判胜负，否则先结算的座位吃亏 */
  private landing = false;

  constructor(count: number, size: SizeId, seed: number, boards?: Board[]) {
    super(count, size, seed, boards, 'survive');
    this.cap = Math.round(this.preset.mines * SURVIVE.capRatio);
    this.diedAt = this.players.map(() => 0);
    // 雷潮几乎随时都有快落地的雷，能化解的话每拆一颗都顺带抵消一颗，雷就永远涨不上去
    this.catches = false;
  }

  /** 此刻的雷潮间隔 */
  static interval(t: number): number { return Math.max(SURVIVE.minMs, SURVIVE.startMs * 0.5 ** (t / SURVIVE.halfMs)); }

  override view(p: number): PlayerView { return { ...super.view(p), cap: this.cap }; }

  protected override tick(): void {
    while (this.time >= this.nextWave) {
      this.wave(this.nextWave);
      this.nextWave += SurviveMatch.interval(this.nextWave);
    }
    this.landing = true;
    super.tick();
    this.landing = false;
    this.checkEnd();
  }

  /** 拆下的雷直接消失，不去进攻 */
  protected override launch(): void {}

  private wave(at: number): void {
    const n = this.n, flight = this.rushing ? RULES.flightMs / 2 : RULES.flightMs, landAt = at + flight;
    this.sky = this.sky.filter((x) => x.landAt > this.time);
    // 原图上挑落区：完整在盘内，尽量不与还没落地的落区重叠
    let c = -1;
    for (let k = 0; k < 8; k++) {
      const x = 1 + this.rng.int(n - 2), y = 1 + this.rng.int(n - 2);
      c = y * n + x;
      if (!this.sky.some((q) => Math.max(Math.abs((q.c % n) - x), Math.abs(Math.floor(q.c / n) - y)) <= 2)) break;
    }
    this.sky.push({ c, landAt });
    const order = this.rng.sample(patch(n, c, 1), 9);
    this.players.forEach((s, p) => {
      if (!s.alive) return;
      const k = this.syms[p]!;
      const inc: Incoming = { id: this.nextId++, from: -1, c: transform(n, c, k), r: 1, landAt, flight: landAt - this.time };
      this.spots.set(inc.id, order.map((i) => transform(n, i, k)));
      s.incoming.push(inc);
      this.emit({ t: 'drop', p, inc });
    });
  }

  protected override spot(inc: Incoming, free: number[]): number {
    const order = this.spots.get(inc.id);
    this.spots.delete(inc.id);
    return order?.find((i) => free.includes(i)) ?? free[0]!;
  }

  protected override full(p: number): boolean { return this.players[p]!.board.mines >= this.cap || super.full(p); }

  /** 雷区满了：这颗雷当场炸开，扣一条命，不停手，也不掩埋格子 */
  protected override overflow(p: number, inc: Incoming): void {
    const s = this.players[p]!;
    this.spots.delete(inc.id);
    s.hp--;
    this.emit({ t: 'crush', p, inc });
    if (s.hp <= 0) this.eliminate(p);
  }

  protected override eliminate(p: number): void {
    this.diedAt[p] = this.time;
    super.eliminate(p);
  }

  /** 雷永远落不完，没有"清场"，只看谁活到最后 */
  protected override checkEnd(): void {
    if (!this.landing && !this.over && this.players.filter((s) => s.alive).length <= 1) this.finish('survive');
  }

  /** 存活 > 出局得晚 > 命多 > 雷少 */
  protected override score(p: number): number[] {
    const s = this.players[p]!;
    return [s.alive ? 1 : 0, s.alive ? 0 : this.diedAt[p]!, s.hp, -s.board.mines];
  }
}
