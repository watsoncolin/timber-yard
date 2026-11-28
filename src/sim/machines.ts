import { BUILDINGS, CHUTE_INTERVAL, SAW_KINDS, type ItemId, type RecipeDef } from './content';
import type { Building, Fx, World } from './types';
import { add, available, buf, DIRS, buildingAt, space, total, log, ledger } from './world';
import { inputAccepts } from './rules';
import { removeBelt } from './belts';

export function cycleTicks(b: Building, r: RecipeDef) {
  return b.upgrades.includes('drive') ? Math.round(r.ticks * 0.75) : r.ticks;
}

/** First recipe whose inputs are present and allowed by the feed mode. */
/** The input bin that holds this item (a kiln keeps boards and fuel in separate bins so one can't crowd out the other). */
export function inputBuf(w: World, b: Building, item: ItemId) {
  const d = BUILDINGS[b.kind].buffers.find((x) => x.role === 'input' && x.accepts.includes(item));
  return d ? buf(w, b, d.key) : null;
}

export function readyRecipe(w: World, b: Building): RecipeDef | null {
  const def = BUILDINGS[b.kind];
  for (const r of def.recipes) {
    let ok = true;
    for (const [item, n] of Object.entries(r.inputs) as [ItemId, number][]) {
      const ib = inputBuf(w, b, item);
      if (!ib || available(ib, item) < n) { ok = false; break; }
      if (b.kind === 'grinder' && !grinderMayUse(b, item)) { ok = false; break; }
    }
    if (ok) return r;
  }
  return null;
}

function grinderMayUse(b: Building, item: ItemId) {
  if (b.feed === 'offcuts') return item === 'offcut';
  if (b.feed === 'logs') return item === 'crooked_log';
  return true;
}

export function stepMachines(w: World, fx?: Fx[]) {
  for (const b of Object.values(w.buildings)) {
    const def = BUILDINGS[b.kind];
    const was = b.status;
    if (def.recipes.length === 0) {
      b.status = b.removing ? 'removing' : 'idle';
      continue;
    }
    if (b.cycle) {
      b.cycle.left--;
      if (b.cycle.left <= 0) {
        for (const o of b.cycle.outputs) {
          const ob = w.bufferList[o.buffer];
          ob.inbound -= o.qty;
          add(ob.stock, o.item, o.qty);
          add(w.stats.produced, o.item, o.qty);
        }
        if (SAW_KINDS.includes(b.kind)) w.stats.sawCycles++;
        b.cycles++;
        b.cycle = null;
        fx?.push({ t: 'cycleDone', building: b.id });
      }
    }
    if (!b.cycle) tryStart(w, b, fx);
    if ((was === 'waste_blocked' || was === 'output_blocked') && b.status === 'working') w.stats.bottlenecksCleared++;
    b.util.cur[b.status] = (b.util.cur[b.status] ?? 0) + 1;
    if (b.status === 'waste_blocked') w.stats.wasteBlockedTicks++;
  }
}

function tryStart(w: World, b: Building, fx?: Fx[]) {
  if (b.removing) { b.status = 'removing'; return; }
  if (b.paused) { b.status = 'paused'; return; }
  const r = readyRecipe(w, b);
  if (!r) {
    // A full bin is the more actionable cause: even with inputs, no recipe could start.
    const recipes = BUILDINGS[b.kind].recipes;
    const blockedBy = (key: string) => recipes.every((rc) => rc.outputs.some((o) => o.buffer === key && space(buf(w, b, key)!) < o.qty));
    b.status = blockedBy('waste') && b.buffers.waste ? 'waste_blocked' : blockedBy('out') ? 'output_blocked' : 'starved';
    return;
  }
  // Reserve every output before starting the cut.
  const need = new Map<string, number>();
  for (const o of r.outputs) need.set(o.buffer, (need.get(o.buffer) ?? 0) + o.qty);
  let wasteShort = false, outShort = false;
  for (const [key, n] of need) {
    const ob = buf(w, b, key)!;
    if (space(ob) < n) { if (key === 'waste') wasteShort = true; else outShort = true; }
  }
  if (wasteShort) { b.status = 'waste_blocked'; return; }
  if (outShort) { b.status = 'output_blocked'; return; }
  const consumed: Partial<Record<ItemId, number>> = {};
  for (const [item, n] of Object.entries(r.inputs) as [ItemId, number][]) {
    add(inputBuf(w, b, item)!.stock, item, -n);
    add(w.stats.consumed, item, n);
    consumed[item] = n;
  }
  const outputs = r.outputs.map((o) => ({ buffer: b.buffers[o.buffer], item: o.item, qty: o.qty }));
  for (const o of outputs) w.bufferList[o.buffer].inbound += o.qty;
  const t = cycleTicks(b, r);
  b.cycle = { recipe: r.id, consumed, outputs, total: t, left: t };
  b.status = 'working';
  fx?.push({ t: 'cycleStart', building: b.id, recipe: r.id });
}

