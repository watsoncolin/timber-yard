import {
  BUILDINGS, ITEMS, MAX_ACTIVE_CONTRACTS, PICKUP_COST, PICKUP_DELAY, STATION_UPGRADES, STATION_UPGRADE_MIN_CYCLES,
  TRUCKS, UPGRADES, payrollFor, DOCK_KINDS, SAW_KINDS, MOVE_COST, UNDO_TICKS, hireCost, landCost, type BuildingKind, type TruckGrade, type UpgradeId,
} from './content';
import type { Command, Result, World } from './types';
import {
  addBuilding, addWorker, available, buf, buildingAt, day, DIRS, findKind, idx, inMap, isOwned, isWalkable,
  ledger, log, makeQuote, newId, quoteFor, serviceTile, total, get, isFixedDock,
} from './world';
import { pathTo } from './path';
import { beltsOf, buildBelt, canBuildBelt, removeBelt } from './belts';
import { buyerName } from './market';
import { money, pickPad, maxPadSpace, pads } from './logistics';
import { milestoneProgress } from './campaign';

const ok: Result = { ok: true };
const no = (reason: string): Result => ({ ok: false, reason });

export function canAfford(w: World, cost: number): Result {
  if (w.cash < 0) return no('Cash is negative. Sales and contracts will recover it.');
  if (w.cash < cost) return no(`Need ${money(cost)} (have ${money(w.cash)})`);
  return ok;
}

/** All service tiles and worker positions must remain connected to the receiving pad. */
function connectivityOk(w: World, blockX: number, blockY: number, extraService?: [number, number], vacate?: string): Result {
  // A "what if" probe: the tile at (blockX, blockY) becomes solid and, for a move, the station's old tile opens up.
  // It runs its own uncached search; the shared path cache is keyed by map version and must only ever see the real map.
  const moving = vacate ? w.buildings[vacate] : null;
  const blocked = idx(w, blockX, blockY);
  const opened = moving ? idx(w, moving.x, moving.y) : -1;
  const walk = (x: number, y: number) => {
    if (!isOwned(w, x, y)) return false;
    const i = idx(w, x, y);
    if (i === blocked) return false;
    return i === opened || !w.tileBuilding[i];
  };
  const recv = findKind(w, 'receiving')[0];
  const [rx, ry] = serviceTile(recv);
  const seen = new Uint8Array(w.w * w.h);
  if (walk(rx, ry)) {
    const q = [rx, ry];
    seen[idx(w, rx, ry)] = 1;
    for (let k = 0; k < q.length; k += 2) {
      for (const [dx, dy] of DIRS) {
        const nx = q[k] + dx, ny = q[k + 1] + dy;
        if (!walk(nx, ny) || seen[idx(w, nx, ny)]) continue;
        seen[idx(w, nx, ny)] = 1;
        q.push(nx, ny);
      }
    }
  }
  const reach = (x: number, y: number) => inMap(w, x, y) && walk(x, y) && seen[idx(w, x, y)] === 1;
  if (extraService && !reach(extraService[0], extraService[1])) return no('Its service tile would not be reachable from the log pad');
  for (const b of Object.values(w.buildings)) {
    if (b.id === vacate) continue;
    const [sx, sy] = serviceTile(b);
    if (!reach(sx, sy)) return no(`Would cut off access to the ${BUILDINGS[b.kind].name}`);
  }
  for (const wk of w.workers) {
    if (wk.x === blockX && wk.y === blockY) return no(`${wk.name} is standing there`);
    if (wk.path[0] && wk.path[0][0] === blockX && wk.path[0][1] === blockY) return no(`${wk.name} is walking through`);
  }
  return ok;
}

export function chapterUnlocked(w: World, kind: BuildingKind) {
  return BUILDINGS[kind].chapter <= w.chapter;
}

