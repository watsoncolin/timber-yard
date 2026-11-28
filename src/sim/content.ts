// Versioned content definitions. Pure data plus small pure helpers.
// All money is integer cents. All durations are integer ticks.

export const CONTENT_VERSION = 1;
export const TPS = 20; // simulation ticks per second
export const DAY_TICKS = 90 * TPS; // 90 simulated seconds per day
export const sec = (s: number) => Math.round(s * TPS);
export const $ = (dollars: number) => Math.round(dollars * 100);

export type ItemId =
  | 'straight_log'
  | 'crooked_log'
  | 'firewood'
  | 'board'
  | 'offcut'
  | 'mulch'
  | 'pellets'
  | 'bench';

export type SellableId = 'firewood' | 'board' | 'mulch' | 'pellets' | 'bench';
export const SELLABLE: SellableId[] = ['firewood', 'board', 'mulch', 'pellets', 'bench'];

export interface ItemDef {
  id: ItemId;
  name: string;
  plural: string;
  sellable: boolean;
  basePrice: number; // cents, 0 if not sellable
  wholesale: number; // cents, fallback after local demand
  dailyDemand: number; // units per day at spot before wholesale
}

export const ITEMS: Record<ItemId, ItemDef> = {
  straight_log: { id: 'straight_log', name: 'straight log', plural: 'straight logs', sellable: false, basePrice: 0, wholesale: 0, dailyDemand: 0 },
  crooked_log: { id: 'crooked_log', name: 'crooked log', plural: 'crooked logs', sellable: false, basePrice: 0, wholesale: 0, dailyDemand: 0 },
  firewood: { id: 'firewood', name: 'firewood bundle', plural: 'firewood', sellable: true, basePrice: $(8), wholesale: $(3), dailyDemand: 10 },
  board: { id: 'board', name: 'board', plural: 'boards', sellable: true, basePrice: $(11), wholesale: $(7), dailyDemand: 10 },
  offcut: { id: 'offcut', name: 'offcut', plural: 'offcuts', sellable: false, basePrice: 0, wholesale: 0, dailyDemand: 0 },
  mulch: { id: 'mulch', name: 'mulch bag', plural: 'mulch', sellable: true, basePrice: $(6), wholesale: $(3), dailyDemand: 12 },
  pellets: { id: 'pellets', name: 'pellet bag', plural: 'pellets', sellable: true, basePrice: $(17), wholesale: $(10), dailyDemand: 6 },
  bench: { id: 'bench', name: 'bench', plural: 'benches', sellable: true, basePrice: $(52), wholesale: $(34), dailyDemand: 2 },
};

export const LOGS: ItemId[] = ['straight_log', 'crooked_log'];

export type BuildingKind =
  | 'receiving'
  | 'shipping'
  | 'splitter'
  | 'sawmill'
  | 'scrapbay'
  | 'grinder'
  | 'press'
  | 'bench'
  | 'shed';

export type BufferRole = 'input' | 'output' | 'store' | 'receiving' | 'shipping';

export interface BufferDef {
  key: string;
  label: string;
  role: BufferRole;
  accepts: ItemId[];
  capacity: number;
}

export interface RecipeDef {
  id: string;
  label: string;
  inputs: Partial<Record<ItemId, number>>;
  outputs: { buffer: string; item: ItemId; qty: number }[];
  ticks: number;
}

export type FeedMode = 'offcuts' | 'logs' | 'both';

export interface BuildingDef {
  kind: BuildingKind;
  name: string;
  blurb: string;
  cost: number;
  buildable: boolean;
  chapter: number; // chapter that unlocks it
  buffers: BufferDef[];
  recipes: RecipeDef[];
  feedModes?: FeedMode[];
  stationUpgrades: StationUpgradeId[];
}

export type StationUpgradeId = 'drive' | 'hopper' | 'rack' | 'wastebin';
export const STATION_UPGRADES: Record<StationUpgradeId, { name: string; desc: string; cost: number }> = {
  drive: { name: 'Faster drive', desc: 'Cycle time 25% shorter. Jobs already running keep their time.', cost: $(22) },
  hopper: { name: 'Larger hopper', desc: '+3 input capacity. Buys time, not speed.', cost: $(14) },
  rack: { name: 'Larger output rack', desc: '+3 product capacity. Buys time, not speed.', cost: $(14) },
  wastebin: { name: 'Bigger offcut bin', desc: '+4 offcut capacity before the saw stops.', cost: $(16) },
};
export const STATION_UPGRADE_MIN_CYCLES = 3;

