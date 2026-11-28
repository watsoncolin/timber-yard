import {
  BUILDINGS, ITEMS, MAX_ACTIVE_CONTRACTS, PICKUP_COST, PICKUP_DELAY, STATION_UPGRADES, STATION_UPGRADE_MIN_CYCLES,
  TRUCKS, UPGRADES, WAGE_PER_DAY, DOCK_KINDS, hireCost, landCost, type BuildingKind, type TruckGrade, type UpgradeId,
} from './content';
import type { Command, Result, World } from './types';
import {
  addBuilding, addWorker, available, buf, buildingAt, day, DIRS, findKind, idx, inMap, isOwned, isWalkable,
  ledger, log, makeQuote, newId, quoteFor, serviceTile, total, get, isFixedDock,
} from './world';
import { distanceField } from './path';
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
function connectivityOk(w: World, blockX: number, blockY: number, extraService?: [number, number]): Result {
  const i = idx(w, blockX, blockY);
  const prev = w.tileBuilding[i];
  w.tileBuilding[i] = '__probe';
  w.mapVersion += 1000000; // isolate probe from the path cache
  try {
    const recv = findKind(w, 'receiving')[0];
    const [rx, ry] = serviceTile(recv);
    const f = distanceField(w, rx, ry);
    const reach = (x: number, y: number) => isWalkable(w, x, y) && f[idx(w, x, y)] >= 0;
    if (extraService && !reach(extraService[0], extraService[1])) return no('Its service tile would not be reachable from receiving');
    for (const b of Object.values(w.buildings)) {
      const [sx, sy] = serviceTile(b);
      if (!reach(sx, sy)) return no(`Would cut off access to the ${BUILDINGS[b.kind].name}`);
    }
    for (const wk of w.workers) {
      if (wk.x === blockX && wk.y === blockY) return no(`${wk.name} is standing there`);
      if (wk.path[0] && wk.path[0][0] === blockX && wk.path[0][1] === blockY) return no(`${wk.name} is walking through`);
    }
    return ok;
  } finally {
    w.tileBuilding[i] = prev;
    w.mapVersion -= 1000000;
  }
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
    const key = b.kind === 'scrapbay' ? 'store' : b.kind === 'sawmill' ? 'waste' : null;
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
      log(w, 'info', `Hired ${wk.name}. Payroll rises to ${money(w.workers.length * WAGE_PER_DAY)}/day.`);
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
      w.policies[c.item] = { mode: c.mode, floor: c.floor ?? w.policies[c.item].floor };
      return ok;
    }
    case 'accept': {
      const k = w.contracts.find((x) => x.id === c.id);
      if (!k || k.state !== 'offered') return no('Offer no longer available');
      if (w.contracts.filter((x) => x.state === 'active').length >= MAX_ACTIVE_CONTRACTS) return no(`At most ${MAX_ACTIVE_CONTRACTS} active contracts`);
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
      if (c.threshold !== undefined) w.standing.threshold = Math.max(0, Math.min(12, c.threshold));
      return ok;
    }
  }
}
