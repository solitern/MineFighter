/** 像素图形。每个精灵按"逻辑像素"存一份小图，绘制时整数倍放大，不平滑。 */
export interface Side { name: string; base: string; light: string; dark: string; deep: string; }

export const SIDES: Side[] = [
  { name: '蓝方', base: '#3a8dff', light: '#86bcff', dark: '#2262c4', deep: '#2b5796' },
  { name: '红方', base: '#fb5b52', light: '#ff9d92', dark: '#bd3440', deep: '#93414a' },
  { name: '紫方', base: '#a06bf5', light: '#ccaaff', dark: '#6f42bd', deep: '#684a98' },
];
/** 生存模式里从天上落下的雷用的颜色 */
export const SKY: Side = { name: '天', base: '#cfd8d3', light: '#eef3ef', dark: '#7f9089', deep: '#5d6f6a' };
/** 座位号对应的颜色；-1 为天上 */
export const sideOf = (p: number): Side => (p < 0 ? SKY : SIDES[p]!);
/** 抢地盘里还没有主人的方块：够得着的与够不着的。可与座位号一样传给 tile */
export const NEAR = 3, FAR = 4;
const TILES: Side[] = [...SIDES,
  { name: '', base: '#7f9c94', light: '#b4cac3', dark: '#587069', deep: '' },
  { name: '', base: '#526861', light: '#657d76', dark: '#3d4f4a', deep: '' },
];
export const YELLOW = '#ffd23e';
export const WHITE = '#f6f4ea';
export const PANEL = '#26312f';
export const SHADOW = '#141b1a';
/** 一格的边长，单位是逻辑像素 */
export const CELL = 12;
export const FONT = '"MS Pixel", "MS Pixel Full", monospace';

const BARE = ['#303d3a', '#34423f'];
/** 有主之地的底色，要压得住上面的数字 */
const LAND = [['#1f3d69', '#234474'], ['#652c35', '#6f313a'], ['#463070', '#4e367c']];
const DIGIT_COLORS = ['#71857f', '#5fb0ff', '#62d98b', '#ff7468', '#c79bff', '#ffa94d', '#48dcd0', '#f6f4ea', '#ff93c9'];
const DIGITS = [
  ['......', '..XX..', '.X..X.', '.X..X.', '.X..X.', '..XX..', '......'],
  ['..XX..', '.XXX..', 'XXXX..', '..XX..', '..XX..', '..XX..', 'XXXXXX'],
  ['XXXXX.', '....XX', '....XX', '.XXXX.', 'XX....', 'XX....', 'XXXXXX'],
  ['XXXXX.', '....XX', '....XX', '..XXX.', '....XX', '....XX', 'XXXXX.'],
  ['XX..XX', 'XX..XX', 'XX..XX', 'XXXXXX', '....XX', '....XX', '....XX'],
  ['XXXXXX', 'XX....', 'XXXXX.', '....XX', '....XX', '....XX', 'XXXXX.'],
  ['.XXXX.', 'XX....', 'XX....', 'XXXXX.', 'XX..XX', 'XX..XX', '.XXXX.'],
  ['XXXXXX', '....XX', '...XX.', '...XX.', '..XX..', '..XX..', '..XX..'],
  ['.XXXX.', 'XX..XX', 'XX..XX', '.XXXX.', 'XX..XX', 'XX..XX', '.XXXX.'],
];
const MINE = ['.....X.....', '.X.XXXXX.X.', '..XXXXXXX..', '.XXooXXXXX.', '.XXooXXXXX.', 'XXXXXXXXXXX', '.XXXXXXXXX.', '.XXXXXXXXX.', '..XXXXXXX..', '.X.XXXXX.X.', '.....X.....'];
const FLAG = ['XX...', 'XXXX.', 'XXXXX', 'XXXX.', 'XX...', 'X....', 'X....'];
const HEART = ['.XX.XX.', 'XoXXXXX', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];

export type Sprite = HTMLCanvasElement;
const cache = new Map<string, Sprite>();

function sprite(key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): Sprite {
  let s = cache.get(key);
  if (!s) {
    s = document.createElement('canvas');
    s.width = w; s.height = h;
    draw(s.getContext('2d')!);
    cache.set(key, s);
  }
  return s;
}

function plot(c: CanvasRenderingContext2D, rows: string[], x: number, y: number, pal: Record<string, string>): void {
  rows.forEach((r, j) => [...r].forEach((ch, i) => { if (pal[ch]) { c.fillStyle = pal[ch]; c.fillRect(x + i, y + j, 1, 1); } }));
}

