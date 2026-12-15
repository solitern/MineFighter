import { describe, expect, it } from 'vitest';
import { Board, generate, solvableStatic, solvableShift } from '../src/core/board.ts';
import { Bot } from '../src/core/bot.ts';
import { neighbors, patch, transform } from '../src/core/grid.ts';
import { createMatch } from '../src/core/modes.ts';
import { RaceMatch } from '../src/core/race.ts';
import { ShiftMatch } from '../src/core/shift.ts';
import { SurviveMatch } from '../src/core/survive.ts';
import { dealTurf, reachable, TurfMatch, turfStarts } from '../src/core/turf.ts';
import { Rng } from '../src/core/rng.ts';
import { BLOWN, deduce, deduceStatic, FLAG, HIDDEN } from '../src/core/solver.ts';
import { MODES, PRESETS, presetOf, RULES, SURVIVE } from '../src/core/types.ts';
import type { GameEvent, ModeId, SizeId } from '../src/core/types.ts';

const sizes = Object.keys(PRESETS) as SizeId[];

/** 暴力枚举所有布雷，得到真正必然安全/必然有雷的格子，作为求解器的对照。 */
function brute(view: number[], n: number, mines: number) {
  const hidden = view.flatMap((v, i) => (v === HIDDEN ? [i] : []));
  const hits = new Map(hidden.map((i) => [i, 0]));
  let total = 0;
  for (let mask = 0; mask < 1 << hidden.length; mask++) {
    const set = new Set(hidden.filter((_, k) => mask & (1 << k)));
    if (set.size !== mines) continue;
    if (!view.every((v, i) => v === HIDDEN || neighbors(n)[i]!.filter((j) => set.has(j)).length === v)) continue;
    total++;
    set.forEach((i) => hits.set(i, hits.get(i)! + 1));
  }
  return { safe: hidden.filter((i) => hits.get(i) === 0), mine: hidden.filter((i) => hits.get(i) === total) };
}

describe('求解器', () => {
  it('结论与暴力枚举一致：从不出错', () => {
    const rng = new Rng(5);
    let found = 0;
    for (let g = 0; g < 150; g++) {
      const n = 4, b = new Board(n);
      for (let i = 0; i < 16; i++) if (rng.next() < 0.22) b.add(i);
      for (let i = 0; i < 16; i++) if (!b.mine[i] && rng.next() < 0.4) b.open[i] = 1;
      const view = b.view(), d = deduce(view, n, b.mines), truth = brute(view, n, b.mines);
      for (const i of d.safe) expect(truth.safe).toContain(i);
      for (const i of d.mine) expect(truth.mine).toContain(i);
      // 未翻格多于 12 个时求解器有意不用总雷数，只要求结论正确，不要求完备
      if (view.filter((v) => v === HIDDEN).length <= 12 && truth.safe.length + truth.mine.length > 0) expect(d.safe.size + d.mine.size).toBeGreaterThan(0);
      found += d.safe.size + d.mine.size;
    }
    expect(found).toBeGreaterThan(100);
  });

  it('会拒绝需要猜的雷区，随机布雷并非全部可解', () => {
    const rng = new Rng(9), { n, mines } = PRESETS.large;
    let ok = 0;
    for (let g = 0; g < 200; g++) {
      const set = new Set<number>();
      while (set.size < mines) { const i = rng.int(n * n); if (!patch(n, (n * n - 1) / 2, 1).includes(i)) set.add(i); }
      if (solvableShift(n, [...set])) ok++;
    }
    expect(ok).toBeGreaterThan(5);
    expect(ok).toBeLessThan(195);
  });

  it.each((['shift', 'race', 'survive'] as const).flatMap((mode) => sizes.map((size) => [mode, size] as const)))('%s %s：生成的雷区雷数正确、中央无雷、无需猜测', (mode, size) => {
    const { n, mines } = PRESETS[size];
    for (let s = 0; s < 60; s++) {
      const layout = generate(mode, n, mines, new Rng(s));
      expect(new Set(layout).size).toBe(mines);
      expect(layout.some((i) => patch(n, (n * n - 1) / 2, 1).includes(i))).toBe(false);
      expect({ shift: solvableShift, race: solvableStatic, survive: solvableShift }[mode](n, layout)).toBe(true);
    }
  });
});