export function canPlace(w: World, kind: BuildingKind, x: number, y: number, rot: number): Result {
  const def = BUILDINGS[kind];
  if (!def.buildable) return no('Not buildable');
  if (!chapterUnlocked(w, kind)) return no(`Unlocks in chapter ${def.chapter}`);
  if (!inMap(w, x, y)) return no('Outside the yard');
  if (!isOwned(w, x, y)) return no(`You don't own this plot. Buy it for ${money(landCost(w.landBought))}`);
  if (buildingAt(w, x, y)) return no('Tile is occupied');
  if (w.beltTile[idx(w, x, y)]) return no('A conveyor runs here. Remove it first.');
  if (DOCK_KINDS.includes(kind)) {
    if (y !== 0) return no('Docks need road frontage: place on the front row, next to the road');
    if (rot !== 0) return no('Docks face the road, with the service side toward the yard');
  }
  const [sx, sy] = serviceTile({ x, y, rot });
  if (!isWalkable(w, sx, sy)) return no('Needs a clear, owned service tile in front. Press R to rotate.');
  const c = connectivityOk(w, x, y, [sx, sy]);
  if (!c.ok) return c;
  return canAfford(w, def.cost);
}

/** Pick the first rotation that works, preferring the requested one. */
export function bestRotation(w: World, kind: BuildingKind, x: number, y: number, pref: number): number {
  for (let k = 0; k < 4; k++) {
    const r = (pref + k) % 4;
    const [sx, sy] = serviceTile({ x, y, rot: r });
    if (isWalkable(w, sx, sy) && canPlace(w, kind, x, y, r).ok) return r;
  }
  return pref;
}

/** Where a station can be moved to. Same rules as placing, minus chapter and price, plus a flat crane fee. */
export function canMove(w: World, id: string, x: number, y: number, rot: number): Result {
  const b = w.buildings[id];
  if (!b) return no('No such station');
  if (isFixedDock(b)) return no('The starting pad and dock are part of the lot');
  if (b.removing) return no('Being removed');
  if (b.x === x && b.y === y && b.rot === rot) return no('Already here');
  if (!inMap(w, x, y)) return no('Outside the yard');
  if (!isOwned(w, x, y)) return no(`You don't own this plot. Buy it for ${money(landCost(w.landBought))}`);
  const other = buildingAt(w, x, y);
  if (other && other.id !== id) return no('Tile is occupied');
  if (beltsOf(w, id).length) return no('Conveyors are attached. Remove them first.');
  if (w.beltTile[idx(w, x, y)]) return no('A conveyor runs here');
  if (DOCK_KINDS.includes(b.kind) && (y !== 0 || rot !== 0)) return no('Docks need road frontage: front row, facing the yard');
  const [sx, sy] = serviceTile({ x, y, rot });
  const own = sx === b.x && sy === b.y; // service tile on the spot it is leaving is fine
  if (!own && !isWalkable(w, sx, sy)) return no('Needs a clear, owned service tile in front. Press R to rotate.');
  if (own && !isOwned(w, sx, sy)) return no('Needs an owned service tile');
  const c = connectivityOk(w, x, y, [sx, sy], id);
  if (!c.ok) return c;
  return canAfford(w, MOVE_COST);
}

export function bestMoveRotation(w: World, id: string, x: number, y: number, pref: number): number {
  for (let k = 0; k < 4; k++) { const r = (pref + k) % 4; if (canMove(w, id, x, y, r).ok) return r; }
  return pref;
}

/** Undo is available for a few seconds after placing, while nothing has touched the station. */
export function canUndo(w: World, id: string): Result {
  const b = w.buildings[id];
  if (!b || b.placedTick === undefined || b.cost === 0) return no('Nothing to undo');
  if (w.tick - b.placedTick > UNDO_TICKS) return no('Too late to undo. Remove it instead.');
  if (b.cycle || b.cycles > 0 || b.upgrades.length || beltsOf(w, id).length) return no('Already in use');
  for (const bid of Object.values(b.buffers)) {
    const x = w.bufferList[bid];
    if (total(x.stock) || x.inbound || total(x.claimed)) return no('Already in use');
  }
  return ok;
}

