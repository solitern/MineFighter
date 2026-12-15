/** 正方形盘面的几何工具。格子用一维下标 i = y * n + x 表示。 */
const cache = new Map<number, number[][]>();

/** 每个格子的 8 邻居下标表。 */
export function neighbors(n: number): number[][] {
  let t = cache.get(n);
  if (!t) {
    t = Array.from({ length: n * n }, (_, i) => patch(n, i, 1).filter((j) => j !== i));
    cache.set(n, t);
  }
  return t;
}

/** 以 c 为中心、半径 r 的方块（越界部分裁掉）。 */
export function patch(n: number, c: number, r: number): number[] {
  const cx = c % n, cy = Math.floor(c / n), out: number[] = [];
  for (let y = Math.max(0, cy - r); y <= Math.min(n - 1, cy + r); y++)
    for (let x = Math.max(0, cx - r); x <= Math.min(n - 1, cx + r); x++) out.push(y * n + x);
  return out;
}

/** 正方形的 8 种对称变换，k 取 0..7。 */
export function transform(n: number, i: number, k: number): number {
  let x = i % n, y = Math.floor(i / n);
  if (k & 1) x = n - 1 - x;
  if (k & 2) y = n - 1 - y;
  if (k & 4) [x, y] = [y, x];
  return y * n + x;
}
