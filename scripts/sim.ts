/** 机器人批量对打，用来校准数值：npm run sim -- [每组局数] [只跑某个模式] */
import { Bot, type BotLevel } from '../src/core/bot.ts';
import { createMatch } from '../src/core/modes.ts';
import { MODES, type SizeId } from '../src/core/types.ts';

const games = Number(process.argv[2] ?? 100), only = process.argv[3];
const cases: [SizeId, BotLevel[]][] = [
  ['small', ['normal', 'normal']], ['medium', ['normal', 'normal']], ['large', ['normal', 'normal']],
  ['medium', ['hard', 'hard']], ['medium', ['easy', 'easy']], ['medium', ['hard', 'normal']], ['medium', ['normal', 'easy']],
  ['medium', ['normal', 'normal', 'normal']], ['medium', ['hard', 'normal', 'easy']],
];
for (const mode of MODES.filter((m) => !only || m === only)) for (const [size, levels] of cases) {
  const wins = levels.map(() => 0), reasons: Record<string, number> = {}, secs: number[] = [];
  let launch = 0, hit = 0, booms = 0, lead = 0, crush = 0;
  for (let g = 0; g < games; g++) {
    const m = createMatch(mode, levels.length, size, g * 7919 + 1);
    const bots = levels.map((l, p) => new Bot(l, m, g * 31 + p));
    const flips = { who: -1, n: 0 };
    while (!m.over) {
      m.step(50);
      bots.forEach((b, p) => { const a = b.update(m.time, m.view(p), p); if (a) m.act(p, a); });
      const own = mode === 'turf' ? m.view(0).owner! : [];
      const left = m.players.map((s, p) => (mode === 'turf' ? -own.filter((o) => o === p).length : mode === 'race' ? -s.board.openCount() : s.board.mines)), min = Math.min(...left);
      if (left.filter((x) => x === min).length === 1 && left.indexOf(min) !== flips.who) { flips.who = left.indexOf(min); flips.n++; }
      for (const e of m.drain()) { if (e.t === 'launch') launch++; if (e.t === 'land') hit++; if (e.t === 'boom') booms++; if (e.t === 'crush') crush++; }
    }
    lead += flips.n;
    secs.push(m.time / 1000);
    reasons[m.over.reason] = (reasons[m.over.reason] ?? 0) + 1;
    m.over.rank.forEach((r, p) => { if (r === 1) wins[p]!++; });
  }
  secs.sort((a, b) => a - b);
  const q = (f: number) => secs[Math.floor(secs.length * f)]!.toFixed(0);
  console.log(`${mode.padEnd(6)}${size.padEnd(7)}${levels.join('/').padEnd(22)} 胜场 ${wins.join(':').padEnd(10)} 时长 ${q(0.1)}/${q(0.5)}/${q(0.9)}s  发射 ${(launch / games).toFixed(1)} 落地 ${(hit / games).toFixed(1)} 踩雷 ${(booms / games).toFixed(1)} 挨砸 ${(crush / games).toFixed(1)} 领先易手 ${(lead / games).toFixed(1)}  ${JSON.stringify(reasons)}`);
}
