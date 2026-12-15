/** 一名玩家的画面区域。内部用正立的局部坐标绘制，对坐时整体旋转 180°。 */
export interface Panel {
  p: number;
  x: number; y: number; w: number; h: number;
  rot: boolean;
  cell: number;
  /** 一个逻辑像素的边长（CSS 像素），换算到屏幕恰为整数个物理像素 */
  u: number;
  /** 顶栏图形用的逻辑像素边长 */
  hu: number;
  /** 盘面左上角（局部坐标） */
  bx: number; by: number;
  hero: boolean;
  buttons: { id: 'dig' | 'defuse' | 'target'; x: number; y: number; w: number; h: number }[];
}

export interface Layout { panels: Panel[]; timer: { x: number; y: number }; faceoff: boolean; }

const STRIP = 48, CELL = 12;

/** aimed：该模式可以选择攻击谁，三人局需要目标按钮。shared：所有人共用一张图 */
export function computeLayout(W: number, H: number, n: number, count: number, { aimed, shared }: { aimed: boolean; shared: boolean }, locals: number[], touch: boolean, dpr: number): Layout {
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  const solo = locals.length === 1, wide = W > H;
  const panel = (p: number, px: number, py: number, pw: number, ph: number, rot = false): Panel => {
    const x = snap(px), y = snap(py), w = snap(pw), h = snap(ph);
    const mine = locals.includes(p), small = solo && !mine;
    const head = shared ? 42 : small ? Math.min(34, h * 0.16) : Math.min(58, Math.max(40, h * 0.1));
    const needTarget = mine && aimed && count > 2, foot = mine && (touch || needTarget) ? 56 : 6;
    const pad = small ? 7 : shared ? 4 : Math.min(14, w * 0.022);
    const room = Math.min((w - pad * 2) / n, (h - head - foot - pad * 2) / n, 96);
    const u = Math.max(1, Math.floor((room * dpr) / CELL)) / dpr, cell = u * CELL;
    // 顶栏高 17、离盘面 3 个逻辑像素；吃掉取整剩下的空间，但不超过宽度允许的大小
    const spare = h - cell * n - foot - pad * 2 - u * 6;
    const hu = Math.max(1, Math.floor(Math.min((spare * dpr) / 20, (cell * n * dpr) / (shared ? 84 * count : 92), ((small ? 34 : 60) * dpr) / 17))) / dpr;
    const bx = snap((w - cell * n) / 2);
    const by = snap(pad + hu * 20 + u * 3 + Math.max(0, (spare - hu * 20) / 2));
    const buttons: Panel['buttons'] = [];
    if (foot > 10) {
      const top = by + cell * n + u * 6 + 6, bw = cell * n;
      if (touch) {
        const tw = needTarget ? bw * 0.31 : bw * 0.48;
        buttons.push({ id: 'dig', x: bx, y: top, w: tw, h: 44 }, { id: 'defuse', x: bx + tw + bw * 0.02, y: top, w: tw, h: 44 });
        if (needTarget) buttons.push({ id: 'target', x: bx + bw * 0.67, y: top, w: bw * 0.33, h: 44 });
      } else buttons.push({ id: 'target', x: bx + bw / 2 - 80, y: top, w: 160, h: 38 });
    }
    return { p, x, y, w, h, rot, cell, u, hu, bx, by, hero: mine, buttons };
  };
  const all = Array.from({ length: count }, (_, p) => p);

  // 共用一张图：只画一块。同一块触屏上有多人时分不清是谁点的，仍各给一份
  if (shared && (solo || !touch)) return { panels: [panel(locals[0]!, 0, STRIP, W, H - STRIP)], timer: { x: W / 2, y: STRIP / 2 }, faceoff: false };
  if (solo) {
    const me = locals[0]!, foes = all.filter((p) => p !== me);
    if (wide) {
      const side = Math.min(W * 0.34, (H - STRIP) * 0.62), main = Math.min(W - side, (H - STRIP) * 1.12);
      const left = (W - main - side) / 2, fh = Math.min((H - STRIP) / foes.length, side * 1.25);
      const top = STRIP + (H - STRIP - fh * foes.length) / 2;
      return {
        panels: [panel(me, left, STRIP, main, H - STRIP), ...foes.map((p, k) => panel(p, left + main, top + k * fh, side, fh))],
        timer: { x: W / 2, y: STRIP / 2 }, faceoff: false,
      };
    }
    const fh = Math.min(H * 0.3, W * 0.62), fw = Math.min(W / foes.length, fh * 1.1), left = (W - fw * foes.length) / 2;
    return {
      panels: [panel(me, 0, STRIP + fh, W, H - STRIP - fh), ...foes.map((p, k) => panel(p, left + k * fw, STRIP, fw, fh))],
      timer: { x: W / 2, y: STRIP / 2 }, faceoff: false,
    };
  }
  if (wide) {
    const w = Math.min(W / count, (H - STRIP) * 1.05), left = (W - w * count) / 2;
    return { panels: all.map((p) => panel(p, left + p * w, STRIP, w, H - STRIP)), timer: { x: W / 2, y: STRIP / 2 }, faceoff: false };
  }
  // 竖屏同屏：一人坐对面，画面倒转；中缝放计时
  const h = (H - STRIP) / count;
  const panels = all.map((p) => {
    const slot = count - 1 - p;
    return panel(p, 0, slot * h + (slot === 0 ? 0 : STRIP), W, h, slot === 0);
  });
  return { panels, timer: { x: W / 2, y: h + STRIP / 2 }, faceoff: true };
}

/** 局部坐标 → 屏幕坐标 */
export function toScreen(q: Panel, x: number, y: number): { x: number; y: number } {
  return q.rot ? { x: q.x + q.w - x, y: q.y + q.h - y } : { x: q.x + x, y: q.y + y };
}

/** 屏幕坐标 → 局部坐标（旋转 180° 的逆变换就是它自己） */
export function toLocal(q: Panel, x: number, y: number): { x: number; y: number } {
  return q.rot ? { x: q.x + q.w - x, y: q.y + q.h - y } : { x: x - q.x, y: y - q.y };
}

export function cellCenter(q: Panel, n: number, i: number): { x: number; y: number } {
  return toScreen(q, q.bx + ((i % n) + 0.5) * q.cell, q.by + (Math.floor(i / n) + 0.5) * q.cell);
}