export const BUILDINGS: Record<BuildingKind, BuildingDef> = {
  receiving: {
    kind: 'receiving', name: 'Log pad', blurb: 'Another truck can unload here at the same time. Must face the road.', cost: $(40), buildable: true, chapter: 2,
    buffers: [{ key: 'pile', label: 'Log pile', role: 'receiving', accepts: LOGS, capacity: 12 }],
    recipes: [], stationUpgrades: [],
  },
  shipping: {
    kind: 'shipping', name: 'Loading dock', blurb: 'Its own van route, so goods leave more often. Must face the road.', cost: $(50), buildable: true, chapter: 2,
    buffers: [{ key: 'stage', label: 'Outbound staging', role: 'shipping', accepts: SELLABLE, capacity: 6 }],
    recipes: [], stationUpgrades: [],
  },
  splitter: {
    kind: 'splitter', name: 'Log splitter', blurb: '1 log → 2 firewood. Quick money.', cost: $(25), buildable: true, chapter: 1,
    buffers: [
      { key: 'in', label: 'Log hopper', role: 'input', accepts: LOGS, capacity: 3 },
      { key: 'out', label: 'Firewood rack', role: 'output', accepts: ['firewood'], capacity: 6 },
    ],
    recipes: [
      { id: 'split_crooked', label: 'Split crooked log', inputs: { crooked_log: 1 }, outputs: [{ buffer: 'out', item: 'firewood', qty: 2 }], ticks: sec(4) },
      { id: 'split_straight', label: 'Split straight log', inputs: { straight_log: 1 }, outputs: [{ buffer: 'out', item: 'firewood', qty: 2 }], ticks: sec(4) },
    ],
    stationUpgrades: ['drive', 'hopper', 'rack'],
  },
  sawmill: {
    kind: 'sawmill', name: 'Sawmill', blurb: 'Straight → 2 boards + 1 offcut. Crooked → 1 board + 2 offcuts.', cost: $(42), buildable: true, chapter: 2,
    buffers: [
      { key: 'in', label: 'Log deck', role: 'input', accepts: LOGS, capacity: 3 },
      { key: 'out', label: 'Board bin', role: 'output', accepts: ['board'], capacity: 6 },
      { key: 'waste', label: 'Offcut bin', role: 'output', accepts: ['offcut'], capacity: 4 },
    ],
    recipes: [
      { id: 'saw_straight', label: 'Saw straight log', inputs: { straight_log: 1 }, outputs: [{ buffer: 'out', item: 'board', qty: 2 }, { buffer: 'waste', item: 'offcut', qty: 1 }], ticks: sec(6) },
      { id: 'saw_crooked', label: 'Saw crooked log', inputs: { crooked_log: 1 }, outputs: [{ buffer: 'out', item: 'board', qty: 1 }, { buffer: 'waste', item: 'offcut', qty: 2 }], ticks: sec(6) },
    ],
    stationUpgrades: ['drive', 'hopper', 'rack', 'wastebin'],
  },
  scrapbay: {
    kind: 'scrapbay', name: 'Scrap bay', blurb: 'Holds 10 offcuts. Feeds processors or a paid pickup.', cost: $(12), buildable: true, chapter: 2,
    buffers: [{ key: 'store', label: 'Scrap pile', role: 'store', accepts: ['offcut'], capacity: 10 }],
    recipes: [], stationUpgrades: [],
  },
  grinder: {
    kind: 'grinder', name: 'Mulch grinder', blurb: '1 offcut → 1 mulch, or 1 crooked log → 2 mulch.', cost: $(24), buildable: true, chapter: 2,
    buffers: [
      { key: 'in', label: 'Grinder hopper', role: 'input', accepts: ['offcut', 'crooked_log'], capacity: 4 },
      { key: 'out', label: 'Mulch rack', role: 'output', accepts: ['mulch'], capacity: 6 },
    ],
    recipes: [
      { id: 'grind_offcut', label: 'Grind offcut', inputs: { offcut: 1 }, outputs: [{ buffer: 'out', item: 'mulch', qty: 1 }], ticks: sec(3) },
      { id: 'grind_log', label: 'Grind crooked log', inputs: { crooked_log: 1 }, outputs: [{ buffer: 'out', item: 'mulch', qty: 2 }], ticks: sec(5) },
    ],
    feedModes: ['offcuts', 'both', 'logs'],
    stationUpgrades: ['drive', 'hopper', 'rack'],
  },
  press: {
    kind: 'press', name: 'Pellet press', blurb: '2 offcuts → 1 pellet bag. Turns waste into margin.', cost: $(44), buildable: true, chapter: 3,
    buffers: [
      { key: 'in', label: 'Offcut feed', role: 'input', accepts: ['offcut'], capacity: 6 },
      { key: 'out', label: 'Bag rack', role: 'output', accepts: ['pellets'], capacity: 4 },
    ],
    recipes: [
      { id: 'press', label: 'Press pellets', inputs: { offcut: 2 }, outputs: [{ buffer: 'out', item: 'pellets', qty: 1 }], ticks: sec(5) },
    ],
    stationUpgrades: ['drive', 'hopper', 'rack'],
  },
  bench: {
    kind: 'bench', name: 'Furniture bench', blurb: '3 boards → 1 bench. Fewer, larger sales.', cost: $(58), buildable: true, chapter: 3,
    buffers: [
      { key: 'in', label: 'Board stack', role: 'input', accepts: ['board'], capacity: 6 },
      { key: 'out', label: 'Finished benches', role: 'output', accepts: ['bench'], capacity: 2 },
    ],
    recipes: [
      { id: 'build_bench', label: 'Build bench', inputs: { board: 3 }, outputs: [{ buffer: 'out', item: 'bench', qty: 1 }], ticks: sec(10) },
    ],
    stationUpgrades: ['drive', 'hopper', 'rack'],
  },
  shed: {
    kind: 'shed', name: 'Covered storage', blurb: 'Holds 12 finished goods so machines keep running.', cost: $(30), buildable: true, chapter: 3,
    buffers: [{ key: 'store', label: 'Shelves', role: 'store', accepts: SELLABLE, capacity: 12 }],
    recipes: [], stationUpgrades: [],
  },
};