export function canFire(w: World, id: string): Result {
  const wk = w.workers.find((k) => k.id === id);
  if (!wk) return no('No such worker');
  if (wk.leaving) return no('Already leaving');
  if (w.workers.filter((k) => !k.leaving).length <= 1) return no('You need at least one worker');
  return ok;
}

export function canBuyLand(w: World, x: number, y: number): Result {
  if (!inMap(w, x, y)) return no('Outside the map');
  if (isOwned(w, x, y)) return no('Already yours');
  if (!DIRS.some(([dx, dy]) => isOwned(w, x + dx, y + dy))) return no('Land must touch your yard');
  return canAfford(w, landCost(w.landBought));
}

export function canOrder(w: World, grade: TruckGrade): Result {
  const q = quoteFor(w, grade);
  const n = q.straight + q.crooked;
  if (grade === 'salvage') {
    if (w.salvageDay === day(w)) return no('One salvage load per day');
    if (w.cash >= TRUCKS.mixed.price) return no('Salvage is for when you cannot afford a truck');
    if (logsInYard(w) > 0 || w.trucks.length > 0) return no('You still have logs to work');
  } else {
    const a = canAfford(w, q.price);
    if (!a.ok) return a;
  }
  if (!pickPad(w, n)) return no(`No log pad has ${n} free spaces (best has ${maxPadSpace(w)}). Use logs or build another log pad.`);
  return ok;
}

export function logsInYard(w: World) {
  let n = 0;
  for (const b of Object.values(w.bufferList)) n += get(b.stock, 'straight_log') + get(b.stock, 'crooked_log');
  for (const wk of w.workers) if (wk.cargo && (wk.cargo.item === 'straight_log' || wk.cargo.item === 'crooked_log')) n += wk.cargo.qty;
  return n;
}

export function orderTruck(w: World, grade: TruckGrade, auto = false): Result {
  const r = canOrder(w, grade);
  if (!r.ok) return r;
  const q = quoteFor(w, grade);
  const n = q.straight + q.crooked;
  const pad = pickPad(w, n)!;
  pad.inbound += n;
  w.trucks.push({
    id: newId(w, 't'), grade, logs: { straight_log: q.straight, crooked_log: q.crooked },
    arriveTick: w.tick + q.eta, state: 'enroute', timer: 0, reserved: n, pad: pad.building,
  });
  if (q.price > 0) ledger(w, -q.price, 'truck', `${TRUCKS[grade].name}${auto ? ' (standing order)' : ''}`);
  if (grade === 'salvage') w.salvageDay = day(w);
  else w.quotes[grade] = makeQuote(w, grade);
  if (!auto) log(w, 'order', `Ordered ${TRUCKS[grade].name.toLowerCase()} (${q.straight} straight, ${q.crooked} crooked). ETA ${Math.round(q.eta / 20)}s.`);
  return ok;
}

export function canHire(w: World): Result {
  return canAfford(w, hireCost(w.workers.length));
}

export function canUpgrade(w: World, id: UpgradeId): Result {
  const u = UPGRADES.find((k) => k.id === id)!;
  if (w.upgrades.includes(id)) return no('Installed');
  if (u.prereq && !w.upgrades.includes(u.prereq)) return no(`Requires ${UPGRADES.find((k) => k.id === u.prereq)!.name}`);
  const m = milestoneProgress(w, u.milestone.stat);
  if (m < u.milestone.target) return no(`Milestone: ${Math.floor(m)}/${u.milestone.target} ${u.milestone.label}`);
  return canAfford(w, u.cost);
}

