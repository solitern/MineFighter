import { Board, generate } from './board.ts';
import { transform } from './grid.ts';
import { Rng } from './rng.ts';
import { presetOf, RULES } from './types.ts';
import type { Action, GameEvent, Incoming, ModeId, OverReason, PlayerView, Preset, SizeId } from './types.ts';

export interface Player {
  board: Board;
  hp: number;
  alive: boolean;
  combo: number;
  comboUntil: number;
  stunUntil: number;
  stunMs: number;
  target: number | null;
  incoming: Incoming[];
}

/**
 * 一局对战的公共规则：同图开局、倒数、命与停手、出局、时限、排名。
 * 各模式继承它，只写自己不同的部分。时间以毫秒计，开局倒数阶段为负，0 时开打。
 */
export abstract class Match {
  readonly preset: Preset;
  readonly players: Player[];
  time = -RULES.countdownMs;
  over: { rank: number[]; reason: OverReason } | null = null;
  /** 各人雷区相对原图做的对称变换，见 transform */
  readonly syms: number[] = [];
  protected rng: Rng;
  private events: GameEvent[] = [];

  constructor(readonly mode: ModeId, count: number, size: SizeId, seed: number, boards?: Board[]) {
    this.preset = presetOf(mode, size);
    this.rng = new Rng(seed);
    const { n, mines } = this.preset;
    const layout = boards || mode === 'turf' ? [] : generate(mode, n, mines, this.rng);
    const syms = [0, 1, 2, 3, 4, 5, 6, 7];
    this.players = Array.from({ length: count }, (_, p) => {
      const k = syms.splice(this.rng.int(syms.length), 1)[0]!;
      this.syms.push(k);
      const board = boards?.[p] ?? Board.from(n, layout.map((i) => transform(n, i, k)));
      if (!boards) board.reveal([(n * n - 1) / 2]);
      return { board, hp: RULES.hp, alive: true, combo: 0, comboUntil: 0, stunUntil: 0, stunMs: 0, target: null, incoming: [] };
    });
  }

  // ── 各模式实现 ──

  /** 对一格执行动作；已确认玩家此刻可以操作 */
  protected abstract play(p: number, i: number, a: 'dig' | 'defuse'): void;
  /** 离完成还差多少，0 即获胜 */
  protected abstract left(p: number): number;
  /** i 格的雷刚炸过，决定它的去留 */
  protected abstract exploded(p: number, i: number): void;
  protected aim(_p: number, _to: number | null): void {}
  protected tick(): void {}

  // ── 公共部分 ──

  get n(): number { return this.players[0]!.board.n; }
  get rushing(): boolean { return this.time >= this.preset.limitMs - RULES.rushMs; }

  /** 取走自上次以来发生的事件。 */
  drain(): GameEvent[] { const e = this.events; this.events = []; return e; }
  protected emit(e: GameEvent): void { this.events.push(e); }

  view(p: number): PlayerView {
    const s = this.players[p]!;
    return {
      cells: s.board.view(), mines: s.board.mines, hp: s.hp, alive: s.alive,
      combo: s.comboUntil > this.time ? s.combo : 0, comboUntil: s.comboUntil,
      stunUntil: s.stunUntil, stunMs: s.stunMs, target: s.target, incoming: s.incoming.map((x) => ({ ...x })),
    };
  }

  step(ms: number): void {
    if (this.over) return;
    const before = this.time, wasRush = this.rushing;
    this.time += ms;
    if (before < 0 && this.time >= 0) this.emit({ t: 'go' });
    if (!wasRush && this.rushing) this.emit({ t: 'rush' });
    this.tick();
    if (this.time >= this.preset.limitMs) this.finish('time');
  }

  act(p: number, action: Action): void {
    const s = this.players[p];
    if (!s || !s.alive || this.over) return;
    if (action.a === 'target') { this.aim(p, action.to); return; }
    const { i } = action;
    if (!Number.isInteger(i) || i < 0 || i >= s.board.open.length) return;
    if (this.time < 0 || this.time < s.stunUntil) return;
    this.play(p, i, action.a);
    this.checkEnd();
  }

  protected open(p: number, cells: number[]): void {
    const opened = this.players[p]!.board.reveal(cells);
    if (opened.length) this.emit({ t: 'open', p, cells: opened });
  }

  protected stun(s: Player, ms: number): void {
    s.stunMs = ms;
    s.stunUntil = this.time + ms;
    s.combo = 0;
    s.comboUntil = 0;
  }

  protected boom(p: number, i: number): void {
    const s = this.players[p]!;
    s.hp--;
    this.stun(s, RULES.boomStunMs);
    this.emit({ t: 'boom', p, i });
    this.exploded(p, i);
    if (s.hp <= 0) this.eliminate(p);
  }

  protected eliminate(p: number): void {
    const s = this.players[p]!;
    s.alive = false;
    s.hp = 0;
    this.emit({ t: 'ko', p });
  }

  /** 玩家离场（联机掉线超时）。 */
  forfeit(p: number): void {
    if (!this.players[p]!.alive || this.over) return;
    this.eliminate(p);
    this.checkEnd();
  }

  protected checkEnd(): void {
    if (this.over) return;
    if (this.players.some((s, p) => s.alive && this.left(p) === 0)) this.finish('clear');
    else if (this.players.filter((s) => s.alive).length <= 1) this.finish('survive');
  }

  /** 排名键，逐项比较，大者在前：完成 > 存活 > 差得少 > 命多 > 翻开多。 */
  protected score(p: number): number[] {
    const s = this.players[p]!, left = this.left(p);
    return [s.alive && left === 0 ? 1 : 0, s.alive ? 1 : 0, -left, s.hp, s.board.openCount()];
  }

  protected finish(reason: OverReason): void {
    if (this.over) return;
    const key = this.players.map((_, p) => this.score(p));
    const cmp = (a: number[], b: number[]) => { for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return b[k]! - a[k]!; return 0; };
    const rank = key.map((a) => 1 + key.filter((b) => cmp(a, b) > 0).length);
    this.over = { rank, reason };
    this.emit({ t: 'over', rank, reason });
  }
}
