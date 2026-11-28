import {
  BUILDINGS, DAY_TICKS, START_CASH, VAN_INTERVAL, MAP_W, MAP_H, SELLABLE, WORKER_NAMES, TRUCKS, sec, TPS,
  type BuildingKind, type ItemId, type SellableId, type TruckGrade,
} from './content';
import type { Buffer, Building, Counts, DayStats, LedgerEntry, LogEvent, TruckQuote, UtilWindow, Worker, World } from './types';
import { mixSeed, rand, randInt } from './rng';
import { addContract, rollMarket } from './market';

export const SCHEMA = 5;

export const DIRS: [number, number][] = [[0, 1], [-1, 0], [0, -1], [1, 0]];

export const day = (w: World) => Math.floor(w.tick / DAY_TICKS) + 1;
export const dayTick = (w: World) => w.tick % DAY_TICKS;
export const ticksToDayEnd = (w: World) => DAY_TICKS - (w.tick % DAY_TICKS);

export const idx = (w: World, x: number, y: number) => y * w.w + x;
export const inMap = (w: World, x: number, y: number) => x >= 0 && y >= 0 && x < w.w && y < w.h;
export const isOwned = (w: World, x: number, y: number) => inMap(w, x, y) && w.owned[idx(w, x, y)] === 1;
export const buildingAt = (w: World, x: number, y: number): Building | null => {
  if (!inMap(w, x, y)) return null;
  const id = w.tileBuilding[idx(w, x, y)];
  return id ? w.buildings[id] : null;
};
export const isWalkable = (w: World, x: number, y: number) => isOwned(w, x, y) && !w.tileBuilding[idx(w, x, y)];

export function serviceTile(b: { x: number; y: number; rot: number }): [number, number] {
  const [dx, dy] = DIRS[b.rot];
  return [b.x + dx, b.y + dy];
}

// ---------- counts ----------
export const get = (c: Counts, i: ItemId) => c[i] ?? 0;
export function add(c: Counts, i: ItemId, n: number) {
  const v = (c[i] ?? 0) + n;
  if (v === 0) delete c[i];
  else c[i] = v;
}
export function total(c: Counts) {
  let s = 0;
  for (const k in c) s += c[k as ItemId] ?? 0;
  return s;
}
export const space = (b: Buffer) => b.capacity - total(b.stock) - b.inbound;
export const available = (b: Buffer, i: ItemId) => get(b.stock, i) - get(b.claimed, i);

export function buf(w: World, b: Building, key: string): Buffer | null {
  const id = b.buffers[key];
  return id ? w.bufferList[id] : null;
}

export function newId(w: World, prefix: string) {
  return `${prefix}${w.nextId++}`;
}

export function newUtil(): UtilWindow {
  return { cur: {}, past: [] };
}

export function utilShare(u: UtilWindow): Record<string, number> {
  const sum: Record<string, number> = {};
  let n = 0;
  for (const b of [...u.past, u.cur]) for (const k in b) { sum[k] = (sum[k] ?? 0) + b[k]; n += b[k]; }
  if (n === 0) return {};
  for (const k in sum) sum[k] /= n;
  return sum;
}

export function addBuilding(w: World, kind: BuildingKind, x: number, y: number, rot: number, cost: number): Building {
  const def = BUILDINGS[kind];
  const id = newId(w, 'b');
  const b: Building = {
    id, kind, x, y, rot, buffers: {}, cycle: null, cycles: 0, status: 'idle', paused: false, priority: false,
    removing: false, feed: def.feedModes ? def.feedModes[0] : 'both', upgrades: [], cost, util: newUtil(), placedTick: w.tick,
  };
  for (const bd of def.buffers) {
    const bid = newId(w, 'u');
    w.bufferList[bid] = { id: bid, building: id, key: bd.key, role: bd.role, capacity: bd.capacity, stock: {}, claimed: {}, inbound: 0, waitSince: -1 };
    b.buffers[bd.key] = bid;
  }
  w.buildings[id] = b;
  w.tileBuilding[idx(w, x, y)] = id;
  w.mapVersion++;
  // docks built later inherit installed upgrades; each loading dock gets its own van, offset by half a route
  if (kind === 'receiving' && w.upgrades.includes('yard')) w.bufferList[b.buffers.pile].capacity = 18;
  if (kind === 'shipping') {
    if (w.upgrades.includes('freight')) w.bufferList[b.buffers.stage].capacity = 10;
    w.vans[id] = { nextTick: w.tick + Math.round(vanIntervalOf(w) / 2), leftTick: -9999, carried: 0 };
  }
  return b;
}

export const vanIntervalOf = (w: World) => (w.upgrades.includes('freight') ? sec(8) : VAN_INTERVAL);

/** The starting pad and dock are part of the lot and can't be moved or removed. */
export const isFixedDock = (b: Building) => (b.kind === 'receiving' || b.kind === 'shipping') && b.cost === 0;

export function addWorker(w: World): Worker {
  const recv = findKind(w, 'receiving')[0];
  const [sx, sy] = serviceTile(recv);
  const n = w.workers.length;
  const wk: Worker = {
    id: newId(w, 'w'), name: WORKER_NAMES[n % WORKER_NAMES.length] + (n >= WORKER_NAMES.length ? ` ${Math.floor(n / WORKER_NAMES.length) + 1}` : ''),
    x: sx, y: sy, path: [], progress: 0, job: null, cargo: null, handle: 0, blockedReason: null, util: newUtil(),
  };
  w.workers.push(wk);
  return wk;
}

