// Conveyors: a belt links one station's outputs to another station's inputs along a path of tiles.
// Loading an item takes it from the source and reserves space at the destination in the same step,
// so a belt follows the same ownership rules as a worker carrying cargo.
import { BELT_FEED_TICKS, BELT_SPACING, BELT_SPEED, BELT_TILE_COST, BUILDINGS, ITEMS, LOGS, SAW_KINDS, type ItemId } from './content';
import type { Belt, Buffer, Building, Fx, Result, World } from './types';
import { add, available, DIRS, idx, inMap, isOwned, ledger, log, newId, space } from './world';
import { flowAllowed, logConsumers } from './rules';
import { isSource } from './dispatch';

const no = (reason: string): Result => ({ ok: false, reason });

// Belts run over any owned tile without a building, crossing or sharing tiles with other belts.
const freeForBelt = (w: World, x: number, y: number) => inMap(w, x, y) && isOwned(w, x, y) && !w.tileBuilding[idx(w, x, y)];

function adjacentFree(w: World, b: Building): [number, number][] {
  return DIRS.map(([dx, dy]) => [b.x + dx, b.y + dy] as [number, number]).filter(([x, y]) => freeForBelt(w, x, y));
}

/** Items the belt could carry: source buffers that a worker could also take from, into destination buffers. */
export function beltFlows(w: World, src: Building, dst: Building): { from: Buffer; to: Buffer; items: ItemId[] }[] {
  const out: { from: Buffer; to: Buffer; items: ItemId[] }[] = [];
  for (const fid of Object.values(src.buffers)) {
    const from = w.bufferList[fid];
    if (!isSource(w, from)) continue;
    const fromDef = BUILDINGS[src.kind].buffers.find((d) => d.key === from.key)!;
    for (const tid of Object.values(dst.buffers)) {
      const to = w.bufferList[tid];
      const toDef = BUILDINGS[dst.kind].buffers.find((d) => d.key === to.key)!;
      if (to.role === 'receiving' || to.role === 'output') continue;
      const items = fromDef.accepts.filter((i) => toDef.accepts.includes(i));
      if (items.length) out.push({ from, to, items });
    }
  }
  return out;
}

/** Shortest belt path from a free tile next to the source to a free tile next to the destination. */
export function planBelt(w: World, srcId: string, dstId: string): { tiles: [number, number][]; cost: number } | { reason: string } {
  const src = w.buildings[srcId], dst = w.buildings[dstId];
  if (!src || !dst) return { reason: 'Pick two stations' };
  if (srcId === dstId) return { reason: 'Pick a different station to deliver to' };
  if (!beltFlows(w, src, dst).length) return { reason: `A ${BUILDINGS[src.kind].name.toLowerCase()} has nothing a ${BUILDINGS[dst.kind].name.toLowerCase()} can use` };
  if (Object.values(w.belts).some((b) => b.src === srcId && b.dst === dstId)) return { reason: 'These two are already connected' };
  const starts = adjacentFree(w, src);
  const goals = new Set(adjacentFree(w, dst).map(([x, y]) => idx(w, x, y)));
  if (!starts.length) return { reason: `No free tile next to the ${BUILDINGS[src.kind].name.toLowerCase()}` };
  if (!goals.size) return { reason: `No free tile next to the ${BUILDINGS[dst.kind].name.toLowerCase()}` };
  const prev = new Int32Array(w.w * w.h).fill(-2);
  const q: number[] = [];
  for (const [x, y] of starts) { prev[idx(w, x, y)] = -1; q.push(x, y); }
  let hit = -1;
  for (let k = 0; k < q.length && hit < 0; k += 2) {
    const x = q[k], y = q[k + 1];
    if (goals.has(idx(w, x, y))) { hit = idx(w, x, y); break; }
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!freeForBelt(w, nx, ny) || prev[idx(w, nx, ny)] !== -2) continue;
      prev[idx(w, nx, ny)] = idx(w, x, y);
      q.push(nx, ny);
    }
  }
  if (hit < 0) return { reason: 'No path of owned tiles without buildings between them' };
  const tiles: [number, number][] = [];
  for (let i = hit; i !== -1; i = prev[i]) tiles.push([i % w.w, Math.floor(i / w.w)]);
  tiles.reverse();
  return { tiles, cost: tiles.length * BELT_TILE_COST };
}

export function canBuildBelt(w: World, srcId: string, dstId: string): Result {
  if (!w.upgrades.includes('conveyors')) return no('Requires the Conveyors upgrade');
  const p = planBelt(w, srcId, dstId);
  if ('reason' in p) return no(p.reason);
  if (w.cash < 0) return no('Cash is negative. Sales and contracts will recover it.');
  if (w.cash < p.cost) return no(`Need ${'$' + p.cost / 100} for ${p.tiles.length} tiles`);
  return { ok: true };
}