/** Offcut chute: a saw passes unclaimed offcuts to an adjacent accepting station without a worker. */
export function stepChutes(w: World, fx?: Fx[]) {
  if (!w.upgrades.includes('chute') || w.tick % CHUTE_INTERVAL !== 0) return;
  for (const saw of Object.values(w.buildings).filter((b) => SAW_KINDS.includes(b.kind))) {
    const waste = buf(w, saw, 'waste')!;
    if (available(waste, 'offcut') <= 0) continue;
    const targets = chuteTargets(w, saw);
    const t = targets[0];
    if (!t) continue;
    add(waste.stock, 'offcut', -1);
    add(t.stock, 'offcut', 1);
    fx?.push({ t: 'chute', from: saw.id, to: t.building });
  }
}

export function chuteTargets(w: World, saw: Building) {
  const out = [];
  for (const [dx, dy] of DIRS) {
    const nb = buildingAt(w, saw.x + dx, saw.y + dy);
    if (!nb || nb.removing) continue;
    let tb = null;
    if ((nb.kind === 'grinder' || nb.kind === 'press' || nb.kind === 'kiln') && !nb.paused && inputAccepts(w, nb, 'offcut')) tb = inputBuf(w, nb, 'offcut');
    else if (nb.kind === 'scrapbay') tb = buf(w, nb, 'store');
    if (!tb || space(tb) <= 0) continue;
    const rank = (nb.priority ? 0 : 10) + (nb.kind === 'scrapbay' ? 5 : 0);
    out.push({ tb, rank, space: space(tb) });
  }
  out.sort((a, b) => a.rank - b.rank || b.space - a.space || (a.tb.id < b.tb.id ? -1 : 1));
  return out.map((o) => o.tb);
}

/** Buildings marked for removal leave once evacuated and free of reservations. */
export function finalizeRemovals(w: World) {
  for (const b of Object.values(w.buildings)) {
    if (!b.removing || b.cycle) continue;
    const bufs = Object.values(b.buffers).map((id) => w.bufferList[id]);
    if (bufs.some((x) => total(x.stock) > 0 || x.inbound > 0 || total(x.claimed) > 0)) continue;
    if (w.trucks.some((t) => t.pad === b.id)) continue; // a truck is still headed here
    if (Object.values(w.belts).some((c) => c.dst === b.id && c.items.length)) continue; // belt still delivering
    for (const c of Object.values(w.belts)) if (c.src === b.id || c.dst === b.id) removeBelt(w, c.id);
    for (const x of bufs) delete w.bufferList[x.id];
    delete w.buildings[b.id];
    delete w.vans[b.id];
    w.tileBuilding[b.y * w.w + b.x] = null;
    w.mapVersion++;
    const refund = Math.floor(b.cost / 2);
    if (refund > 0) ledger(w, refund, 'refund', `Sold ${BUILDINGS[b.kind].name}`);
    log(w, 'build', `${BUILDINGS[b.kind].name} removed. Refunded $${(refund / 100).toFixed(0)}.`);
  }
}