/** 未翻开的方块。mended 表示落过雷：更暗，带碎点。 */
export function tile(p: number, mended = false, hot = false): Sprite {
  return sprite(`tile${p}${mended}${hot}`, CELL, CELL, (c) => {
    const z = TILES[p]!, [base, light, dark] = mended ? [z.deep, z.dark, '#2a2f3c'] : hot ? [z.light, WHITE, z.base] : [z.base, z.light, z.dark];
    c.fillStyle = base; c.fillRect(1, 0, 9, 11); c.fillRect(0, 1, 11, 9);
    c.fillStyle = light; c.fillRect(1, 0, 9, 1);
    c.fillStyle = dark; c.fillRect(0, 9, 11, 1); c.fillRect(1, 10, 9, 1);
    if (mended) { c.fillStyle = z.light; for (const [x, y] of [[2, 3], [7, 2], [5, 5], [8, 6], [3, 7]] as const) c.fillRect(x, y, 1, 1); }
  });
}

/** 已翻开的格子；owner 为抢地盘里的主人 */
export function bare(odd: boolean, owner = -1): Sprite {
  return sprite(`bare${odd}${owner}`, 1, 1, (c) => { c.fillStyle = (LAND[owner] ?? BARE)[odd ? 1 : 0]!; c.fillRect(0, 0, 1, 1); });
}

export function digit(v: number): Sprite {
  return sprite(`digit${v}`, CELL, CELL, (c) => {
    if (v) plot(c, DIGITS[v]!, 3, 3, { X: '#1b2422' });
    plot(c, DIGITS[v]!, 3, 2, { X: DIGIT_COLORS[v]! });
  });
}

export function mine(): Sprite {
  return sprite('mine', 11, 11, (c) => plot(c, MINE, 0, 0, { X: '#171d1c', o: WHITE }));
}

/** 旗：与数字同样的画法，白色加一个像素的硬阴影 */
export function flag(): Sprite {
  return sprite('flag', CELL, CELL, (c) => { plot(c, FLAG, 3, 3, { X: SHADOW }); plot(c, FLAG, 3, 2, { X: WHITE }); });
}

/** onColor：画在彩色牌子上时用白心 */
export function heart(on: boolean, onColor = false): Sprite {
  return sprite(`heart${on}${onColor}`, 7, 7, (c) => plot(c, HEART, 0, 0, onColor ? (on ? { X: WHITE, o: WHITE } : { X: 'rgba(20, 27, 26, .45)', o: 'rgba(20, 27, 26, .45)' }) : on ? { X: '#fb5b52', o: '#ffd0c8' } : { X: '#3b4946', o: '#3b4946' }));
}

/** 雷花的常规边长（逻辑像素） */
export const FLOWER = 17;
const FRAMES = 6;

/**
 * 雷花：五片圆瓣，花心是雷。大小和旋转都按目标像素数重新描点，
 * 而不是缩放位图，所以无论多大，每个像素都与盘面同样大。
 */
export function flower(p: number, frame = 0, size = FLOWER): Sprite {
  const N = Math.max(3, Math.round((size - 1) / 2) * 2 + 1), f = ((frame % FRAMES) + FRAMES) % FRAMES;
  return sprite(`flower${p}-${f}-${N}`, N, N, (c) => {
    const z = sideOf(p), o = (N - 1) / 2, k = N / FLOWER, turn = (f / FRAMES) * ((Math.PI * 2) / 5) - Math.PI / 2;
    const petals = Array.from({ length: 5 }, (_, i) => [Math.cos(turn + i * 1.2566) * 5 * k, Math.sin(turn + i * 1.2566) * 5 * k] as const);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = i - o, y = j - o, r = Math.hypot(x, y) / k;
      const e = Math.max(3.4 - Math.min(...petals.map(([a, b]) => Math.hypot(x - a, y - b))) / k, 4.6 - r);
      if (e < 0) continue;
      c.fillStyle = r < 2.6 ? '#171d1c' : r < 3.7 ? z.base : e < 1 / k ? z.dark : e < 1.9 ? z.light : WHITE;
      c.fillRect(i, j, 1, 1);
    }
    if (N >= 9) { c.fillStyle = WHITE; c.fillRect(Math.round(o - k), Math.round(o - k), 1, 1); }
  });
}