export function buildBelt(w: World, srcId: string, dstId: string): Belt {
  const p = planBelt(w, srcId, dstId) as { tiles: [number, number][]; cost: number };
  const b: Belt = { id: newId(w, 'c'), src: srcId, dst: dstId, tiles: p.tiles, items: [], nextFeed: w.tick, carried: 0, cost: p.cost };
  w.belts[b.id] = b;
  for (const [x, y] of p.tiles) w.beltTile[idx(w, x, y)]++;
  ledger(w, -p.cost, 'build', `Conveyor (${p.tiles.length} tiles)`);
  log(w, 'build', `Built a ${p.tiles.length}-tile conveyor from the ${BUILDINGS[w.buildings[srcId].kind].name.toLowerCase()} to the ${BUILDINGS[w.buildings[dstId].kind].name.toLowerCase()}.`);
  return b;
}

/** Remove a belt. Anything riding it already holds space at the destination, so it is delivered now. */
export function removeBelt(w: World, id: string, refund = true) {
  const b = w.belts[id];
  if (!b) return;
  for (const it of b.items) {
    const to = w.bufferList[it.dstBuf];
    to.inbound--;
    add(to.stock, it.item, 1);
  }
  for (const [x, y] of b.tiles) w.beltTile[idx(w, x, y)]--;
  delete w.belts[id];
  if (refund) ledger(w, Math.floor(b.cost / 2), 'refund', 'Conveyor removed');
}

export const beltsOf = (w: World, buildingId: string) => Object.values(w.belts).filter((b) => b.src === buildingId || b.dst === buildingId);
export const beltLength = (b: Belt) => b.tiles.length * 1000;

/** Pick the next item to load: respects routing rules, the sorter, and destination space. */
function nextLoad(w: World, b: Belt): { from: Buffer; to: Buffer; item: ItemId } | null {
  const src = w.buildings[b.src], dst = w.buildings[b.dst];
  const lc = w.upgrades.includes('sorter') ? logConsumers(w) : null;
  let best: { from: Buffer; to: Buffer; item: ItemId; score: number } | null = null;
  for (const f of beltFlows(w, src, dst)) {
    if (space(f.to) <= 0) continue;
    for (const item of f.items) {
      if (available(f.from, item) <= 0 || !flowAllowed(w, f.from, f.to, item)) continue;
      let score = available(f.from, item);
      if (lc && LOGS.includes(item)) {
        if (item === 'straight_log' && !SAW_KINDS.includes(dst.kind) && lc.saws > 0) score -= 1000;
        if (item === 'crooked_log' && SAW_KINDS.includes(dst.kind) && lc.others > 0) score -= 1000;
      }
      if (!best || score > best.score) best = { from: f.from, to: f.to, item, score };
    }
  }
  if (!best) return null;
  // with a sorter, don't send the wrong grade down a belt while the right grade is merely late
  if (lc && best.score < 0) return null;
  return best;
}

export function stepBelts(w: World, fx?: Fx[]) {
  for (const b of Object.values(w.belts)) {
    const len = beltLength(b);
    // move: the front item delivers when it reaches the end; others queue behind with spacing
    for (let i = 0; i < b.items.length; i++) {
      const it = b.items[i];
      const limit = i === 0 ? len : b.items[i - 1].pos - BELT_SPACING;
      it.pos = Math.min(limit, it.pos + BELT_SPEED);
    }
    while (b.items.length && b.items[0].pos >= len) {
      const it = b.items.shift()!;
      const to = w.bufferList[it.dstBuf];
      to.inbound--;
      add(to.stock, it.item, 1);
      b.carried++;
      fx?.push({ t: 'drop', worker: b.id });
    }
    // load
    if (w.tick < b.nextFeed) continue;
    const last = b.items[b.items.length - 1];
    if (last && last.pos < BELT_SPACING) continue;
    const l = nextLoad(w, b);
    if (!l) continue;
    add(l.from.stock, l.item, -1);
    l.to.inbound++;
    b.items.push({ item: l.item, dstBuf: l.to.id, pos: 0 });
    b.nextFeed = w.tick + BELT_FEED_TICKS;
  }
}

export function describeBelt(w: World, b: Belt) {
  const src = w.buildings[b.src], dst = w.buildings[b.dst];
  const items = [...new Set(beltFlows(w, src, dst).flatMap((f) => f.items))];
  return { from: BUILDINGS[src.kind].name, to: BUILDINGS[dst.kind].name, carries: items.map((i) => ITEMS[i].plural) };
}
