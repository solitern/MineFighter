import type { OverReason } from '../core/types.ts';
import { mood } from './backdrop.ts';
import { Input } from './input.ts';
import type { Session } from './session.ts';
import { Stage } from './stage.ts';

export interface Result { rank: number[]; reason: OverReason; }

/** 一局对局的主循环：推进会话 → 事件转特效 → 绘制。 */
export class Game {
  readonly stage: Stage;
  private input: Input;
  private raf = 0;
  private timer = 0;
  private onResize = () => this.stage.resize();

  constructor(canvas: HTMLCanvasElement, readonly session: Session, onOver: (r: Result) => void) {
    const touch = matchMedia('(pointer: coarse)').matches;
    this.stage = new Stage(canvas, session, touch);
    this.input = new Input(this.stage, session);
    addEventListener('resize', this.onResize);
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const events = session.poll(now);
      this.input.update(now);
      this.stage.handle(events, now);
      this.stage.draw(now);
      for (const e of events) if (e.t === 'over') this.timer = window.setTimeout(() => onOver(e), 2400);
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose(): void {
    mood.heat = 0;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    this.input.dispose();
    removeEventListener('resize', this.onResize);
  }
}
