/** shift 移花接雷；race 竞速；turf 抢地盘；survive 生存 */
export const MODES = ['shift', 'race', 'turf', 'survive'] as const;
export type ModeId = (typeof MODES)[number];

export type SizeId = 'small' | 'medium' | 'large';

export interface Preset { n: number; mines: number; limitMs: number; }

export const PRESETS: Record<SizeId, Preset> = {
  small: { n: 9, mines: 14, limitMs: 180_000 },
  medium: { n: 11, mines: 23, limitMs: 300_000 },
  large: { n: 13, mines: 34, limitMs: 420_000 },
};

/** 抢地盘是几个人共用一张图，所以更大 */
const TURF_PRESETS: Record<SizeId, Preset> = {
  small: { n: 11, mines: 22, limitMs: 180_000 },
  medium: { n: 13, mines: 32, limitMs: 300_000 },
  large: { n: 15, mines: 45, limitMs: 420_000 },
};
/** 生存靠雷潮收尾，时限只是兜底 */
const SURVIVE_PRESETS: Record<SizeId, Preset> = {
  small: { ...PRESETS.small, limitMs: 480_000 },
  medium: { ...PRESETS.medium, limitMs: 600_000 },
  large: { ...PRESETS.large, limitMs: 720_000 },
};
export const presetOf = (mode: ModeId, size: SizeId): Preset => (mode === 'turf' ? TURF_PRESETS : mode === 'survive' ? SURVIVE_PRESETS : PRESETS)[size];

/** 生存的雷潮：第一波在开打后 firstMs 落下；间隔从 startMs 起每 halfMs 减半，最短 minMs。上限为开局雷数的 capRatio 倍。 */
export const SURVIVE = { firstMs: 8000, startMs: 7000, halfMs: 60_000, minMs: 700, capRatio: 1.3 } as const;

export const RULES = {
  hp: 3,
  countdownMs: 3000,
  boomStunMs: 3000,
  misfireStunMs: 2000,
  misfireStepMs: 1000,
  misfireMaxMs: 5000,
  flightMs: 4000,
  /** 落地前多久之内才可被化解 */
  catchMs: 1500,
  /** 同一盘面上两次落地的最小间隔 */
  landGapMs: 900,
  settleMs: 600,
  comboMs: 5000,
  heavyEvery: 4,
  rushMs: 60_000,
  maxDensity: 0.35,
} as const;

/** 正在飞来的雷。落区公开，雷在落区里的具体位置不公开。from 为 -1 时是生存模式里从天上落的雷。 */
export interface Incoming { id: number; from: number; c: number; r: number; landAt: number; flight: number; }

/** 一名玩家的公开信息；联机时下发的就是它，绝不包含雷的位置。 */
export interface PlayerView {
  /** 数字，或 HIDDEN / FLAG / BLOWN */
  cells: number[];
  /** 计数牌上的数：剩余雷数；竞速里还要减去旗数，可能为负 */
  mines: number;
  /** 抢地盘：每格的主人，-1 为没有 */
  owner?: number[];
  /** 生存：雷区能装的雷数上限 */
  cap?: number;
  hp: number;
  alive: boolean;
  combo: number;
  comboUntil: number;
  stunUntil: number;
  stunMs: number;
  /** 锁定的攻击目标；null 为随机 */
  target: number | null;
  incoming: Incoming[];
}

/** lead：优势已定，别人追不上了 */
export type OverReason = 'clear' | 'survive' | 'time' | 'lead';

export type GameEvent =
  | { t: 'go' }
  | { t: 'open'; p: number; cells: { i: number; d: number }[] }
  | { t: 'defuse'; p: number; i: number; combo: number }
  | { t: 'launch'; p: number; i: number; to: number; inc: Incoming }
  | { t: 'intercept'; p: number; i: number; inc: Incoming }
  | { t: 'land'; p: number; inc: Incoming; cells: number[] }
  | { t: 'fizzle'; p: number; inc: Incoming }
  /** 生存：天上落下一颗雷，正飞向 p */
  | { t: 'drop'; p: number; inc: Incoming }
  /** 生存：雷区已满，落下的雷当场炸开 */
  | { t: 'crush'; p: number; inc: Incoming }
  | { t: 'boom'; p: number; i: number }
  | { t: 'misfire'; p: number; i: number }
  /** 竞速：插旗或拔旗 */
  | { t: 'flag'; p: number; i: number; on: boolean }
  /** 抢地盘：想动的格子不与自己的地盘相邻 */
  | { t: 'far'; p: number; i: number }
  | { t: 'ko'; p: number }
  | { t: 'rush' }
  /** rank[p] 为名次，从 1 开始，可并列 */
  | { t: 'over'; rank: number[]; reason: OverReason };

/** defuse 是第二个动作键：移花接雷里是拆，竞速里是旗 */
export type Action = { a: 'dig' | 'defuse'; i: number } | { a: 'target'; to: number | null };
