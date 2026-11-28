import { createWorld, apply, step, checkInvariants, findKind, buf, idx, type World, type Command, type BuildingKind } from '../src/sim';

export function world(seed = 7, cash = 100000) {
  const w = createWorld(seed, 'campaign');
  w.chapter = 3;
  // grant cash through the ledger so reconciliation holds
  w.stats.startCash += cash;
  w.cash += cash;
  return w;
}

export function must(w: World, c: Command) {
  const r = apply(w, c);
  if (!r.ok) throw new Error(`${c.t} failed: ${r.reason}`);
}

export function place(w: World, kind: BuildingKind, x: number, y: number, rot: number) {
  must(w, { t: 'place', kind, x, y, rot });
  return Object.values(w.buildings).find((b) => b.x === x && b.y === y)!;
}

export function ownAll(w: World) {
  for (let i = 0; i < w.owned.length; i++) w.owned[i] = 1;
  w.mapVersion++;
}

export function runChecked(w: World, ticks: number, every = 1) {
  for (let i = 0; i < ticks; i++) {
    step(w);
    if (i % every === 0) {
      const e = checkInvariants(w);
      if (e.length) throw new Error(`tick ${w.tick}: ${e.join('; ')}`);
    }
  }
}

export const pileOf = (w: World) => buf(w, findKind(w, 'receiving')[0], 'pile')!;
export { idx };
