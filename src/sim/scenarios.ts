import { apply } from './commands';
import { createWorld, findKind, buf, log } from './world';
import { BUILDINGS, type BuildingKind } from './content';
import type { World } from './types';

/** Handoff §8 profiling scenario: 30 x 30 yard, 40 stations, 30 workers, repeated deliveries. */
export function bigYard(seed = 1) {
  const w = createWorld(seed, 'campaign', { w: 30, h: 30 });
  w.chapter = 4;
  w.cash += 10_000_000; w.stats.startCash += 10_000_000;
  for (let i = 0; i < w.owned.length; i++) w.owned[i] = 1;
  w.mapVersion++;
  w.upgrades.push('boots', 'carts', 'pallets', 'sorter', 'chute', 'standing', 'freight', 'yard');
  buf(w, findKind(w, 'shipping')[0], 'stage')!.capacity = 30;
  buf(w, findKind(w, 'receiving')[0], 'pile')!.capacity = 40;
  w.standing = { enabled: true, grade: 'mixed', threshold: 20 };
  const kinds: BuildingKind[] = ['sawmill', 'grinder', 'splitter', 'scrapbay', 'sawmill', 'press', 'bench', 'shed', 'splitter', 'grinder'];
  let placed = 0;
  // stations on every third row, facing the walkway below them
  for (let y = 2; y < 29 && placed < 40; y += 3)
    for (let x = 1; x < 29 && placed < 40; x += 2)
      if (apply(w, { t: 'place', kind: kinds[placed % kinds.length], x, y, rot: 0 }).ok) placed++;
  for (let i = 1; i < 30; i++) apply(w, { t: 'hire' });
  apply(w, { t: 'policy', item: 'board', mode: 'floor', floor: 900 });
  return { w, placed };
}


/**
 * Factory showcase: a belt-driven plant on a 24 x 14 lot. Four production lines share belts that cross the yard:
 * lumber (pads → saws), furniture (saws → benches → storage → docks), waste (offcuts → presses and grinders,
 * with a scrap bay overflow), and firewood (crooked logs → splitters). A small crew only handles odd jobs.
 */
