import { Bot, type BotLevel } from '../core/bot.ts';
import type { Match } from '../core/match.ts';
import { createMatch } from '../core/modes.ts';
import { SIDES } from './sprites.ts';
import type { Action, GameEvent, ModeId, PlayerView, SizeId } from '../core/types.ts';

/** 画面层唯一依赖的对局接口；本地与联机各实现一份。 */
export interface Session {
  readonly mode: ModeId;
  readonly n: number;
  readonly limitMs: number;
  readonly names: string[];
  /** 由本机操作的座位 */
  readonly locals: number[];
  readonly time: number;
  readonly views: PlayerView[];
  act(p: number, action: Action): void;
  /** 推进到当前时刻，返回期间发生的事件 */
  poll(now: number): GameEvent[];
}

export const LEVEL_NAMES: Record<BotLevel, string> = { easy: '简单', normal: '普通', hard: '困难' };

export class LocalSession implements Session {
  readonly names: string[];
  readonly locals: number[] = [];
  readonly limitMs: number;
  readonly n: number;
  views: PlayerView[];
  paused = false;
  private match: Match;
  private bots: (Bot | null)[];
  private last = 0;

  /** seats 中 null 为真人，否则为机器人等级 */
  constructor(readonly mode: ModeId, size: SizeId, seats: (BotLevel | null)[], seed: number) {
    this.match = createMatch(mode, seats.length, size, seed);
    this.n = this.match.n;
    this.limitMs = this.match.preset.limitMs;
    this.names = seats.map((s, p) => (s ? '木人' : SIDES[p]!.name));
    this.bots = seats.map((s, p) => (s ? new Bot(s, this.match, seed + p + 1) : null));
    seats.forEach((s, p) => { if (!s) this.locals.push(p); });
    this.views = seats.map((_, p) => this.match.view(p));
  }

  get time(): number { return this.match.time; }

  act(p: number, action: Action): void { if (!this.paused) this.match.act(p, action); }

  poll(now: number): GameEvent[] {
    // 切到后台再回来时不补算，相当于自动暂停；慢机器的长帧照常计时，否则时钟会走慢
    const gap = this.last ? now - this.last : 0, dt = gap > 1000 ? 0 : gap;
    this.last = now;
    if (!this.paused) {
      this.match.step(dt);
      this.bots.forEach((b, p) => {
        const a = b && this.match.time > 0 ? b.update(this.match.time, this.match.view(p), p) : null;
        if (a) this.match.act(p, a);
      });
    }
    this.views = this.match.players.map((_, p) => this.match.view(p));
    return this.match.drain();
  }
}
