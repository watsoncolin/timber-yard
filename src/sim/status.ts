import { BUILDINGS, ITEMS, UPGRADES, TPS, type ItemId, type SellableId, type StallCause, type UpgradeDef } from './content';
import type { Building, World } from './types';
import { available, buf, get, space, total } from './world';
import { contractNeed, flowAllowed, shipAllowed, cap, recipeShare } from './rules';
import { inputBuf } from './machines';
import { isSource } from './dispatch';
import { buyerName } from './market';
import { shippingFull, vanInterval } from './logistics';

export type Tone = 'ok' | 'warn' | 'bad' | 'info';
export interface Diagnosis { tone: Tone; title: string; hint: string }

const plural = (i: ItemId, n: number) => (n === 1 ? ITEMS[i].name : ITEMS[i].plural);
const secs = (t: number) => `${Math.max(0, Math.ceil(t / TPS))}s`;

/** Ticks until the van for this dock, or the soonest van across docks. */
export function vanEta(w: World, dockId?: string) {
  const ids = dockId ? [dockId] : Object.keys(w.vans);
  return Math.min(...ids.map((id) => (w.vans[id]?.nextTick ?? Infinity) - w.tick));
}

/** Explain a station's state with a cause and an actionable hint. */
export function diagnose(w: World, b: Building): Diagnosis {
  const def = BUILDINGS[b.kind];
  if (b.removing) return { tone: 'info', title: 'Clearing for removal', hint: 'Workers are moving its stock out. It disappears once empty.' };
  if (b.kind === 'receiving') {
    const p = buf(w, b, 'pile')!;
    const n = total(p.stock);
    const t = w.trucks.find((k) => k.state !== 'leaving' && k.pad === b.id);
    if (t) return { tone: 'info', title: t.state === 'unloading' ? 'Truck unloading' : `Truck arriving in ${secs(t.arriveTick - w.tick)}`, hint: `${n}/${p.capacity} logs on the pile, ${p.inbound} space reserved for deliveries.` };
    if (n === 0) return { tone: 'warn', title: 'No logs', hint: 'Order a truck. Mixed loads are cheaper; premium loads are mostly straight logs for sawing.' };
    return { tone: 'ok', title: `${n} logs waiting`, hint: `${get(p.stock, 'straight_log')} straight, ${get(p.stock, 'crooked_log')} crooked.` };
  }
  if (b.kind === 'shipping') {
    const st = buf(w, b, 'stage')!;
    const n = total(st.stock);
    const held = (Object.keys(st.stock) as ItemId[]).filter((i) => ITEMS[i].sellable && w.policies[i as 'board'].mode === 'floor');
    if (space(st) <= 0) return { tone: 'warn', title: `Dock full ${n}/${st.capacity}`, hint: `Next pickup in ${secs(vanEta(w, b.id))}. Another loading dock, a bigger van, or covered storage keeps machines running.` };
    return { tone: 'ok', title: `${n}/${st.capacity} staged`, hint: `Van every ${secs(vanInterval(w))}. Next pickup in ${secs(vanEta(w, b.id))}.${held.length ? ' Floor-priced goods wait if the price is low.' : ''}` };
  }
  if (def.recipes.length === 0) {
    const s = buf(w, b, 'store')!;
    const n = total(s.stock);
    if (space(s) <= 0) return { tone: 'warn', title: `${def.name} full ${n}/${s.capacity}`, hint: b.kind === 'scrapbay' ? 'Book a waste pickup or add a grinder or press.' : 'Ship or use stored goods.' };
    return { tone: 'ok', title: `${n}/${s.capacity} stored`, hint: def.blurb };
  }
  if (b.paused) return { tone: 'info', title: 'Paused', hint: 'Workers will not bring inputs until you resume it.' };
  if (b.status === 'working' && b.cycle) {
    const r = def.recipes.find((k) => k.id === b.cycle!.recipe)!;
    return { tone: 'ok', title: r.label, hint: `${secs(b.cycle.left)} left.` };
  }
  if (b.status === 'waste_blocked') return wasteBlocked(w, b);
  if (b.status === 'output_blocked') return outputBlocked(w, b);
  if (b.status === 'starved') return starved(w, b);
  return { tone: 'info', title: 'Idle', hint: '' };
}

function wasteBlocked(w: World, b: Building): Diagnosis {
  const wb = buf(w, b, 'waste')!;
  const title = `Offcut bin ${total(wb.stock)}/${wb.capacity}`;
  const dests = destinationsFor(w, wb, 'offcut');
  if (dests.total === 0) return { tone: 'bad', title, hint: 'No reachable destination. Build a scrap bay or mulch grinder, or book a waste pickup.' };
  if (dests.withSpace === 0) return { tone: 'bad', title, hint: 'Every offcut destination is full. Book a waste pickup or add a processor.' };
  return { tone: 'warn', title, hint: 'Waiting for a worker to clear it. Prioritize this station or hire.' };
}

function outputBlocked(w: World, b: Building): Diagnosis {
  const ob = buf(w, b, 'out')!;
  const item = BUILDINGS[b.kind].buffers.find((d) => d.key === 'out')!.accepts[0];
  const title = `${BUILDINGS[b.kind].buffers.find((d) => d.key === 'out')!.label} ${total(ob.stock)}/${ob.capacity}`;
  const sv = shipAllowed(w, item);
  if (!sv.ok) {
    const d = destinationsFor(w, ob, item);
    if (d.withSpace === 0) return { tone: 'bad', title, hint: `${sv.reason}. Change the ${ITEMS[item].plural} policy, or add a recipe or storage.` };
  } else if (shippingFull(w)) {
    return { tone: 'bad', title, hint: `Shipping full. Next pickup in ${secs(vanEta(w))}.` };
  }
  return { tone: 'warn', title, hint: 'Waiting for a worker. Prioritize this station, hire, or buy carts.' };
}

