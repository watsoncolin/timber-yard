import { HANDLE_TICKS, ITEMS, LOGS, SAW_KINDS, TPS, WORKER_SPEED, type ItemId, type SellableId } from './content';
import type { Buffer, Fx, Worker, World } from './types';
import { available, add, newId, serviceTile, space, total } from './world';
import { distance, pathTo } from './path';
import { flowAllowed, contractNeed, logConsumers, inputAccepts, shipAllowed, shareTurn } from './rules';

export const carryCap = (w: World, dst: Buffer) => {
  if (dst.role === 'shipping' && w.upgrades.includes('pallets')) return 4;
  return w.upgrades.includes('carts') ? 2 : 1;
};

export const workerSpeed = (w: World) => (w.upgrades.includes('boots') ? Math.round(WORKER_SPEED * 1.25) : WORKER_SPEED);

function bufTile(w: World, b: Buffer): [number, number] {
  return serviceTile(w.buildings[b.building]);
}

/** Items a source offers right now. Without a sorter, workers grab whatever is on top of the pile. */
function offeredItems(w: World, src: Buffer): ItemId[] {
  const items = (Object.keys(src.stock) as ItemId[]).filter((i) => available(src, i) > 0);
  return items.sort();
}

/** Without a sorter, workers grab the grade on top of the pile (the more plentiful one); digging past it costs time. */
function buriedPenalty(w: World, src: Buffer, item: ItemId): number {
  if (src.role !== 'receiving' || w.upgrades.includes('sorter')) return 0;
  const s = available(src, 'straight_log'), c = available(src, 'crooked_log');
  if (!s || !c) return 0;
  const top: ItemId = s >= c ? 'straight_log' : 'crooked_log';
  return item === top ? 0 : 250;
}

export interface Candidate { src: Buffer; dst: Buffer; item: ItemId; qty: number; score: number; dist: number }

export function isSource(w: World, b: Buffer) {
  if (b.role === 'output' || b.role === 'receiving' || b.role === 'store') return true;
  return b.role === 'input' && !!w.buildings[b.building]?.removing;
}

export function bestJobFor(w: World, wk: Worker): Candidate | null {
  const buffers = Object.values(w.bufferList);
  const sources = buffers.filter((b) => isSource(w, b) && total(b.stock) > 0);
  const dests = buffers.filter((b) => space(b) > 0);
  const sorter = w.upgrades.includes('sorter');
  const returns = w.upgrades.includes('returns');
  const lc = sorter ? logConsumers(w) : null;
  let best: Candidate | null = null;
  for (const src of sources) {
    const sb = w.buildings[src.building];
    const [sx, sy] = bufTile(w, src);
    const toSrc = distance(w, wk.x, wk.y, sx, sy);
    if (toSrc < 0) continue;
    const srcFull = space(src) <= 0;
    const age = src.waitSince >= 0 ? Math.min(300, ((w.tick - src.waitSince) / TPS) * 10) : 0;
    for (const item of offeredItems(w, src)) {
      const avail = available(src, item);
      for (const dst of dests) {
        if (!flowAllowed(w, src, dst, item)) continue;
        const db = w.buildings[dst.building];
        const [dx, dy] = bufTile(w, dst);
        const leg = distance(w, sx, sy, dx, dy);
        if (leg < 0) continue;
        let score = 0;
        if (dst.role === 'input') {
          const fill = (total(dst.stock) + dst.inbound) / dst.capacity;
          score = 300 + 300 * (1 - fill);
          if (db.kind === 'grinder' && item === 'crooked_log' && db.feed === 'both') score -= 100;
          if (lc && LOGS.includes(item)) {
            if (item === 'straight_log' && !SAW_KINDS.includes(db.kind) && lc.saws > 0) score -= 600;
            if (item === 'crooked_log' && SAW_KINDS.includes(db.kind) && lc.others > 0) score -= 600;
          }
        } else if (dst.role === 'shipping') {
          // contract shipments jump the queue, except on the recipes' turn of a shared split
          score = 250 + (contractNeed(w, item) > 0 && (!ITEMS[item].sellable || shareTurn(w, item as SellableId) === 'contract') ? 250 : 0);
        } else if (dst.role === 'receiving') {
          score = 100;
        } else if (dst.role === 'store') {
          score = 120;
          if (src.role === 'store') continue;
        }
        if (src.role === 'output' && srcFull) score += 450; // clear a blocked output first
        if (sb.removing) score += 200;
        if (sb.priority || db.priority) score += 400;
        score += age;
        score -= buriedPenalty(w, src, item);
        // walking to a pickup is wasted time; with return loads, crews strongly prefer loads where they stand
        if (returns) score += toSrc <= 1 ? 220 : -toSrc * 18;
        score -= (toSrc + leg) * 12;
        let qty = Math.min(avail, space(dst), carryCap(w, dst));
        if (dst.role === 'shipping') {
          const need = contractNeed(w, item);
          if (need > 0) qty = Math.min(qty, Math.max(need, 1));
        }
        if (qty <= 0) continue;
        score += (qty - 1) * 20;
        if (!best || score > best.score) best = { src, dst, item, qty, score, dist: toSrc + leg };
      }
    }
  }
  return best;
}

export function assign(w: World, wk: Worker, c: Candidate) {
  // tally the split between recipes and an open contract
  if (ITEMS[c.item].sellable && contractNeed(w, c.item) > 0 && (c.dst.role === 'input' || c.dst.role === 'shipping')) {
    const k = (w.shareCounts[c.item as SellableId] ??= { recipe: 0, contract: 0 });
    if (c.dst.role === 'input') k.recipe += c.qty;
    else k.contract += c.qty;
  }
  add(c.src.claimed, c.item, c.qty);
  c.dst.inbound += c.qty;
  wk.job = { id: newId(w, 'j'), src: c.src.id, dst: c.dst.id, item: c.item, qty: c.qty, phase: 'to_src' };
  const [sx, sy] = bufTile(w, c.src);
  wk.path = pathTo(w, wk.x, wk.y, sx, sy) ?? [];
  wk.progress = 0;
  wk.blockedReason = null;
}