export function findKind(w: World, kind: BuildingKind): Building[] {
  return Object.values(w.buildings).filter((b) => b.kind === kind);
}

export function log(w: World, kind: LogEvent['kind'], text: string) {
  w.log.push({ tick: w.tick, kind, text });
  if (w.log.length > 200) w.log.splice(0, w.log.length - 200);
}

export function today(w: World): DayStats {
  const d = day(w);
  let s = w.days[w.days.length - 1];
  if (!s || s.day !== d) {
    s = { day: d, revenue: 0, spending: 0, wages: 0, shipped: {}, stalls: {}, contractsMissed: 0, firstSaleTick: -1 };
    w.days.push(s);
    if (w.days.length > 60) w.days.splice(0, w.days.length - 60);
  }
  return s;
}

/** The single place cash changes. */
export function ledger(w: World, amount: number, kind: LedgerEntry['kind'], note: string) {
  w.cash += amount;
  w.stats.net += amount;
  const d = today(w);
  if (kind === 'wage') d.wages -= amount;
  else if (amount >= 0) d.revenue += amount;
  else d.spending -= amount;
  w.ledger.push({ tick: w.tick, amount, kind, note });
  if (w.ledger.length > 300) w.ledger.splice(0, w.ledger.length - 300);
}

export function makeQuote(w: World, grade: 'mixed' | 'premium'): TruckQuote {
  const t = TRUCKS[grade];
  const straight = randInt(w, t.straightRange[0], t.straightRange[1]);
  return { grade, price: t.price, straight, crooked: t.logs - straight, eta: t.eta };
}

export function quoteFor(w: World, grade: TruckGrade): TruckQuote {
  if (grade === 'salvage') return { grade, price: 0, straight: 0, crooked: TRUCKS.salvage.logs, eta: TRUCKS.salvage.eta };
  return w.quotes[grade];
}

export type Scenario = 'campaign' | 'fixture';

export function createWorld(seed: number, scenario: Scenario = 'campaign', size: { w: number; h: number } = { w: MAP_W, h: MAP_H }): World {
  const W = size.w, H = size.h;
  const w: World = {
    schema: SCHEMA, seed, rng: mixSeed(seed), tick: 0, nextId: 1, cash: START_CASH,
    w: W, h: H, owned: new Array(W * H).fill(0), tileBuilding: new Array(W * H).fill(null),
    mapVersion: 0, landBought: 0, buildings: {}, bufferList: {}, workers: [], trucks: [],
    quotes: {} as World['quotes'], salvageDay: 0,
    vans: {}, pickup: null,
    standing: { enabled: false, grade: 'mixed', threshold: 2 },
    policies: Object.fromEntries(SELLABLE.map((s) => [s, { mode: 'sell', floor: 0 }])) as World['policies'],
    market: { day: 0, today: {} as World['market']['today'], soldToday: {} as Record<SellableId, number>, forecast: [] },
    contracts: [], trust: {}, upgrades: [], chapter: 1, chapterFlags: {},
    stats: {
      deliveries: 0, hauls: 0, sawCycles: 0, shippedUnits: 0, wasteBlockedTicks: 0,
      received: {}, produced: {}, consumed: {}, sold: {}, disposed: {}, contractsDone: 0, upgradesBought: 0,
      bottlenecksCleared: 0, net: 0, startCash: START_CASH,
    },
    days: [], ledger: [], log: [], coach: { dismissed: [] }, shareCounts: {}, belts: {}, beltTile: new Array(W * H).fill(0),
  };
  // Starting lot: 5 x 4 along the road (road runs along y = -1).
  for (let y = 0; y < 4; y++) for (let x = 0; x < 5; x++) w.owned[idx(w, x, y)] = 1;
  addBuilding(w, 'receiving', 0, 0, 0, 0);
  addBuilding(w, 'shipping', 4, 0, 0, 0);
  w.vans[findKind(w, 'shipping')[0].id].nextTick = sec(12);
  w.quotes.mixed = makeQuote(w, 'mixed');
  w.quotes.premium = makeQuote(w, 'premium');
  addWorker(w);
  rollMarket(w, 1);
  today(w);

  if (scenario === 'fixture') {
    // Economy test fixture: splitter placed, a few logs on the pile, sawmill-era content unlocked.
    addBuilding(w, 'splitter', 2, 2, 2, BUILDINGS.splitter.cost);
    const pile = w.bufferList[findKind(w, 'receiving')[0].buffers.pile];
    pile.stock = { straight_log: 2, crooked_log: 2 };
    w.stats.received = { straight_log: 2, crooked_log: 2 };
    w.chapter = 2;
    w.chapterFlags.fixture = true;
    addContract(w, { buyer: 'hillside', item: 'board', qty: 8, price: 1600, deadlineDay: 3, offerExpiresDay: 1, featured: true });
    log(w, 'chapter', 'Economy fixture: three days, one splitter, $100.');
  } else {
    log(w, 'chapter', 'Chapter 1 · Roadside yard. Place a splitter and order a truck of logs.');
  }
  return w;
}

export const secondsLeft = (ticks: number) => Math.max(0, Math.ceil(ticks / TPS));
export { rand };
