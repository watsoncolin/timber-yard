// Headless balance run for the three-day economy fixture (handoff §5, first design sprint).
// Each plan is a simple reactive bot evaluated once per simulated second.
// Usage: npx vite-node scripts/balance.ts [days]
import {
  apply, createWorld, step, DAY_TICKS, TPS, utilShare, BUILDINGS, money, logsOnHand, nextPayroll, findKind, buf, total,
  type World, type Command,
} from '../src/sim';

type Bot = { name: string; act: (w: World, tryCmd: (c: Command) => boolean) => void };

const reserve = (w: World) => nextPayroll(w);

const bots: Bot[] = [
  {
    name: 'Firewood',
    act(w, run) {
      if (logsOnHand(w) <= 2 && w.cash - 3600 >= reserve(w)) run({ t: 'orderTruck', grade: 'mixed' });
      if (findKind(w, 'splitter').length < 2 && w.cash > 9000) run({ t: 'place', kind: 'splitter', x: 3, y: 2, rot: 0 });
    },
  },
  {
    name: 'Lumber',
    act(w, run) {
      const feat = w.contracts.find((c) => c.featured && c.state === 'offered');
      if (feat) run({ t: 'accept', id: feat.id });
      const saw = findKind(w, 'sawmill')[0];
      if (!saw) {
        // earn the saw with firewood first
        if (w.cash >= 4200 + 1200) { run({ t: 'place', kind: 'sawmill', x: 1, y: 2, rot: 0 }); run({ t: 'place', kind: 'scrapbay', x: 3, y: 3, rot: 1 }); }
        else if (logsOnHand(w) === 0 && w.trucks.length === 0 && w.cash >= 3600) run({ t: 'orderTruck', grade: 'mixed' });
        return;
      }
      const sp = findKind(w, 'splitter')[0];
      if (sp && !sp.removing) run({ t: 'remove', id: sp.id });
      if (logsOnHand(w) <= 1 && w.cash - 5800 >= reserve(w)) run({ t: 'orderTruck', grade: 'premium' });
      else if (logsOnHand(w) <= 1 && w.cash - 3600 >= reserve(w)) run({ t: 'orderTruck', grade: 'mixed' });
      const bay = findKind(w, 'scrapbay')[0];
      if (bay && total(buf(w, bay, 'store')!.stock) >= 8) run({ t: 'pickup' });
      if (!findKind(w, 'grinder').length && w.cash - 2400 >= reserve(w) + 3600) run({ t: 'place', kind: 'grinder', x: 3, y: 2, rot: 0 });
    },
  },
];

const days = Number(process.argv[2] ?? 3);

for (const bot of bots) {
  for (const seed of [1, 2, 3]) {
    const w = createWorld(seed, 'fixture');
    while (w.tick < DAY_TICKS * days) {
      if (w.tick % TPS === 0) bot.act(w, (c) => apply(w, c).ok);
      step(w);
    }
    const nets = w.days.slice(0, days).map((d) => money(d.revenue - d.spending - d.wages));
    const crew = utilShare(w.workers[0].util);
    const ms = Object.values(w.buildings).filter((b) => BUILDINGS[b.kind].recipes.length);
    const idle = ms.length ? ms.reduce((a, b) => a + 1 - (utilShare(b.util).working ?? 0), 0) / ms.length : 0;
    console.log(
      `${bot.name.padEnd(9)} seed ${seed}  cash ${money(w.cash).padStart(8)}  net/day [${nets.join(', ')}]  shipped ${String(w.stats.shippedUnits).padStart(3)}  ` +
      `contracts ✓${w.stats.contractsDone} ✗${w.days.reduce((a, d) => a + d.contractsMissed, 0)}  first sale ${w.days[0].firstSaleTick >= 0 ? (w.days[0].firstSaleTick / TPS).toFixed(0) + 's' : '—'}  ` +
      `waste-blocked ${(w.stats.wasteBlockedTicks / TPS).toFixed(0)}s  crew busy ${Math.round(((crew.hauling ?? 0) + (crew.walking ?? 0)) * 100)}%  machines idle ${Math.round(idle * 100)}%`,
    );
  }
}
