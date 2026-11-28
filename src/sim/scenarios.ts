import { apply } from './commands';
import { createWorld, findKind, buf } from './world';
import type { BuildingKind } from './content';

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