/** Release a job that has not been picked up yet. */
export function cancelBeforePickup(w: World, wk: Worker) {
  const j = wk.job;
  if (!j || wk.cargo) return;
  const src = w.bufferList[j.src];
  const dst = w.bufferList[j.dst];
  if (src) add(src.claimed, j.item, -j.qty);
  if (dst) dst.inbound -= j.qty;
  wk.job = null;
  wk.path = [];
}

export function dispatchIdle(w: World) {
  if (w.tick % 5 !== 0) return;
  for (const wk of w.workers) {
    if (wk.job || wk.cargo || wk.handle > 0 || wk.leaving) continue;
    const c = bestJobFor(w, wk);
    if (c) assign(w, wk, c);
  }
}

export function stepWorkers(w: World, fx?: Fx[]) {
  const speed = workerSpeed(w);
  for (const wk of w.workers) {
    // utilization bucket
    const state = wk.blockedReason ? 'blocked' : wk.cargo ? 'hauling' : wk.job ? 'walking' : 'idle';
    wk.util.cur[state] = (wk.util.cur[state] ?? 0) + 1;

    if (wk.handle > 0) {
      wk.handle--;
      if (wk.handle === 0) finishHandle(w, wk, fx);
      continue;
    }
    if (!wk.job) {
      // drift back toward a free tile if standing on a building
      continue;
    }
    if (wk.blockedReason) {
      if (w.tick % TPS === 0) replan(w, wk);
      if (wk.blockedReason) continue;
    }
    if (wk.path.length > 0) {
      const [nx, ny] = wk.path[0];
      if (w.tileBuilding[ny * w.w + nx]) { replan(w, wk); continue; }
      wk.progress += speed;
      while (wk.progress >= 1000 && wk.path.length > 0) {
        const [px, py] = wk.path.shift()!;
        wk.x = px; wk.y = py;
        wk.progress -= 1000;
      }
      if (wk.path.length === 0) wk.progress = 0;
      else continue;
    }
    // arrived
    const target = wk.job.phase === 'to_src' ? w.bufferList[wk.job.src] : w.bufferList[wk.job.dst];
    const [tx, ty] = bufTile(w, target);
    if (wk.x !== tx || wk.y !== ty) { replan(w, wk); continue; }
    if (wk.job.phase === 'to_src') wk.job.phase = 'pickup';
    else if (wk.job.phase === 'to_dst') wk.job.phase = 'drop';
    wk.handle = HANDLE_TICKS;
  }
}

function replan(w: World, wk: Worker) {
  const j = wk.job!;
  const target = j.phase === 'to_src' || j.phase === 'pickup' ? w.bufferList[j.src] : w.bufferList[j.dst];
  const [tx, ty] = bufTile(w, target);
  const p = pathTo(w, wk.x, wk.y, tx, ty);
  if (p === null) {
    if (!wk.cargo) { cancelBeforePickup(w, wk); return; }
    wk.blockedReason = `No route to ${target.key}`;
    return;
  }
  wk.path = p;
  wk.progress = 0;
  wk.blockedReason = null;
}

function finishHandle(w: World, wk: Worker, fx?: Fx[]) {
  const j = wk.job!;
  if (j.phase === 'pickup') {
    const src = w.bufferList[j.src];
    const dst = w.bufferList[j.dst];
    // Re-validate the destination at the moment of commitment. Cargo stays at source if rejected.
    if (!flowAllowedForCommitted(w, src, dst, j.item)) { cancelBeforePickup(w, wk); return; }
    add(src.stock, j.item, -j.qty);
    add(src.claimed, j.item, -j.qty);
    wk.cargo = { item: j.item, qty: j.qty };
    j.phase = 'to_dst';
    fx?.push({ t: 'pickup', worker: wk.id });
    const [tx, ty] = bufTile(w, dst);
    const p = pathTo(w, wk.x, wk.y, tx, ty);
    if (p === null) wk.blockedReason = 'No route to destination';
    else wk.path = p;
    wk.progress = 0;
  } else if (j.phase === 'drop') {
    const dst = w.bufferList[j.dst];
    dst.inbound -= j.qty;
    add(dst.stock, j.item, j.qty);
    wk.cargo = null;
    wk.job = null;
    w.stats.hauls++;
    fx?.push({ t: 'drop', worker: wk.id });
  }
}

/** At the moment of pickup, recheck rules that can change after assignment (pause, policy, floor, removal). */
function flowAllowedForCommitted(w: World, _src: Buffer, dst: Buffer, item: ItemId): boolean {
  const db = w.buildings[dst.building];
  if (!db || db.removing) return false;
  if (dst.role === 'input') return !db.paused && inputAccepts(w, db, item, true);
  if (dst.role === 'shipping') return jobIsForContract(w, item) || shipAllowed(w, item).ok;
  return true;
}

function jobIsForContract(w: World, item: ItemId) {
  return ITEMS[item].sellable && w.contracts.some((c) => c.state === 'active' && c.item === item && c.delivered < c.qty);
}

export function updateWaitAges(w: World) {
  for (const b of Object.values(w.bufferList)) {
    if (!isSource(w, b)) { b.waitSince = -1; continue; }
    let any = false;
    for (const k in b.stock) if (available(b, k as ItemId) > 0) { any = true; break; }
    if (!any) b.waitSince = -1;
    else if (b.waitSince < 0) b.waitSince = w.tick;
  }
}