export const BUILD_ORDER: BuildingKind[] = ['splitter', 'sawmill', 'scrapbay', 'grinder', 'receiving', 'shipping', 'press', 'bench', 'shed'];
export const DOCK_KINDS: BuildingKind[] = ['receiving', 'shipping'];

// ---------- Trucks ----------
export type TruckGrade = 'mixed' | 'premium' | 'salvage';
export const TRUCKS: Record<TruckGrade, { name: string; price: number; logs: number; eta: number; straightRange: [number, number] }> = {
  mixed: { name: 'Mixed load', price: $(36), logs: 6, eta: sec(8), straightRange: [2, 4] },
  premium: { name: 'Premium straight', price: $(58), logs: 6, eta: sec(12), straightRange: [5, 6] },
  salvage: { name: 'Salvage load', price: 0, logs: 3, eta: sec(15), straightRange: [0, 0] },
};
export const UNLOAD_TICKS_PER_LOG = sec(0.3);

// ---------- Crew ----------
export const WAGE_PER_DAY = $(6);
export const hireCost = (workersOwned: number) => $(36 + 12 * Math.max(0, workersOwned - 1));
export const WORKER_SPEED = 100; // milli-tiles per tick (2 tiles/s)
export const HANDLE_TICKS = sec(0.4);
export const WORKER_NAMES = ['Ada', 'Bo', 'Cass', 'Dev', 'Eli', 'Fen', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kit', 'Lou', 'Mo', 'Ned', 'Oz', 'Pip'];

// ---------- Land ----------
// ---------- Conveyors ----------
export const BELT_TILE_COST = $(8);
export const BELT_SPEED = 75; // milli-tiles per tick (1.5 tiles/s)
export const BELT_SPACING = 500; // milli-tiles between items
export const BELT_FEED_TICKS = sec(1); // one item loaded per second at most

/** A freshly placed, untouched station can be undone for a full refund within this window. */
export const UNDO_TICKS = sec(10);
/** Moving a station with a crane: flat fee. Its stock and reservations move with it. */
export const MOVE_COST = $(5);

export const MAP_W = 14;
export const MAP_H = 10;
export const landCost = (tilesBought: number) => $(14 + 2 * tilesBought);

// ---------- Shipping and waste ----------
export const VAN_INTERVAL = sec(12);
export const PICKUP_COST = $(8);
export const PICKUP_DELAY = sec(20);
export const CHUTE_INTERVAL = sec(1);

// ---------- Global upgrades ----------
export type UpgradeId = 'standing' | 'boots' | 'carts' | 'sorter' | 'chute' | 'pallets' | 'freight' | 'yard' | 'conveyors';
export interface UpgradeDef {
  id: UpgradeId;
  branch: 'Receiving' | 'Crew' | 'Routing' | 'Sales';
  name: string;
  desc: string;
  cost: number;
  prereq?: UpgradeId;
  // milestone measured from world.stats; see upgrades.ts
  milestone: { stat: MilestoneStat; target: number; label: string };
  fixes?: StallCause[]; // stall causes this upgrade helps with
}
export type MilestoneStat = 'deliveries' | 'hauls' | 'sawCycles' | 'shippedUnits' | 'wasteBlockedSec' | 'daysPlayed';
export type StallCause = 'starved' | 'output_blocked' | 'waste_blocked' | 'shipping_full' | 'worker_busy';

export const UPGRADES: UpgradeDef[] = [
  { id: 'standing', branch: 'Receiving', name: 'Standing orders', desc: 'Reorder a truck automatically when the log pile runs low, keeping cash for payroll.', cost: $(20), milestone: { stat: 'deliveries', target: 2, label: 'truck deliveries' }, fixes: ['starved'] },
  { id: 'boots', branch: 'Crew', name: 'Work boots', desc: 'Workers walk 25% faster.', cost: $(30), milestone: { stat: 'hauls', target: 15, label: 'hauls' }, fixes: ['worker_busy'] },
  { id: 'carts', branch: 'Crew', name: 'Handcarts', desc: 'Workers carry 2 matching units per trip.', cost: $(45), prereq: 'boots', milestone: { stat: 'hauls', target: 60, label: 'hauls' }, fixes: ['worker_busy', 'output_blocked'] },
  { id: 'pallets', branch: 'Sales', name: 'Pallet handling', desc: 'Trips to the shipping dock carry up to 4 matching goods.', cost: $(55), prereq: 'carts', milestone: { stat: 'shippedUnits', target: 60, label: 'units shipped' }, fixes: ['worker_busy'] },
  { id: 'sorter', branch: 'Routing', name: 'Log sorter', desc: 'Straight logs go to saws, crooked logs to splitters and grinders.', cost: $(30), milestone: { stat: 'sawCycles', target: 4, label: 'saw cuts' }, fixes: ['starved'] },
  { id: 'chute', branch: 'Routing', name: 'Offcut chute', desc: 'A saw drops offcuts straight into an adjacent grinder, press, or scrap bay.', cost: $(35), prereq: 'sorter', milestone: { stat: 'wasteBlockedSec', target: 15, label: 's waste-blocked' }, fixes: ['waste_blocked'] },
  { id: 'freight', branch: 'Sales', name: 'Bigger van', desc: 'Shipping staging 6 → 10 and the van returns every 8s.', cost: $(40), milestone: { stat: 'shippedUnits', target: 30, label: 'units shipped' }, fixes: ['shipping_full'] },
  { id: 'conveyors', branch: 'Routing', name: 'Conveyors', desc: 'Build belts that carry goods between two stations with no worker: logs to saws, boards to benches, offcuts to grinders, goods to the dock.', cost: $(90), prereq: 'sorter', milestone: { stat: 'hauls', target: 150, label: 'hauls' }, fixes: ['worker_busy', 'starved', 'output_blocked'] },
  { id: 'yard', branch: 'Receiving', name: 'Wider receiving pad', desc: 'Log pile 12 → 18 so two trucks can queue.', cost: $(30), prereq: 'standing', milestone: { stat: 'deliveries', target: 5, label: 'truck deliveries' }, fixes: ['starved'] },
];

// ---------- Market ----------
export interface MarketEventDef { id: string; label: string; item: SellableId; mult: number }
export const MARKET_EVENTS: MarketEventDef[] = [
  { id: 'cold', label: 'Cold snap', item: 'firewood', mult: 1.3 },
  { id: 'campground', label: 'Campground opens', item: 'firewood', mult: 1.15 },
  { id: 'reno', label: 'Renovation boom', item: 'board', mult: 1.2 },
  { id: 'glut', label: 'Lumber glut', item: 'board', mult: 0.8 },
  { id: 'garden', label: 'Garden show', item: 'mulch', mult: 1.35 },
  { id: 'stoves', label: 'Stove rebate', item: 'pellets', mult: 1.25 },
  { id: 'fair', label: 'Craft fair', item: 'bench', mult: 1.2 },
];

// Scripted opening for the first three days (cents). Later days are seeded.
export const FIXTURE_PRICES: Partial<Record<SellableId, number[]>> = {
  firewood: [$(10), $(8), $(6)],
  board: [$(11), $(11), $(12)],
};

export const BUYERS: { id: string; name: string; item: SellableId }[] = [
  { id: 'hillside', name: 'Hillside Hardware', item: 'board' },
  { id: 'corner', name: 'Corner Grocery', item: 'firewood' },
  { id: 'greenthumb', name: 'Green Thumb Garden', item: 'mulch' },
  { id: 'valley', name: 'Valley Stoves', item: 'pellets' },
  { id: 'mainst', name: 'Main St. Furnishings', item: 'bench' },
  { id: 'campground', name: 'Pinecone Campground', item: 'firewood' },
];
export const MAX_ACTIVE_CONTRACTS = 2;
export const CONTRACT_PARTIAL_RATE = 0.5; // share of contract price paid for partial units at deadline

export const START_CASH = $(100);