export function canStationUpgrade(w: World, id: string, up: keyof typeof STATION_UPGRADES): Result {
  const b = w.buildings[id];
  if (!b) return no('No such station');
  if (!BUILDINGS[b.kind].stationUpgrades.includes(up)) return no('Not available here');
  if (b.upgrades.includes(up)) return no('Installed');
  if (b.cycles < STATION_UPGRADE_MIN_CYCLES) return no(`After ${STATION_UPGRADE_MIN_CYCLES} cycles (${b.cycles}/${STATION_UPGRADE_MIN_CYCLES})`);
  return canAfford(w, STATION_UPGRADES[up].cost);
}

export function canPickup(w: World): Result {
  if (w.pickup) return no('A pickup is already booked');
  let n = 0;
  for (const b of Object.values(w.buildings)) {
    const key = b.kind === 'scrapbay' ? 'store' : SAW_KINDS.includes(b.kind) ? 'waste' : null;
    if (key) n += available(buf(w, b, key)!, 'offcut');
  }
  if (n === 0) return no('No offcuts waiting in saw bins or scrap bays');
  return canAfford(w, PICKUP_COST);
}

export function canRemove(w: World, id: string): Result {
  const b = w.buildings[id];
  if (!b) return no('No such building');
  if (isFixedDock(b)) return no('The starting pad and dock are part of the lot');
  if (b.removing) return no('Already being cleared');
  return ok;
}

export function canRotate(w: World, id: string): Result {
  const b = w.buildings[id];
  if (!b || !BUILDINGS[b.kind].buildable) return no('Cannot rotate');
  if (DOCK_KINDS.includes(b.kind)) return no('Docks always face the road');
  const busy = Object.values(b.buffers).some((bid) => {
    const x = w.bufferList[bid];
    return x.inbound > 0 || total(x.claimed) > 0;
  });
  if (busy) return no('Workers have reservations here. Pause it first or wait.');
  const nr = nextRotation(w, b.x, b.y, b.rot);
  if (nr === null) return no('No other side has a clear service tile');
  return ok;
}

function nextRotation(w: World, x: number, y: number, rot: number): number | null {
  for (let k = 1; k < 4; k++) {
    const r = (rot + k) % 4;
    const [sx, sy] = serviceTile({ x, y, rot: r });
    if (!isWalkable(w, sx, sy)) continue;
    const c = connectivityOk(w, x, y, [sx, sy]);
    if (c.ok) return r;
  }
  return null;
}

