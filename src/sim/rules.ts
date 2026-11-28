import { BUILDINGS, ITEMS, type ItemId, type SellableId } from './content';
import type { Buffer, Building, World } from './types';
import { buf, findKind, get } from './world';
import { spotPrice } from './market';

const isSellable = (i: ItemId): i is SellableId => ITEMS[i].sellable;

/** Units still owed to active contracts after counting what is staged or on its way to the dock. */
export function contractNeed(w: World, item: ItemId): number {
  if (!isSellable(item)) return 0;
  let need = 0;
  for (const c of w.contracts) if (c.state === 'active' && c.item === item) need += c.qty - c.delivered;
  if (need <= 0) return 0;
  for (const s of findKind(w, 'shipping')) {
    const st = buf(w, s, 'stage')!;
    need -= get(st.stock, item);
  }
  for (const wk of w.workers) {
    if (!wk.job || wk.job.item !== item) continue;
    const d = w.bufferList[wk.job.dst];
    if (d && d.role === 'shipping') need -= wk.job.qty;
  }
  return Math.max(0, need);
}

/** Whether a recipe at this building may consume this item (feed mode, policy, contract protection). */
export function inputAccepts(w: World, b: Building, item: ItemId): boolean {
  const def = BUILDINGS[b.kind];
  const ib = def.buffers.find((d) => d.key === 'in');
  if (!ib || !ib.accepts.includes(item)) return false;
  if (b.kind === 'grinder') {
    if (b.feed === 'offcuts' && item !== 'offcut') return false;
    if (b.feed === 'logs' && item !== 'crooked_log') return false;
  }
  if (isSellable(item)) {
    const p = w.policies[item];
    if (p.mode === 'sell') return false;
    if (contractNeed(w, item) > 0) return false; // stock reserve protects the contract
  }
  return true;
}

export type ShipVerdict = { ok: true; contract: boolean } | { ok: false; reason: string };

/** Whether this item may be sent to the dock now. */
export function shipAllowed(w: World, item: ItemId): ShipVerdict {
  if (!isSellable(item)) return { ok: false, reason: `${ITEMS[item].plural} can't be sold` };
  if (contractNeed(w, item) > 0) return { ok: true, contract: true };
  const p = w.policies[item];
  if (p.mode === 'recipe') return { ok: false, reason: `${cap(ITEMS[item].plural)} are held for recipes` };
  if (p.mode === 'floor') {
    const sp = spotPrice(w, item).price;
    if (sp < p.floor) return { ok: false, reason: `${cap(ITEMS[item].plural)} held: price below floor` };
  }
  return { ok: true, contract: false };
}

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Can src -> dst carry this item at all (ignoring capacity and distance)? */
export function flowAllowed(w: World, src: Buffer, dst: Buffer, item: ItemId): boolean {
  if (src.building === dst.building) return false;
  const sb = w.buildings[src.building];
  const db = w.buildings[dst.building];
  if (!sb || !db || db.removing) return false;
  const dDef = BUILDINGS[db.kind].buffers.find((d) => d.key === dst.key)!;
  if (!dDef.accepts.includes(item)) return false;

  // Anything on a station being removed is evacuated: logs can go to another pad, goods to storage.
  const srcRole = sb.removing && src.role !== 'shipping' ? 'evac' : src.role === 'input' ? null : src.role;
  if (!srcRole || srcRole === 'shipping') return false;

  switch (dst.role) {
    case 'input':
      if (db.paused) return false;
      return inputAccepts(w, db, item);
    case 'shipping':
      if (srcRole === 'receiving') return false;
      return shipAllowed(w, item).ok;
    case 'store':
      return srcRole === 'output' || srcRole === 'evac';
    case 'receiving':
      return srcRole === 'evac'; // logs evacuated from a machine go back on the pile
    default:
      return false;
  }
}

/** Is a building currently a consumer of logs (for sorter routing)? */
export function logConsumers(w: World) {
  let saws = 0, others = 0;
  for (const b of Object.values(w.buildings)) {
    if (b.removing || b.paused) continue;
    if (b.kind === 'sawmill') saws++;
    else if (b.kind === 'splitter' || (b.kind === 'grinder' && b.feed !== 'offcuts')) others++;
  }
  return { saws, others };
}
