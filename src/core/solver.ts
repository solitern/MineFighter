import { neighbors } from './grid.ts';

/** 盘面视图里未翻开的格子。 */
export const HIDDEN = -1;
/** 竞速：插了旗的格子 */
export const FLAG = -2;
/** 竞速：已经踩爆、留在原地的雷 */
export const BLOWN = -3;

export interface Deduction { safe: Set<number>; mine: Set<number>; }
interface Constraint { cells: number[]; count: number; }

/** 单个连通块回溯枚举的步数上限，防止极端局面卡住。 */
const ENUM_BUDGET = 20000;

/**
 * 仅凭看得见的数字做推理。生成雷区时用它验证"无需猜测"，机器人也用它下棋。
 * 先用直接推理与集合相减，推不动时再对边界连通块做完整枚举。
 */
export function deduce(view: ArrayLike<number>, n: number, minesLeft: number): Deduction {
  const nb = neighbors(n);
  const safe = new Set<number>(), mine = new Set<number>();
  const hidden: number[] = [];
  let base: Constraint[] = [];
  for (let i = 0; i < n * n; i++) {
    if (view[i] === HIDDEN) { hidden.push(i); continue; }
    if (view[i]! < 0) continue;
    const cells = nb[i]!.filter((j) => view[j] === HIDDEN);
    if (cells.length) base.push({ cells, count: view[i]! });
  }
  // 总雷数也是信息，但只有残局才用得上
  if (hidden.length && (hidden.length <= 12 || minesLeft === 0)) base.push({ cells: hidden, count: minesLeft });

  const reduce = (c: Constraint): Constraint => {
    let count = c.count;
    const cells = c.cells.filter((i) => {
      if (mine.has(i)) { count--; return false; }
      return !safe.has(i);
    });
    return { cells, count };
  };

  let progress = true;
  while (progress) {
    progress = false;
    const seen = new Set<string>();
    base = base.map(reduce).filter((c) => {
      if (!c.cells.length) return false;
      const k = c.cells.join();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    for (const c of base) {
      if (c.count === 0) { c.cells.forEach((i) => safe.add(i)); progress = true; }
      else if (c.count === c.cells.length) { c.cells.forEach((i) => mine.add(i)); progress = true; }
    }
    if (progress) continue;
    for (const a of base) for (const b of base) {
      if (a === b || a.cells.length >= b.cells.length) continue;
      const set = new Set(b.cells);
      if (!a.cells.every((i) => set.has(i))) continue;
      const rest = b.cells.filter((i) => !a.cells.includes(i)), d = b.count - a.count;
      if (d === 0) rest.forEach((i) => safe.add(i));
      else if (d === rest.length) rest.forEach((i) => mine.add(i));
      else continue;
      progress = true;
    }
  }
  if (!safe.size && !mine.size) enumerate(base, safe, mine);
  return { safe, mine };
}

/**
 * 雷留在盘上的玩法（竞速）：把认出的雷从数字里扣掉再推，直到找出能挖的格子，或再也推不动。
 * 不采信旗子；minesLeft 不含已踩爆的雷。
 */
export function deduceStatic(view: ArrayLike<number>, n: number, minesLeft: number): Deduction {
  const nb = neighbors(n), cells = Array.from(view, (v) => (v === FLAG ? HIDDEN : v)), mine = new Set<number>();
  const discount = (i: number) => { cells[i] = BLOWN; for (const j of nb[i]!) if (cells[j]! >= 0) cells[j]!--; };
  for (let i = 0; i < n * n; i++) if (view[i] === BLOWN) discount(i);
  for (;;) {
    const d = deduce(cells, n, minesLeft - mine.size);
    if (d.safe.size || !d.mine.size) return { safe: d.safe, mine: new Set([...mine, ...d.mine]) };
    for (const i of d.mine) { discount(i); mine.add(i); }
  }
}

/** 把约束按共享格子分成连通块，逐块枚举，找出所有解里取值都相同的格子。 */
function enumerate(base: Constraint[], safe: Set<number>, mine: Set<number>): void {
  const left = new Set(base);
  while (left.size) {
    const group: Constraint[] = [], cells = new Set<number>();
    const stack = [left.values().next().value!];
    left.delete(stack[0]!);
    while (stack.length) {
      const c = stack.pop()!;
      group.push(c);
      c.cells.forEach((i) => cells.add(i));
      for (const o of left) if (o.cells.some((i) => cells.has(i))) { left.delete(o); stack.push(o); }
    }
    const order = [...cells], at = new Map(order.map((c, k) => [c, k]));
    const cons = group.map((c) => ({ need: c.count, open: c.cells.length }));
    const touch: number[][] = order.map(() => []);
    group.forEach((c, gi) => c.cells.forEach((i) => touch[at.get(i)!]!.push(gi)));
    const cur = new Uint8Array(order.length), hits = new Uint32Array(order.length);
    let total = 0, budget = ENUM_BUDGET;
    const go = (k: number): void => {
      if (--budget < 0) return;
      if (k === order.length) { total++; for (let j = 0; j < k; j++) hits[j]! += cur[j]!; return; }
      for (let v = 0; v <= 1; v++) {
        let ok = true;
        for (const g of touch[k]!) {
          const c = cons[g]!;
          c.need -= v; c.open--;
          if (c.need < 0 || c.need > c.open) ok = false;
        }
        cur[k] = v;
        if (ok) go(k + 1);
        for (const g of touch[k]!) { cons[g]!.need += v; cons[g]!.open++; }
      }
    };
    go(0);
    if (budget < 0 || !total) continue;
    order.forEach((i, k) => {
      if (hits[k] === 0) safe.add(i);
      else if (hits[k] === total) mine.add(i);
    });
  }
}
