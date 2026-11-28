// Headless timing for the profiling scenario in src/sim/scenarios.ts.
// Usage: npx vite-node scripts/bench.ts
import { step, checkInvariants, DAY_TICKS, TPS, bigYard } from '../src/sim';

const { w, placed } = bigYard();
console.log(`stations ${placed}, workers ${w.workers.length}`);
const days = 4;
const ticks = DAY_TICKS * days;
const t0 = performance.now();
let worst = 0;
for (let i = 0; i < ticks; i++) {
  const a = performance.now();
  step(w);
  const d = performance.now() - a;
  if (d > worst) worst = d;
}
const ms = performance.now() - t0;
console.log(`${days} days (${ticks} ticks) in ${ms.toFixed(0)}ms → ${(ms / ticks).toFixed(3)} ms/tick avg, worst ${worst.toFixed(2)}ms`);
console.log(`4× speed needs ${4 * TPS} ticks/s = ${((ms / ticks) * 4 * TPS).toFixed(1)} ms of sim per real second`);
console.log(`shipped ${w.stats.shippedUnits}, hauls ${w.stats.hauls}, invariants: ${checkInvariants(w).length ? checkInvariants(w).join('; ') : 'ok'}`);
