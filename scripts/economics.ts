// Balance analysis: unit economics per chain, revenue mix, labor share. Usage: npx vite-node scripts/economics.ts [save.json]
import { readFileSync } from 'node:fs';
import { BUILDINGS, ITEMS, TRUCKS, payrollFor, DAY_TICKS, TPS, SELLABLE, deserialize, factoryYard, step, money, createWorld, type World } from '../src/sim';
import { botAct } from '../src/sim/bot';

const $ = (c: number) => money(Math.round(c));
const spot = (i: keyof typeof ITEMS) => ITEMS[i].basePrice, whole = (i: keyof typeof ITEMS) => ITEMS[i].wholesale;
const logCost = { mixed: TRUCKS.mixed.price / 6, premium: TRUCKS.premium.price / 6 };
const perMachineSecond = true; void perMachineSecond;

console.log('== Value of one log by chain (base spot / wholesale), log cost mixed ' + $(logCost.mixed) + ', premium ' + $(logCost.premium));
const offSpot = Math.max(spot('mulch'), spot('pellets') / 2), offWhole = Math.max(whole('mulch'), whole('pellets') / 2);
const rows: [string, number, number, number][] = [
  // name, spot value, wholesale value, machine-seconds per log
  ['splitter: log → 2 firewood', 2 * spot('firewood'), 2 * whole('firewood'), 4],
  ['saw straight → 2 boards + offcut(best use)', 2 * spot('board') + offSpot, 2 * whole('board') + offWhole, 6],
  ['saw crooked → 1 board + 2 offcuts', spot('board') + 2 * offSpot, whole('board') + 2 * offWhole, 6],
  ['saw straight → benches (2/3 bench) + offcut', (2 / 3) * spot('bench') + offSpot, (2 / 3) * whole('bench') + offWhole, 6 + 10 * 2 / 3],
  ['grinder: crooked log → 2 mulch', 2 * spot('mulch'), 2 * whole('mulch'), 5],
  ['processor: log → 3 firewood', 3 * spot('firewood'), 3 * whole('firewood'), 3],
  ['gang saw: straight → 3 boards + offcut', 3 * spot('board') + offSpot, 3 * whole('board') + offWhole, 7],
  ['gang saw → kiln (3 dried, burns the offcut)', 3 * spot('dried_board'), 3 * whole('dried_board'), 7 + 15],
  ['gang saw → kiln → 3/4 table', 0.75 * spot('table'), 0.75 * whole('table'), 7 + 15 + 15],
];
for (const [n, s, w, sec] of rows) console.log(`  ${n.padEnd(46)} spot ${$(s).padStart(7)}  wholesale ${$(w).padStart(7)}  margin@wholesale vs mixed log ${$(w - logCost.mixed).padStart(7)}  machine-s/log ${sec}`);
console.log('\n== Daily demand at spot, and machine capacity per day (base / with drive)');
for (const s of SELLABLE) console.log(`  ${s.padEnd(9)} demand ${String(ITEMS[s].dailyDemand).padStart(3)}/day  spot ${$(spot(s))} wholesale ${$(whole(s))} (${Math.round((whole(s) / spot(s)) * 100)}%)`);
for (const k of ['splitter', 'sawmill', 'grinder', 'press', 'bench', 'gangsaw', 'kiln', 'woodshop', 'processor'] as const) {
  const r = BUILDINGS[k].recipes[0];
  const per = (DAY_TICKS / r.ticks), perD = DAY_TICKS / Math.round(r.ticks * 0.75);
  const out = r.outputs.filter((o) => ITEMS[o.item].sellable).map((o) => `${o.qty} ${o.item}`).join('+');
  console.log(`  ${k.padEnd(9)} ${per.toFixed(0)} cycles/day (${perD.toFixed(0)} with drive) → ${out} each`);
}

function revenueMix(w: World, label: string) {
  let spotRev = 0, wholeRev = 0, contract = 0;
  const startTick = w.tick;
  const ledgerStart = w.ledger.length;
  void ledgerStart;
  for (let i = 0; i < DAY_TICKS * 2; i++) step(w);
  for (const l of w.ledger) {
    if (l.tick < startTick) continue;
    if (l.kind === 'sale') (l.note.includes('wholesale') ? (wholeRev += l.amount) : (spotRev += l.amount));
    if (l.kind === 'contract') contract += l.amount;
  }
  const rev = spotRev + wholeRev + contract;
  const wages = payrollFor(w.workers.length) * 2;
  const net = w.stats.net;
  void net;
  console.log(`  ${label.padEnd(26)} 2-day revenue ${$(rev)}: spot ${Math.round((spotRev / rev) * 100)}%, wholesale ${Math.round((wholeRev / rev) * 100)}%, contracts ${Math.round((contract / rev) * 100)}% | wages ${$(wages)} = ${((wages / rev) * 100).toFixed(1)}% of revenue (${w.workers.length} workers)`);
}
console.log('\n== Where the money comes from (ledger is bounded to the last 300 entries, so totals are approximate)');
if (process.argv[2]) revenueMix(deserialize(readFileSync(process.argv[2], 'utf8')), 'your day-15 save');
revenueMix(factoryYard().w, 'factory showcase');
const camp = createWorld(7919);
while (camp.tick < DAY_TICKS * 12) { if (camp.tick % TPS === 0) botAct(camp); step(camp); }
revenueMix(camp, 'campaign bot, day 12');
