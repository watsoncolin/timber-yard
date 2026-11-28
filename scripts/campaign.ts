// Plays the full campaign with a reasonable bot and reports when each chapter was reached.
// Usage: npx vite-node scripts/campaign.ts [seeds]
import { createWorld, step, TPS, DAY_TICKS, money, checkInvariants, day, type Fx } from '../src/sim';
import { botAct } from '../src/sim/bot';

const seeds = Number(process.argv[2] ?? 4);
for (let seed = 1; seed <= seeds; seed++) {
  const w = createWorld(seed * 7919);
  const reached: string[] = [];
  let minCash = Infinity;
  while (day(w) <= 40 && !w.chapterFlags.sandbox) {
    if (w.tick % TPS === 0) botAct(w);
    const fx: Fx[] = [];
    step(w, fx);
    minCash = Math.min(minCash, w.cash);
    for (const e of fx) if (e.t === 'chapter') reached.push(`ch${e.chapter}@d${day(w)}`);
  }
  const errs = checkInvariants(w);
  const trust = Object.entries(w.trust).map(([k, v]) => `${k}:${v}`).join(' ');
  console.log(`seed ${seed}: ${reached.join(' → ') || 'stuck in ch1'} | day ${day(w)} cash ${money(w.cash)} (min ${money(minCash)}) workers ${w.workers.length} plots ${w.owned.filter(Boolean).length} | contracts ✓${w.stats.contractsDone} | trust ${trust}${errs.length ? ' | INVARIANTS: ' + errs[0] : ''}`);
  void DAY_TICKS;
}
