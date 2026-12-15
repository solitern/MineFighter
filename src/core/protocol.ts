import type { BotLevel } from './bot.ts';
import type { Action, GameEvent, ModeId, PlayerView, SizeId } from './types.ts';

/** 联机协议：JSON over WebSocket。 */
export type ClientMsg =
  | { t: 'create'; name: string; mode: ModeId; size: SizeId }
  | { t: 'join'; code: string; name: string }
  | { t: 'rejoin'; code: string; token: string }
  | { t: 'mode'; mode: ModeId }
  | { t: 'size'; size: SizeId }
  /** 房主加机器人；null 为移除最后一个 */
  | { t: 'bot'; level: BotLevel | null }
  | { t: 'start' }
  | { t: 'act'; action: Action }
  | { t: 'leave' }
  /** 心跳，服务端据此发现悄悄断掉的连接 */
  | { t: 'ping' };

export interface RoomInfo {
  code: string;
  mode: ModeId;
  size: SizeId;
  playing: boolean;
  seats: { name: string; bot: BotLevel | null; online: boolean; host: boolean }[];
}

export type ServerMsg =
  | { t: 'joined'; code: string; token: string }
  | { t: 'room'; room: RoomInfo; you: number }
  | { t: 'start'; you: number; mode: ModeId; n: number; limitMs: number; names: string[]; time: number; views: PlayerView[] }
  /** views 只含有变化的座位 */
  | { t: 'tick'; time: number; events: GameEvent[]; views: Record<number, PlayerView> }
  | { t: 'error'; code: 'gone' | 'full' | 'playing' | 'bad'; msg: string };

export const MAX_SEATS = 3;