export function factoryYard(seed = 7): { w: World; failures: string[] } {
  const w = createWorld(seed, 'campaign', { w: 24, h: 14 });
  const failures: string[] = [];
  w.chapter = 4;
  w.chapterFlags.sandbox = true;
  w.chapterFlags.factory = true;
  w.cash += 800_000; w.stats.startCash += 800_000;
  for (let y = 0; y < 13; y++) for (let x = 0; x < 23; x++) w.owned[y * w.w + x] = 1;
  w.mapVersion++;
  w.upgrades.push('boots', 'carts', 'pallets', 'sorter', 'chute', 'standing', 'freight', 'yard', 'conveyors');
  for (const s of findKind(w, 'shipping')) buf(w, s, 'stage')!.capacity = 10;
  for (const r of findKind(w, 'receiving')) buf(w, r, 'pile')!.capacity = 18;

  const at = new Map<string, string>();
  const put = (name: string, kind: BuildingKind, x: number, y: number, rot = 0) => {
    // remove the starting pad/dock if they're in the way of the plan
    const r = apply(w, { t: 'place', kind, x, y, rot });
    if (!r.ok) { failures.push(`${name} ${kind}@${x},${y}: ${r.reason}`); return; }
    const b = Object.values(w.buildings).find((k) => k.x === x && k.y === y)!;
    at.set(name, b.id);
  };
  at.set('R0', findKind(w, 'receiving')[0].id);
  at.set('D0', findKind(w, 'shipping')[0].id);
  // frontage: pads on the left, docks and storage on the right (starting pad is x0, starting dock x4)
  put('R1', 'receiving', 1, 0); put('R2', 'receiving', 2, 0); put('R3', 'receiving', 8, 0);
  put('D1', 'shipping', 16, 0); put('D2', 'shipping', 17, 0); put('D3', 'shipping', 18, 0);
  put('H0', 'shed', 20, 0); put('H1', 'shed', 21, 0);
  // lumber hall: two rows of saws
  put('W0', 'sawmill', 1, 3); put('W1', 'sawmill', 3, 3); put('W2', 'sawmill', 5, 3);
  put('W3', 'sawmill', 1, 7); put('W4', 'sawmill', 3, 7); put('W5', 'sawmill', 5, 7);
  // firewood corner
  put('F0', 'splitter', 9, 3); put('F1', 'splitter', 11, 3);
  // waste line between the halls
  put('P0', 'press', 8, 6); put('P1', 'press', 10, 6); put('G0', 'grinder', 12, 6); put('G1', 'grinder', 8, 9);
  put('Y0', 'scrapbay', 10, 9);
  // furniture shop on the right
  put('B0', 'bench', 15, 4); put('B1', 'bench', 17, 4); put('B2', 'bench', 15, 8); put('B3', 'bench', 17, 8);
  put('B4', 'bench', 19, 4); put('B5', 'bench', 19, 8);
  // advanced wing along the back: gang saws → kilns (offcuts as fuel) → woodshops; a processor joins the firewood corner
  put('X0', 'gangsaw', 2, 11); put('X1', 'gangsaw', 5, 11);
  put('K0', 'kiln', 9, 11); put('K1', 'kiln', 12, 11);
  put('S0', 'woodshop', 16, 11); put('S1', 'woodshop', 19, 11);
  put('F2', 'processor', 13, 3);

  const link = (a: string, b: string) => {
    const s = at.get(a), d = at.get(b);
    if (!s || !d) { failures.push(`belt ${a}→${b}: missing end`); return; }
    const r = apply(w, { t: 'belt', src: s, dst: d });
    if (!r.ok) failures.push(`belt ${a}→${b}: ${r.reason}`);
  };
  // logs: each saw fed from two pads; crooked logs off pad R3 to the splitters and a grinder
  [['R0', 'W0'], ['R1', 'W1'], ['R2', 'W2'], ['R0', 'W3'], ['R1', 'W4'], ['R2', 'W5'], ['R3', 'W2'], ['R3', 'W5']].forEach(([a, b]) => link(a, b));
  // every pad also has an outlet for crooked logs, which the sorter keeps away from saws
  [['R3', 'F0'], ['R3', 'F1'], ['R0', 'F0'], ['R1', 'F1'], ['R2', 'G1'], ['R1', 'G1']].forEach(([a, b]) => link(a, b));
  // boards to the furniture shop
  [['W0', 'B0'], ['W1', 'B1'], ['W2', 'B0'], ['W3', 'B2'], ['W4', 'B3'], ['W5', 'B2'], ['W2', 'B1'], ['W5', 'B3'],
    ['W0', 'B4'], ['W1', 'B4'], ['W3', 'B5'], ['W4', 'B5']].forEach(([a, b]) => link(a, b));
  // offcuts to the waste line, with a scrap bay overflow that feeds the presses
  [['W0', 'P0'], ['W1', 'P0'], ['W2', 'P1'], ['W3', 'G1'], ['W4', 'P1'], ['W5', 'G0'], ['W1', 'Y0'], ['W4', 'Y0'], ['Y0', 'P0'], ['Y0', 'P1'], ['Y0', 'G0']].forEach(([a, b]) => link(a, b));
  // finished goods: benches into storage, storage and everything else out to the docks
  [['B0', 'H0'], ['B1', 'H0'], ['B4', 'H0'], ['B2', 'H1'], ['B3', 'H1'], ['B5', 'H1'], ['H0', 'D2'], ['H1', 'D3']].forEach(([a, b]) => link(a, b));
  [['F0', 'D0'], ['F1', 'D0'], ['P0', 'D1'], ['P1', 'D1'], ['G0', 'D2'], ['G1', 'D3']].forEach(([a, b]) => link(a, b));

  // advanced wing belts: straight logs in, boards and offcuts to the kilns, dried boards to the woodshops, tables out
  [['R0', 'X0'], ['R1', 'X1'], ['R2', 'X0'], ['X0', 'K0'], ['X1', 'K1'], ['X0', 'K1'], ['K0', 'S0'], ['K1', 'S1'], ['K0', 'S1'],
    ['S0', 'D3'], ['S1', 'D2'], ['R3', 'F2'], ['R0', 'F2'], ['R1', 'F2'], ['F2', 'D0'], ['F2', 'D1'], ['X0', 'B4'], ['X1', 'B5']].forEach(([a, b]) => link(a, b));

  // machines arrive broken in: every station upgrade installed
  for (const b of Object.values(w.buildings)) {
    const ups = BUILDINGS[b.kind].stationUpgrades;
    for (const u of ups) if (!b.upgrades.includes(u)) {
      b.upgrades.push(u);
      const grow = (key: string, n: number) => { const x = buf(w, b, key); if (x) x.capacity += n; };
      if (u === 'hopper') grow('in', 3);
      if (u === 'rack') grow('out', 3);
      if (u === 'wastebin') grow('waste', 4);
    }
    if (b.kind === 'grinder') b.feed = 'both';
  }
  // boards feed benches first; surplus sells only at a decent price
  apply(w, { t: 'policy', item: 'board', mode: 'floor', floor: 1200 });
  apply(w, { t: 'policy', item: 'dried_board', mode: 'recipe' });
  w.upgrades.push('returns');
  for (let i = 0; i < 2; i++) apply(w, { t: 'hire' });
  w.standing = { enabled: true, grade: 'alternate', threshold: 48 };
  // construction is on the house: open with $3,000 in the bank
  const topUp = 300_000 - w.cash;
  if (topUp > 0) { w.cash += topUp; w.stats.startCash += topUp; }
  w.days = [];
  // open with stocked pads so the plant is running from the first minute
  for (const r of findKind(w, 'receiving')) {
    const p = buf(w, r, 'pile')!;
    p.stock = { straight_log: 9, crooked_log: 5 };
    w.stats.received.straight_log = (w.stats.received.straight_log ?? 0) + 9;
    w.stats.received.crooked_log = (w.stats.received.crooked_log ?? 0) + 5;
  }
  w.coach.dismissed.push('conveyors', 'lay-belts', 'advanced', 'c4-buyers', 'c3-land', 'c3-hire', 'c3-lines', 'docks');
  w.log = [];
  log(w, 'chapter', `Factory showcase: ${Object.keys(w.belts).length} conveyors, ${Object.keys(w.buildings).length} stations, ${w.workers.length} workers.`);
  return { w, failures };
}
