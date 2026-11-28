import { ITEMS, type ItemId } from './content';
import type { World } from './types';
import { get, total } from './world';

/** Returns a list of violated invariants. Empty means healthy. */
export function checkInvariants(w: World): string[] {
  const errs: string[] = [];
  const inbound = new Map<string, number>();
  const claimed = new Map<string, number>();
  const key = (b: string, i: ItemId) => `${b}|${i}`;
  for (const wk of w.workers) {
    const j = wk.job;
    if (!j) { if (wk.cargo) errs.push(`${wk.id} has cargo without a job`); continue; }
    inbound.set(j.dst, (inbound.get(j.dst) ?? 0) + j.qty);
    if (!wk.cargo) claimed.set(key(j.src, j.item), (claimed.get(key(j.src, j.item)) ?? 0) + j.qty);
    else if (wk.cargo.item !== j.item || wk.cargo.qty !== j.qty) errs.push(`${wk.id} cargo mismatch`);
    if (!w.bufferList[j.src] && !wk.cargo) errs.push(`${wk.id} job source missing`);
    if (!w.bufferList[j.dst]) errs.push(`${wk.id} job destination missing`);
  }
  for (const b of Object.values(w.buildings)) {
    if (b.cycle) for (const o of b.cycle.outputs) inbound.set(o.buffer, (inbound.get(o.buffer) ?? 0) + o.qty);
  }
  for (const c of Object.values(w.belts)) {
    for (const it of c.items) inbound.set(it.dstBuf, (inbound.get(it.dstBuf) ?? 0) + 1);
    for (let i = 1; i < c.items.length; i++) if (c.items[i].pos > c.items[i - 1].pos) errs.push(`${c.id} items out of order`);
    if (!w.buildings[c.src] || !w.buildings[c.dst]) errs.push(`${c.id} has a missing end`);
  }
  for (const t of w.trucks) {
    const pad = w.buildings[t.pad];
    if (!pad) { errs.push(`${t.id} targets a missing pad`); continue; }
    const pile = pad.buffers.pile;
    inbound.set(pile, (inbound.get(pile) ?? 0) + t.reserved);
  }
  for (const b of Object.values(w.bufferList)) {
    for (const k in b.stock) if ((b.stock[k as ItemId] ?? 0) < 0) errs.push(`${b.id} negative ${k}`);
    for (const k in b.claimed) {
      const c = b.claimed[k as ItemId] ?? 0;
      if (c < 0) errs.push(`${b.id} negative claim ${k}`);
      if (c > get(b.stock, k as ItemId)) errs.push(`${b.id} claims more ${k} than it holds`);
      if (c !== (claimed.get(key(b.id, k as ItemId)) ?? 0)) errs.push(`${b.id} phantom claim ${k}: ${c}`);
    }
    for (const [k, v] of claimed) if (k.startsWith(b.id + '|') && v !== get(b.claimed, k.split('|')[1] as ItemId)) errs.push(`${b.id} unrecorded claim ${k}`);
    if (b.inbound < 0) errs.push(`${b.id} negative inbound`);
    if (b.inbound !== (inbound.get(b.id) ?? 0)) errs.push(`${b.id} inbound ${b.inbound} != reservations ${inbound.get(b.id) ?? 0}`);
    if (total(b.stock) + b.inbound > b.capacity) errs.push(`${b.id} over capacity`);
  }
  // conservation per item
  for (const item of Object.keys(ITEMS) as ItemId[]) {
    let here = 0;
    for (const b of Object.values(w.bufferList)) here += get(b.stock, item);
    for (const wk of w.workers) if (wk.cargo?.item === item) here += wk.cargo.qty;
    for (const c of Object.values(w.belts)) for (const it of c.items) if (it.item === item) here++;
    const s = w.stats;
    const expect = get(s.received, item) + get(s.produced, item) - get(s.consumed, item) - get(s.sold, item) - get(s.disposed, item);
    if (here !== expect) errs.push(`conservation ${item}: ${here} present, ${expect} expected`);
  }
  if (w.cash !== w.stats.startCash + w.stats.net) errs.push('cash does not reconcile with ledger');
  for (const c of w.contracts) if (c.delivered > c.qty) errs.push(`${c.id} over-delivered`);
  return errs;
}
