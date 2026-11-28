// A reasonable-player bot used to verify campaign reachability and pacing headlessly.
// Not used by the game itself.
import { BUILDINGS, DIRS, type BuildingKind } from './index';
import type { World } from './types';
import { apply, bestRotation, canPlace } from './commands';
import { buf, findKind, isOwned, total, day } from './world';
import { logsOnHand, nextPayroll } from './logistics';
import { unlockedProducts } from './market';

function placeAnywhere(w: World, kind: BuildingKind): boolean {
  if (w.cash < BUILDINGS[kind].cost + nextPayroll(w)) return false;
  for (let y = 1; y < w.h; y++) for (let x = 0; x < w.w; x++) {
    // leave row/column walkways: only build on odd x, avoid the dock row
    if (x % 2 === 0 || y === 1) continue;
    const r = bestRotation(w, kind, x, y, 0);
    if (canPlace(w, kind, x, y, r).ok) return apply(w, { t: 'place', kind, x, y, rot: r }).ok;
  }
  return false;
}

function buyPlot(w: World): boolean {
  let best: [number, number] | null = null, bd = 1e9;
  for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
    if (isOwned(w, x, y) || !DIRS.some(([dx, dy]) => isOwned(w, x + dx, y + dy))) continue;
    const d = x + y * 1.5;
    if (d < bd) { bd = d; best = [x, y]; }
  }
  return !!best && apply(w, { t: 'buyLand', x: best[0], y: best[1] }).ok;
}

export function botAct(w: World) {
  const run = (c: Parameters<typeof apply>[1]) => apply(w, c).ok;
  const reserve = nextPayroll(w) + 1000;
  const has = (k: BuildingKind) => findKind(w, k).length;
  const products = unlockedProducts(w.chapter);

  // contracts we can make
  for (const c of w.contracts) {
    if (c.state !== 'offered') continue;
    const makes = (c.item === 'firewood' && has('splitter')) || (c.item === 'board' && (has('sawmill') || w.chapter === 2)) ||
      (c.item === 'mulch' && has('grinder')) || (c.item === 'pellets' && has('press')) || (c.item === 'bench' && has('bench'));
    // contracts grow with the business; take ones sized to a day or two of output
    if (makes && c.item !== 'pellets' && c.qty <= 12 * Math.max(1, w.chapter - 1)) run({ t: 'accept', id: c.id });
  }
  // logs
  const sawing = has('sawmill') > 0;
  if (logsOnHand(w) <= 2 + w.workers.length) {
    if (sawing && w.cash - 5800 >= reserve) run({ t: 'orderTruck', grade: 'premium' });
    else if (w.cash - 3600 >= reserve) run({ t: 'orderTruck', grade: 'mixed' });
    else run({ t: 'orderTruck', grade: 'salvage' });
  }
  // build-out by chapter
  if (!has('splitter')) placeAnywhere(w, 'splitter');
  if (w.chapter >= 2) {
    if (!has('sawmill')) placeAnywhere(w, 'sawmill');
    else if (!has('scrapbay')) placeAnywhere(w, 'scrapbay');
    else if (!has('grinder')) placeAnywhere(w, 'grinder');
  }
  if (w.chapter >= 3) {
    if (w.workers.length < 3 && w.cash > 9000) run({ t: 'hire' });
    if (w.owned.filter(Boolean).length < 34 && w.cash > 6000) buyPlot(w);
    if (!has('press') && w.cash > 12000) placeAnywhere(w, 'press');
    if (has('press') && !has('bench') && w.cash > 15000) placeAnywhere(w, 'bench');
    if (has('bench')) run({ t: 'policy', item: 'board', mode: 'floor', floor: 1300 });
  }
  if (w.chapter >= 4) {
    if (w.workers.length < 4 && w.cash > 20000) run({ t: 'hire' });
    if (has('sawmill') < 2 && w.cash > 25000) placeAnywhere(w, 'sawmill');
  }
  if (w.chapter === 1 && (w.stats.sold.firewood ?? 0) >= 6 && w.cash > 8000) run({ t: 'hire' });
  // waste
  for (const b of findKind(w, 'scrapbay')) if (total(buf(w, b, 'store')!.stock) >= 8) run({ t: 'pickup' });
  for (const b of findKind(w, 'sawmill')) if (b.status === 'waste_blocked') run({ t: 'pickup' });
  // upgrades in a sensible order
  for (const u of ['boots', 'standing', 'sorter', 'carts', 'chute', 'freight', 'pallets', 'yard'] as const) {
    if (w.cash > 8000) run({ t: 'upgrade', id: u });
  }
  if (w.upgrades.includes('standing')) w.standing.enabled = false; // the bot orders itself
  void products; void day;
}