/** Apply a command. Every command is validated; failures change nothing. */
export function apply(w: World, c: Command): Result {
  switch (c.t) {
    case 'place': {
      const r = canPlace(w, c.kind, c.x, c.y, c.rot);
      if (!r.ok) return r;
      const def = BUILDINGS[c.kind];
      ledger(w, -def.cost, 'build', def.name);
      addBuilding(w, c.kind, c.x, c.y, c.rot, def.cost);
      log(w, 'build', `Built ${def.name.toLowerCase()} for ${money(def.cost)}.`);
      return ok;
    }
    case 'remove': {
      const r = canRemove(w, c.id);
      if (!r.ok) return r;
      const b = w.buildings[c.id];
      b.removing = true;
      log(w, 'build', `Clearing ${BUILDINGS[b.kind].name.toLowerCase()}: workers will move its stock out first.`);
      return ok;
    }
    case 'undo': {
      const r = canUndo(w, c.id);
      if (!r.ok) return r;
      const b = w.buildings[c.id];
      for (const bid of Object.values(b.buffers)) delete w.bufferList[bid];
      delete w.buildings[b.id];
      delete w.vans[b.id];
      w.tileBuilding[idx(w, b.x, b.y)] = null;
      w.mapVersion++;
      ledger(w, b.cost, 'refund', `Undid ${BUILDINGS[b.kind].name}`);
      log(w, 'build', `Undid ${BUILDINGS[b.kind].name.toLowerCase()}. Refunded ${money(b.cost)}.`);
      return ok;
    }
    case 'move': {
      const r = canMove(w, c.id, c.x, c.y, c.rot);
      if (!r.ok) return r;
      const b = w.buildings[c.id];
      ledger(w, -MOVE_COST, 'build', `Moved ${BUILDINGS[b.kind].name}`);
      // One transaction: footprint, stock, running cycle and reservations all move together.
      w.tileBuilding[idx(w, b.x, b.y)] = null;
      b.x = c.x; b.y = c.y; b.rot = c.rot;
      w.tileBuilding[idx(w, b.x, b.y)] = b.id;
      w.mapVersion++;
      // Workers headed here re-route to the new service tile.
      const mine = new Set(Object.values(b.buffers));
      for (const wk of w.workers) {
        const j = wk.job;
        if (!j) continue;
        const target = j.phase === 'to_src' || j.phase === 'pickup' ? j.src : j.dst;
        if (!mine.has(target)) continue;
        const [tx, ty] = serviceTile(b);
        if (j.phase === 'pickup' || j.phase === 'drop') { wk.handle = 0; j.phase = j.phase === 'pickup' ? 'to_src' : 'to_dst'; }
        wk.path = pathTo(w, wk.x, wk.y, tx, ty) ?? [];
        wk.progress = 0;
      }
      log(w, 'build', `Moved ${BUILDINGS[b.kind].name.toLowerCase()} for ${money(MOVE_COST)}. Its stock and jobs moved with it.`);
      return ok;
    }
    case 'fire': {
      const r = canFire(w, c.id);
      if (!r.ok) return r;
      const wk = w.workers.find((k) => k.id === c.id)!;
      wk.leaving = true;
      log(w, 'info', `${wk.name} will finish ${wk.cargo ? 'this haul' : 'up'} and leave. Payroll drops to ${money(payrollFor(w.workers.length - 1))}/day.`);
      return ok;
    }
    case 'belt': {
      const r = canBuildBelt(w, c.src, c.dst);
      if (!r.ok) return r;
      buildBelt(w, c.src, c.dst);
      return ok;
    }
    case 'removeBelt': {
      if (!w.belts[c.id]) return no('No such conveyor');
      removeBelt(w, c.id);
      log(w, 'build', 'Conveyor removed. Items on it were delivered.');
      return ok;
    }
    case 'cancelRemove': {
      const b = w.buildings[c.id];
      if (!b || !b.removing) return no('Not being removed');
      b.removing = false;
      return ok;
    }
    case 'rotate': {
      const r = canRotate(w, c.id);
      if (!r.ok) return r;
      const b = w.buildings[c.id];
      b.rot = nextRotation(w, b.x, b.y, b.rot)!;
      w.mapVersion++;
      return ok;
    }
    case 'buyLand': {
      const r = canBuyLand(w, c.x, c.y);
      if (!r.ok) return r;
      const cost = landCost(w.landBought);
      ledger(w, -cost, 'land', `Plot ${c.x},${c.y}`);
      w.owned[idx(w, c.x, c.y)] = 1;
      w.landBought++;
      w.mapVersion++;
      return ok;
    }
    case 'orderTruck':
      return orderTruck(w, c.grade);
    case 'hire': {
      const r = canHire(w);
      if (!r.ok) return r;
      const cost = hireCost(w.workers.length);
      ledger(w, -cost, 'hire', 'New worker');
      const wk = addWorker(w);
      log(w, 'info', `Hired ${wk.name}. Payroll rises to ${money(payrollFor(w.workers.length))}/day.`);
      return ok;
    }
    case 'priority': {
      const b = w.buildings[c.id];
      if (!b) return no('No such building');
      b.priority = c.on;
      return ok;
    }
    case 'pause': {
      const b = w.buildings[c.id];
      if (!b) return no('No such building');
      b.paused = c.on;
      return ok;
    }
    case 'feed': {
      const b = w.buildings[c.id];
      if (!b || !BUILDINGS[b.kind].feedModes?.includes(c.feed)) return no('Not available');
      b.feed = c.feed;
      return ok;
    }
    case 'policy': {
      if (!ITEMS[c.item]?.sellable) return no('Not a product');
      w.policies[c.item] = { ...w.policies[c.item], mode: c.mode, floor: c.floor ?? w.policies[c.item].floor };
      return ok;
    }
    case 'recipeShare': {
      if (!ITEMS[c.item]?.sellable) return no('Not a product');
      const share = Math.max(0, Math.min(1, c.share));
      w.policies[c.item] = { ...w.policies[c.item], recipeShare: share };
      return ok;
    }
    case 'accept': {
      const k = w.contracts.find((x) => x.id === c.id);
      if (!k || k.state !== 'offered') return no('Offer no longer available');
      if (w.contracts.filter((x) => x.state === 'active').length >= MAX_ACTIVE_CONTRACTS) return no(`At most ${MAX_ACTIVE_CONTRACTS} active contracts`);
      // a fresh split tally for each contract period
      if (!w.contracts.some((x) => x.state === 'active' && x.item === k.item)) w.shareCounts[k.item] = { recipe: 0, contract: 0 };
      k.state = 'active';
      log(w, 'contract', `Accepted: ${k.qty} ${ITEMS[k.item].plural} for ${buyerName(k.buyer)} by end of day ${k.deadlineDay}.`);
      return ok;
    }
    case 'upgrade': {
      const r = canUpgrade(w, c.id);
      if (!r.ok) return r;
      const u = UPGRADES.find((k) => k.id === c.id)!;
      ledger(w, -u.cost, 'upgrade', u.name);
      w.upgrades.push(c.id);
      w.stats.upgradesBought++;
      if (c.id === 'freight') for (const s of findKind(w, 'shipping')) buf(w, s, 'stage')!.capacity = 10;
      if (c.id === 'yard') for (const p of pads(w)) p.capacity = Math.max(p.capacity, 18);
      if (c.id === 'standing') w.standing.enabled = true;
      log(w, 'build', `Installed ${u.name}.`);
      return ok;
    }
    case 'stationUpgrade': {
      const r = canStationUpgrade(w, c.id, c.upgrade);
      if (!r.ok) return r;
      const b = w.buildings[c.id];
      const u = STATION_UPGRADES[c.upgrade];
      ledger(w, -u.cost, 'upgrade', `${BUILDINGS[b.kind].name}: ${u.name}`);
      b.upgrades.push(c.upgrade);
      w.stats.upgradesBought++;
      const grow = (key: string, n: number) => { const x = buf(w, b, key); if (x) x.capacity += n; };
      if (c.upgrade === 'hopper') grow('in', 3);
      if (c.upgrade === 'rack') grow('out', 3);
      if (c.upgrade === 'wastebin') grow('waste', 4);
      log(w, 'build', `${BUILDINGS[b.kind].name}: ${u.name} installed.`);
      return ok;
    }
    case 'pickup': {
      const r = canPickup(w);
      if (!r.ok) return r;
      ledger(w, -PICKUP_COST, 'pickup', 'Waste pickup');
      w.pickup = { arriveTick: w.tick + PICKUP_DELAY };
      log(w, 'pickup', `Waste pickup booked for ${money(PICKUP_COST)}. Arrives in ${PICKUP_DELAY / 20}s.`);
      return ok;
    }
    case 'standing': {
      if (!w.upgrades.includes('standing')) return no('Requires Standing orders');
      w.standing.enabled = c.enabled;
      if (c.grade) w.standing.grade = c.grade;
      if (c.threshold !== undefined) w.standing.threshold = Math.max(0, Math.min(pads(w).reduce((a, p) => a + p.capacity, 0), c.threshold));
      return ok;
    }
  }
}