describe('盘面', () => {
  it('8 种变换都是一一映射，并保持相邻关系', () => {
    for (let k = 0; k < 8; k++) {
      expect(new Set(Array.from({ length: 49 }, (_, i) => transform(7, i, k))).size).toBe(49);
      const b = new Set(neighbors(7)[10]!.map((i) => transform(7, i, k)));
      expect(new Set(neighbors(7)[transform(7, 10, k)]!)).toEqual(b);
    }
  });
});

/** 两块 9×9：甲的雷在 mines[0]，乙的在 mines[1]，中央已翻开。 */
function duel(a: number[], b: number[]) {
  const boards = [a, b].map((m) => { const x = Board.from(9, m); x.reveal([40]); return x; });
  const m = new ShiftMatch(2, 'small', 1, boards);
  m.step(RULES.countdownMs);
  m.drain();
  return m;
}
const of = <T extends GameEvent['t']>(es: GameEvent[], t: T) => es.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);

describe('移花接雷', () => {
  it('倒数期间不能操作', () => {
    const m = new ShiftMatch(2, 'small', 3);
    const i = m.players[0]!.board.open.indexOf(0);
    m.act(0, { a: 'dig', i }); m.act(0, { a: 'defuse', i });
    expect(m.drain()).toEqual([]);
  });

  it('拆对：雷离开己方，数字下降，4 秒后落到对手盘上并掩埋 3×3', () => {
    const m = duel([0, 2], [0, 8]);
    m.act(0, { a: 'defuse', i: 0 });
    const [launch] = of(m.drain(), 'launch');
    expect(launch!.to).toBe(1);
    expect(m.view(0)).toMatchObject({ mines: 1, combo: 1 });
    expect(m.view(0).cells[0]).toBe(0);
    expect(m.view(1).incoming).toHaveLength(1);
    m.step(RULES.flightMs - 1);
    expect(m.view(1).mines).toBe(2);
    m.step(1);
    const [land] = of(m.drain(), 'land');
    expect(land!.cells).toHaveLength(9);
    expect(m.view(1).mines).toBe(3);
    expect(land!.cells.every((i) => m.view(1).cells[i] === HIDDEN)).toBe(true);
  });

  it('刚落地的格子短暂不可操作', () => {
    const m = duel([0, 2], [0, 8]);
    m.act(0, { a: 'defuse', i: 0 });
    m.step(RULES.flightMs);
    const cell = of(m.drain(), 'land')[0]!.cells[0]!;
    m.act(1, { a: 'defuse', i: cell });
    expect(m.drain()).toEqual([]);
    m.step(RULES.settleMs);
    m.act(1, { a: 'defuse', i: cell });
    expect(m.drain().length).toBeGreaterThan(0);
  });

  it('化解只在落地前的窗口内生效，两颗雷一起消失', () => {
    const early = duel([0, 2, 6], [0, 8, 72]);
    early.act(0, { a: 'defuse', i: 0 });
    early.act(1, { a: 'defuse', i: 0 });
    expect(of(early.drain(), 'launch')).toHaveLength(2);

    const m = duel([0, 2, 6], [0, 8, 72]);
    m.act(0, { a: 'defuse', i: 0 });
    m.step(RULES.flightMs - RULES.catchMs);
    m.act(1, { a: 'defuse', i: 0 });
    const es = m.drain();
    expect(of(es, 'intercept')).toHaveLength(1);
    expect(of(es, 'launch')).toHaveLength(1);
    expect([m.view(0).mines, m.view(1).mines, m.view(1).incoming.length]).toEqual([2, 2, 0]);
  });

  it('误拆僵直逐次加长，拆对后复位', () => {
    const m = duel([0, 2, 4, 6, 8, 72], [0]);
    const hidden = () => m.view(0).cells.findIndex((c, i) => c === HIDDEN && !m.players[0]!.board.mine[i]);
    const stuns: number[] = [];
    for (let k = 0; k < 2; k++) {
      const i = hidden();
      expect(i).toBeGreaterThanOrEqual(0);
      m.act(0, { a: 'defuse', i });
      stuns.push(m.view(0).stunMs);
      m.act(0, { a: 'defuse', i: 0 });
      expect(m.view(0).mines).toBe(6);
      m.step(m.view(0).stunMs);
    }
    expect(stuns).toEqual([2000, 3000]);
    m.act(0, { a: 'defuse', i: 0 });
    expect(m.view(0).mines).toBe(5);
    expect(m.misfires[0]).toBe(0);
  });

  it('踩爆三次出局，对手获胜', () => {
    const m = duel([0, 2, 4, 6], [0, 8]);
    for (const i of [0, 2, 4]) { m.act(0, { a: 'dig', i }); m.step(RULES.boomStunMs); }
    expect(m.over).toEqual({ rank: [2, 1], reason: 'survive' });
  });

  it('拆掉最后一颗且无来袭则立即清场获胜；有来袭则要先处理', () => {
    const m = duel([0], [0, 8]);
    m.act(0, { a: 'defuse', i: 0 });
    expect(m.over).toEqual({ rank: [1, 2], reason: 'clear' });

    const k = duel([0], [0, 8]);
    k.act(1, { a: 'defuse', i: 0 });
    k.act(0, { a: 'defuse', i: 0 });
    expect(k.over).toBeNull();
    k.step(RULES.flightMs);
    expect(k.view(0).mines).toBe(1);
  });

  it('连击到第 4 颗发出 5×5 重花', () => {
    const m = duel([0, 2, 4, 6, 8], [0, 8]);
    for (const i of [0, 2, 4, 6]) m.act(0, { a: 'defuse', i });
    expect(of(m.drain(), 'launch').map((e) => e.inc.r)).toEqual([1, 1, 1, 2]);
  });

  it('超时按剩余雷数判定', () => {
    const m = duel([0, 2], [0, 4, 8]);
    m.step(PRESETS.small.limitMs);
    expect(m.over).toEqual({ rank: [1, 2], reason: 'time' });
  });

  it('三人局可锁定目标，目标出局后恢复随机', () => {
    const m = new ShiftMatch(3, 'small', 4);
    m.step(RULES.countdownMs);
    m.act(0, { a: 'target', to: 2 });
    m.act(0, { a: 'target', to: 0 });
    expect(m.view(0).target).toBe(2);
    m.act(0, { a: 'defuse', i: m.players[0]!.board.mine.indexOf(1) });
    expect(of(m.drain(), 'launch')[0]!.to).toBe(2);
    m.forfeit(2);
    expect(m.view(0).target).toBeNull();
    expect(m.over).toBeNull();
  });

  it('公开视图不泄露雷的位置', () => {
    const m = new ShiftMatch(2, 'medium', 8);
    const { cells } = m.view(0);
    m.players[0]!.board.mine.forEach((v, i) => { if (v) expect(cells[i]).toBe(HIDDEN); });
    expect(JSON.stringify(m.view(0))).not.toMatch(/mine"|settle/);
  });

  it('随机对局：数字恒真、总雷数不增、必定结束、同种子可复现', () => {
    const play = (mode: ModeId, seed: number) => {
      const m = createMatch(mode, 2 + (seed % 2), sizes[seed % 3]!, seed), log: string[] = [];
      const bots = m.players.map((_, p) => new Bot(p ? 'normal' : 'easy', m, seed + p));
      const total = () => m.players.reduce((a, s) => a + s.board.mines + s.incoming.length, 0);
      let prev = total();
      while (!m.over) {
        m.step(100);
        bots.forEach((b, p) => { const a = b.update(m.time, m.view(p), p); if (a) m.act(p, a); });
        // 生存里雷从天上落，总数会涨
        if (mode !== 'survive') expect(total()).toBeLessThanOrEqual(prev);
        prev = total();
        for (const s of m.players) {
          expect(s.board.mine.reduce((a, b) => a + b, 0)).toBe(s.board.mines);
          s.board.open.forEach((o, i) => { if (o && s.board.mine[i]) throw new Error('翻开的格子里有雷'); });
        }
        log.push(...m.drain().map((e) => JSON.stringify(e)));
      }
      return log.join();
    };
    for (const mode of MODES) for (let s = 0; s < 12; s++) expect(play(mode, s)).toBe(play(mode, s));
  });
});

describe('竞速', () => {
  /** 5 颗雷都在第一行：0 2 4 6 8，其余格子开局时的连锁已全部翻开，只剩 1 3 5 7 */
  const race = (a = [0, 2, 4, 6, 8]) => {
    const boards = [a, a].map((m) => { const x = Board.from(9, m); x.reveal([40]); return x; });
    const m = new RaceMatch(2, 'small', 1, boards);
    m.step(RULES.countdownMs);
    m.drain();
    return m;
  };

  it('插旗拔旗不耗时，只改计数；插旗的格子挖不动', () => {
    const m = race();
    m.act(0, { a: 'defuse', i: 1 });
    expect(m.view(0)).toMatchObject({ mines: 4, hp: 3 });
    expect(m.view(0).cells[1]).toBe(FLAG);
    m.act(0, { a: 'dig', i: 1 });
    expect(m.view(0).cells[1]).toBe(FLAG);
    m.act(0, { a: 'defuse', i: 1 });
    expect(m.view(0).mines).toBe(5);
    m.act(0, { a: 'dig', i: 1 });
    expect(m.view(0).cells[1]).toBe(2);
    expect(m.view(1).cells[1]).toBe(HIDDEN);
    expect(of(m.drain(), 'flag').map((e) => e.on)).toEqual([true, false]);
  });

  it('踩雷扣命停手，雷现形且数字不变', () => {
    const m = race(), before = m.view(0).cells[9];
    m.act(0, { a: 'dig', i: 0 });
    expect(m.view(0)).toMatchObject({ hp: 2, mines: 4, stunMs: RULES.boomStunMs });
    expect([m.view(0).cells[0], m.view(0).cells[9]]).toEqual([BLOWN, before]);
    m.act(0, { a: 'dig', i: 1 });
    expect(m.view(0).cells[1]).toBe(HIDDEN);
    m.step(RULES.boomStunMs);
    m.act(0, { a: 'dig', i: 0 }); m.act(0, { a: 'defuse', i: 0 });
    expect(m.view(0)).toMatchObject({ hp: 2, mines: 4 });
  });

  it('旗数相符时点数字一次挖开；现形的雷也算一面旗', () => {
    const m = race();
    m.act(0, { a: 'dig', i: 10 });
    expect(m.view(0).cells[1]).toBe(HIDDEN); // 10 号周围有 0、2 两颗雷，还没插旗
    m.act(0, { a: 'dig', i: 0 });
    m.step(RULES.boomStunMs);
    m.act(0, { a: 'defuse', i: 2 });
    m.act(0, { a: 'dig', i: 10 });
    expect(m.view(0).cells[1]).toBe(2);
  });

  it('旗插错时一次挖开只扣一条命', () => {
    const m = race();
    m.act(0, { a: 'defuse', i: 1 });
    m.act(0, { a: 'dig', i: 9 }); // 9 号数字为 1，真雷在 0
    expect(m.view(0)).toMatchObject({ hp: 2 });
    expect(m.view(0).cells.slice(0, 2)).toEqual([BLOWN, FLAG]);
  });

  it('先挖开全部安全格者胜，没插旗也算；另一方按剩余格数排', () => {
    const m = race();
    for (const i of [1, 3, 5]) m.act(0, { a: 'dig', i });
    expect(m.over).toBeNull();
    m.act(0, { a: 'dig', i: 7 });
    expect(m.over).toEqual({ rank: [1, 2], reason: 'clear' });
  });

  it('超时比剩余格数；踩满三次出局', () => {
    const t = race();
    t.act(1, { a: 'dig', i: 1 });
    t.step(PRESETS.small.limitMs);
    expect(t.over).toEqual({ rank: [2, 1], reason: 'time' });
    const k = race();
    for (const i of [0, 2, 4]) { k.act(0, { a: 'dig', i }); k.step(RULES.boomStunMs); }
    expect(k.over).toEqual({ rank: [2, 1], reason: 'survive' });
  });

  it('生成的图不用猜：从不看错的推理者一次雷都不踩', () => {
    for (let s = 0; s < 40; s++) {
      const { n, mines } = PRESETS.large, b = Board.from(n, generate('race', n, mines, new Rng(s)));
      b.reveal([(n * n - 1) / 2]);
      while (b.openCount() < n * n - mines) {
        const { safe } = deduceStatic(b.view(), n, mines);
        expect(safe.size).toBeGreaterThan(0);
        for (const i of safe) expect(b.mine[i]).toBe(0);
        b.reveal([...safe]);
      }
    }
  });
});

describe('抢地盘', () => {
  /** 9×9，中间一整行是雷墙（36–44），甲在下、乙在上；extra 为额外的雷 */
  const wall = Array.from({ length: 9 }, (_, x) => 36 + x);
  const turf = (extra: number[] = []) => {
    const m = new TurfMatch(2, 'small', 1, Board.from(9, [...wall, ...extra]));
    m.step(RULES.countdownMs);
    m.drain();
    return m;
  };
  const area = (m: TurfMatch, p: number) => m.view(0).owner!.filter((o) => o === p).length;

  it('所有人看到同一张图，开局各占一角', () => {
    const m = turf();
    expect(m.view(0).cells).toEqual(m.view(1).cells);
    expect([area(m, 0), area(m, 1)]).toEqual([36, 36]);
    expect(m.view(0)).toMatchObject({ mines: 9 });
  });

  it('拆对有雷的格子归自己，数字不变，所有人可见；别人不能再动', () => {
    const m = turf(), before = m.view(0).cells[45];
    m.act(0, { a: 'defuse', i: 36 });
    expect([m.view(1).cells[36], m.view(1).owner![36], m.view(1).mines]).toEqual([BLOWN, 0, 8]);
    expect(m.view(0).cells[45]).toBe(before);
    m.act(1, { a: 'defuse', i: 36 });
    m.act(1, { a: 'dig', i: 36 });
    expect(m.view(1).owner![36]).toBe(0);
    expect(m.view(1).hp).toBe(3);
  });

  it('踩雷扣命停手，雷现形但谁也不归', () => {
    const m = turf();
    m.act(1, { a: 'dig', i: 40 });
    expect(m.view(1)).toMatchObject({ hp: 2, stunMs: RULES.boomStunMs });
    expect([m.view(0).cells[40], m.view(0).owner![40]]).toEqual([BLOWN, -1]);
  });

  it('够不着的格子动不了；误拆只停手，格子原样留着', () => {
    const m = turf([2, 4]); // 2、4 之间夹着没雷的 3，只有上方的乙够得着
    expect(m.view(0).cells[3]).toBe(HIDDEN);
    m.act(0, { a: 'dig', i: 3 });
    expect(m.drain()).toEqual([{ t: 'far', p: 0, i: 3 }]);
    m.act(1, { a: 'defuse', i: 3 });
    expect(m.view(1)).toMatchObject({ hp: 3, stunMs: RULES.misfireStunMs });
    expect([m.view(1).cells[3], m.view(1).owner![3]]).toEqual([HIDDEN, -1]);
    m.step(RULES.misfireStunMs);
    m.act(1, { a: 'defuse', i: 2 });
    m.act(1, { a: 'dig', i: 12 }); // 还差 4 没认出来
    expect(m.view(1).cells[3]).toBe(HIDDEN);
    m.act(1, { a: 'defuse', i: 4 });
    m.act(1, { a: 'dig', i: 12 }); // 点自己的数字，一次挖开
    expect([m.view(1).cells[3], m.view(1).owner![3]]).toEqual([2, 1]);
  });

  it('四面被围时可以动任何空格', () => {
    const cells = [0, 0, HIDDEN, 0, 0, HIDDEN, 1, 1, 1];
    expect(reachable(3, cells, [0, 1, -1, 1, 1, -1, 1, 1, 1], 0)).toEqual(cells.map((c) => c === HIDDEN));
    expect(reachable(3, cells, [1, 1, -1, 1, 1, -1, 1, 1, 0], 0).filter(Boolean)).toHaveLength(1);
  });

  it('领先到追不上时立即结束；扫完一样多则比命数', () => {
    const m = turf();
    for (const i of wall.slice(0, 5)) m.act(0, { a: 'defuse', i });
    expect(m.over).toEqual({ rank: [1, 2], reason: 'lead' });
    const k = turf();
    k.act(1, { a: 'dig', i: 44 });
    for (const i of [36, 37, 38, 39]) k.act(0, { a: 'defuse', i });
    k.step(RULES.boomStunMs);
    for (const i of [40, 41, 42, 43]) k.act(1, { a: 'defuse', i });
    expect(k.over).toEqual({ rank: [1, 2], reason: 'clear' });
  });

  it('出局者排在最后，地盘留在图上', () => {
    const m = turf();
    for (const i of [36, 37, 38]) { m.act(0, { a: 'dig', i }); m.step(RULES.boomStunMs); }
    expect(m.over).toEqual({ rank: [2, 1], reason: 'survive' });
    expect(area(m, 0)).toBe(36);
  });

  it.each(sizes.flatMap((size) => [2, 3].map((count) => [size, count] as const)))('%s %i 人：起点公平，单独从任一起点出发都不用猜', (size, count) => {
    const { n, mines } = presetOf('turf', size);
    for (let s = 0; s < 25; s++) {
      const layout = dealTurf(n, mines, count, new Rng(s)), starts = turfStarts(n, count);
      expect(new Set(layout).size).toBe(mines);
      for (const at of starts) expect(solvableStatic(n, layout, at)).toBe(true);
      const own = new TurfMatch(count, size, s).view(0).owner!, areas = starts.map((_, p) => own.filter((o) => o === p).length);
      expect(Math.max(...areas) - Math.min(...areas)).toBeLessThanOrEqual(2);
      expect(Math.min(...areas)).toBeGreaterThanOrEqual(9);
    }
  });
});

describe('生存', () => {
  /** 9×9，左上角放 k 颗雷（都远离中央），开局翻开中央 */
  const survive = (k: number, count = 2) => {
    const corner = [0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 28, 29, 36, 37, 38, 45, 46, 47, 54, 55, 56];
    const m = new SurviveMatch(count, 'small', 3, Array.from({ length: count }, () => Board.from(9, corner.slice(0, k))));
    m.players.forEach((s) => s.board.reveal([80]));
    m.step(RULES.countdownMs);
    m.drain();
    return m;
  };
  /** 推进到第一波雷落地之后 */
  const firstLanding = (m: SurviveMatch) => { m.step(SURVIVE.firstMs + RULES.flightMs); return m.drain(); };

  it('上限约为开局雷数的 1.3 倍以内，写在视图里', () => {
    const m = survive(5);
    expect(m.cap).toBe(Math.round(PRESETS.small.mines * SURVIVE.capRatio));
    expect(m.view(0).cap).toBe(m.cap);
  });

  it('每一波给每人落一颗：时间相同，落区与藏雷位置按各自的对称变换换算', () => {
    const m = survive(3, 3);
    m.step(SURVIVE.firstMs);
    const drops = m.drain().filter((e): e is Extract<GameEvent, { t: 'drop' }> => e.t === 'drop');
    expect(drops.map((e) => e.p)).toEqual([0, 1, 2]);
    expect(new Set(drops.map((e) => e.inc.landAt)).size).toBe(1);
    expect(drops.every((e) => e.inc.from === -1)).toBe(true);
    // 换算回原图后是同一个落区
    const back = (k: number, i: number) => Array.from({ length: 81 }, (_, j) => j).find((j) => transform(9, j, k) === i);
    expect(new Set(drops.map((e) => back(m.syms[e.p]!, e.inc.c))).size).toBe(1);
    const before = m.players.map((s) => new Set(Array.from(s.board.mine).flatMap((v, i) => (v ? [i] : []))));
    m.step(RULES.flightMs);
    const added = m.players.map((s, p) => Array.from(s.board.mine).findIndex((v, i) => v && !before[p]!.has(i)));
    expect(new Set(added.map((i, p) => back(m.syms[p]!, i))).size).toBe(1);
    // 落地掩埋 3×3
    for (const [p, e] of drops.entries()) for (const j of patch(9, e.inc.c, 1)) expect(m.players[p]!.board.open[j]).toBe(0);
  });

  it('拆掉的雷直接消失：不进攻对手，也不化解来雷', () => {
    const m = survive(3);
    m.step(SURVIVE.firstMs + RULES.flightMs - 500);
    m.drain();
    m.act(0, { a: 'defuse', i: 0 });
    const e = m.drain();
    expect(e.some((x) => x.t === 'launch' || x.t === 'intercept')).toBe(false);
    expect(m.players[0]!.board.mines).toBe(2);
    expect(m.view(0).incoming).toHaveLength(1);
    expect(m.view(1).incoming).toHaveLength(1);
  });

  it('雷区满了：落下的雷当场炸开，扣命不停手，也不掩埋', () => {
    const cap = Math.round(PRESETS.small.mines * SURVIVE.capRatio), m = survive(cap);
    const open = [...m.players[0]!.board.open];
    const e = firstLanding(m);
    expect(e.filter((x) => x.t === 'crush').map((x) => (x as { p: number }).p)).toEqual([0, 1]);
    expect(m.view(0)).toMatchObject({ hp: RULES.hp - 1, stunMs: 0, mines: cap, incoming: [] });
    expect([...m.players[0]!.board.open]).toEqual(open);
  });

  it('同一波一起出局：不因座位先后分胜负，比剩余雷数', () => {
    const cap = Math.round(PRESETS.small.mines * SURVIVE.capRatio), m = survive(cap);
    m.players.forEach((s) => { s.hp = 1; });
    firstLanding(m);
    expect(m.over).toEqual({ rank: [1, 1], reason: 'survive' });
  });

  it('先出局的排在后面', () => {
    const cap = Math.round(PRESETS.small.mines * SURVIVE.capRatio), m = survive(cap, 3);
    m.players[0]!.hp = 1;
    m.act(1, { a: 'defuse', i: 0 });
    m.act(2, { a: 'defuse', i: 0 });
    firstLanding(m);
    expect(m.players.map((s) => s.alive)).toEqual([false, true, true]);
    expect(m.over).toBeNull();
    m.players[1]!.hp = 1;
    for (let k = 0; k < 40 && !m.over; k++) { m.step(1000); m.drain(); m.act(2, { a: 'defuse', i: m.players[2]!.board.mine.indexOf(1) }); }
    expect(m.over?.rank[0]).toBe(3);
  });
});