function starved(w: World, b: Building): Diagnosis {
  const def = BUILDINGS[b.kind];
  // the main recipe for this station, and the first input it is short of
  const r = def.recipes.find((k) => b.kind !== 'grinder' || (b.feed === 'logs' ? k.id === 'grind_log' : k.id === 'grind_offcut'))!;
  const needs = (Object.entries(r.inputs) as [ItemId, number][]).map(([i, n]) => ({ i, n, ib: inputBuf(w, b, i)! }));
  const miss = needs.find((x) => available(x.ib, x.i) < x.n) ?? needs[0];
  const item = miss.i, ib = miss.ib;
  const short = miss.n - available(ib, item);
  const isLog = item === 'straight_log' || item === 'crooked_log';
  const title = !isLog ? `Waiting for ${short} ${plural(item, short)}${b.kind === 'kiln' && item === 'offcut' ? ' (fuel)' : ''}` : `${BUILDINGS[b.kind].buffers.find((d) => d.key === ib.key)!.label} empty`;
  if (ITEMS[item].sellable) {
    if (contractNeed(w, item) > 0) {
      const c = w.contracts.find((k) => k.state === 'active' && k.item === item)!;
      return { tone: 'warn', title, hint: recipeShare(w, item as SellableId) > 0
        ? `Sharing ${ITEMS[item].plural} with the ${buyerName(c.buyer)} contract (${Math.round(recipeShare(w, item as SellableId) * 100)}% to recipes). Waiting for its turn.`
        : `${cap(ITEMS[item].plural)} are reserved for the ${buyerName(c.buyer)} contract. Set a recipe share in Market to send some here too.` };
    }
    const p = w.policies[item as 'board'];
    if (p.mode === 'sell') return { tone: 'warn', title, hint: `${cap(ITEMS[item].name === 'board' ? 'Lumber' : ITEMS[item].plural)} is set to sell immediately. Set it to “Hold for recipes” in Market.` };
  }
  const anyLogs = isLog;
  if (anyLogs) {
    const supply = supplyFor(w, ib, b.kind === 'gangsaw' ? ['straight_log'] : ['straight_log', 'crooked_log']);
    if (b.kind === 'gangsaw' && supply === 0) return { tone: 'warn', title, hint: 'A gang saw only takes straight logs. Premium trucks are mostly straight.' };
    if (supply > 0) return { tone: 'warn', title, hint: `${supply} logs available. Waiting for a worker.` };
    const t = w.trucks.find((k) => k.state !== 'leaving');
    if (t) return { tone: 'info', title, hint: t.state === 'unloading' ? 'Truck unloading now.' : `Truck arrives in ${secs(t.arriveTick - w.tick)}.` };
    return { tone: 'warn', title, hint: 'Receiving pile is empty. Order a truck.' };
  }
  const supply = supplyFor(w, ib, [item]);
  if (supply > 0) return { tone: 'warn', title, hint: `${supply} available in the yard. Waiting for a worker.` };
  if (item === 'offcut') {
    if (!Object.values(w.buildings).some((k) => k.kind === 'sawmill' || k.kind === 'gangsaw')) return { tone: 'warn', title, hint: 'Offcuts come from a sawmill or gang saw.' };
    return { tone: 'info', title, hint: b.kind === 'grinder' ? 'Waiting for the saw to make offcuts. Switch feed to include crooked logs to keep it busy.' : 'Waiting for the saw to make offcuts.' };
  }
  if (item === 'board') return { tone: 'info', title, hint: 'Waiting for the sawmill.' };
  return { tone: 'info', title, hint: '' };
}

function supplyFor(w: World, dst: Pick<import('./types').Buffer, 'id'>, items: ItemId[]) {
  let n = 0;
  const d = w.bufferList[dst.id];
  for (const s of Object.values(w.bufferList)) {
    if (!isSource(w, s)) continue;
    for (const i of items) if (available(s, i) > 0 && flowAllowed(w, s, d, i)) n += available(s, i);
  }
  return n;
}

function destinationsFor(w: World, src: import('./types').Buffer, item: ItemId) {
  let totalN = 0, withSpace = 0;
  for (const d of Object.values(w.bufferList)) {
    if (d.role === 'receiving') continue;
    if (!flowAllowed(w, src, d, item)) continue;
    totalN++;
    if (space(d) > 0) withSpace++;
  }
  // a chute target counts as a destination too
  return { total: totalN, withSpace };
}

/** Yesterday's (or today's so far) most common stall, with upgrades that address it. */
export function topStall(w: World): { cause: StallCause; seconds: number; label: string; upgrades: UpgradeDef[] } | null {
  const d = w.days.length > 1 ? w.days[w.days.length - 2] : w.days[w.days.length - 1];
  if (!d) return null;
  let best: StallCause | null = null, n = 0;
  for (const [k, v] of Object.entries(d.stalls) as [StallCause, number][]) if (v > n) { n = v; best = k; }
  if (!best || n < TPS * 5) return null;
  const labels: Record<StallCause, string> = {
    starved: 'Machines waiting for inputs',
    output_blocked: 'Product racks full',
    waste_blocked: 'Saw stopped by a full offcut bin',
    shipping_full: 'Shipping dock full',
    worker_busy: 'Stock waiting for a free worker',
  };
  return { cause: best, seconds: Math.round(n / TPS), label: labels[best], upgrades: UPGRADES.filter((u) => u.fixes?.includes(best!) && !w.upgrades.includes(u.id)) };
}
