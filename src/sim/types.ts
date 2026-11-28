import type { BufferRole, BuildingKind, FeedMode, ItemId, SellableId, StallCause, StationUpgradeId, TruckGrade, UpgradeId } from './content';

// The whole world snapshot is plain JSON: no Maps, no classes, no functions.
export type Counts = Partial<Record<ItemId, number>>;
/** 'alternate' orders mixed and premium loads in turn, so firewood and lumber lines both get the grade they need. */
export type StandingGrade = 'mixed' | 'premium' | 'alternate';

export interface Buffer {
  id: string;
  building: string;
  key: string;
  role: BufferRole;
  capacity: number;
  stock: Counts; // physically present
  claimed: Counts; // promised to a worker or chute; still physically present until pickup
  inbound: number; // space reserved for incoming units
  waitSince: number; // tick when available stock first went unserved (-1 when none)
}

export type MachineStatus = 'idle' | 'working' | 'starved' | 'output_blocked' | 'waste_blocked' | 'paused' | 'removing';

export interface Cycle {
  recipe: string;
  consumed: Counts;
  outputs: { buffer: string; item: ItemId; qty: number }[];
  total: number;
  left: number;
}

export interface Building {
  id: string;
  kind: BuildingKind;
  x: number;
  y: number;
  rot: number; // 0..3, service tile direction
  buffers: Record<string, string>; // key -> buffer id
  cycle: Cycle | null;
  cycles: number;
  status: MachineStatus;
  paused: boolean;
  priority: boolean;
  removing: boolean;
  feed: FeedMode;
  upgrades: StationUpgradeId[];
  cost: number; // what was paid, for refunds
  util: UtilWindow;
  placedTick?: number; // for undo within the grace window
}

export interface Worker {
  id: string;
  name: string;
  x: number; // current tile
  y: number;
  path: [number, number][]; // remaining tiles to walk, path[0] is next
  progress: number; // milli-tiles toward path[0]
  job: Job | null;
  cargo: { item: ItemId; qty: number } | null;
  handle: number; // ticks left in pickup/drop
  blockedReason: string | null;
  leaving?: boolean; // let go: finishes the current haul, takes no new work, then leaves
  util: UtilWindow;
}

export interface Job {
  id: string;
  src: string; // buffer id
  dst: string; // buffer id
  item: ItemId;
  qty: number;
  phase: 'to_src' | 'pickup' | 'to_dst' | 'drop';
}

// Rolling utilization: counters per 30s bucket, last 4 buckets kept.
export interface UtilWindow {
  cur: Record<string, number>;
  past: Record<string, number>[];
}

export interface Truck {
  id: string;
  grade: TruckGrade;
  logs: { straight_log: number; crooked_log: number };
  arriveTick: number;
  state: 'enroute' | 'unloading' | 'leaving';
  timer: number;
  reserved: number; // pile space still reserved for this truck
  pad: string; // receiving building it unloads at
}

/** A conveyor between two stations. Items on it are owned by the belt and already hold space at the destination. */
export interface Belt {
  id: string;
  src: string; // building id
  dst: string; // building id
  tiles: [number, number][]; // path, source end first
  items: { item: ItemId; dstBuf: string; pos: number }[]; // pos in milli-tiles from the source end, front item first
  nextFeed: number;
  carried: number;
  cost: number;
}

export interface Van { nextTick: number; leftTick: number; carried: number }

export interface TruckQuote {
  grade: TruckGrade;
  price: number;
  straight: number;
  crooked: number;
  eta: number;
}

export interface DayPrice {
  price: number; // spot cents
  demand: number; // units at spot today
  event: string | null;
}

export interface Market {
  day: number;
  today: Record<SellableId, DayPrice>;
  soldToday: Record<SellableId, number>;
  forecast: Record<SellableId, DayPrice>[]; // next 3 days (published)
}

export interface Contract {
  id: string;
  buyer: string;
  item: SellableId;
  qty: number;
  price: number; // per unit, cents
  deadlineDay: number; // inclusive: due by end of this day
  offerExpiresDay: number;
  state: 'offered' | 'active' | 'done' | 'missed' | 'expired';
  delivered: number;
  featured?: boolean;
}

/** recipeShare: while a contract for this product is open, the share of units sent to recipes instead (0 = contract first). */
export type Policy = { mode: 'sell' | 'recipe' | 'floor'; floor: number; recipeShare?: number };

export interface DayStats {
  day: number;
  revenue: number;
  spending: number;
  wages: number;
  shipped: Partial<Record<SellableId, number>>;
  stalls: Partial<Record<StallCause, number>>; // ticks
  contractsMissed: number;
  firstSaleTick: number;
}

export interface LedgerEntry {
  tick: number;
  amount: number;
  kind: 'sale' | 'contract' | 'truck' | 'build' | 'refund' | 'land' | 'hire' | 'wage' | 'upgrade' | 'pickup';
  note: string;
}

export interface LogEvent {
  tick: number;
  kind: 'sale' | 'order' | 'wage' | 'pickup' | 'stall' | 'contract' | 'build' | 'info' | 'chapter' | 'warn';
  text: string;
}

export interface World {
  schema: number;
  seed: number;
  rng: number;
  tick: number;
  nextId: number;
  cash: number;
  w: number;
  h: number;
  owned: number[]; // 0/1 per tile, index y*w+x
  tileBuilding: (string | null)[];
  mapVersion: number;
  landBought: number;
  buildings: Record<string, Building>;
  bufferList: Record<string, Buffer>;
  workers: Worker[];
  trucks: Truck[];
  quotes: Record<'mixed' | 'premium', TruckQuote>;
  salvageDay: number; // last day a salvage load was used
  vans: Record<string, Van>; // one van route per shipping dock (schema 3)
  pickup: { arriveTick: number } | null;
  standing: { enabled: boolean; grade: StandingGrade; threshold: number; flip?: boolean };
  policies: Record<SellableId, Policy>;
  market: Market;
  contracts: Contract[];
  trust: Record<string, number>;
  upgrades: UpgradeId[];
  chapter: number;
  chapterFlags: Record<string, boolean>;
  stats: {
    deliveries: number;
    hauls: number;
    sawCycles: number;
    shippedUnits: number;
    wasteBlockedTicks: number;
    received: Counts;
    produced: Counts;
    consumed: Counts;
    sold: Counts;
    disposed: Counts;
    contractsDone: number;
    upgradesBought: number;
    bottlenecksCleared: number;
    net: number;
    startCash: number;
  };
  days: DayStats[]; // index = day-1, bounded
  ledger: LedgerEntry[]; // bounded
  log: LogEvent[]; // bounded
  coach: { dismissed: string[] }; // onboarding hints the player closed (schema 2)
  shareCounts: Partial<Record<SellableId, { recipe: number; contract: number }>>; // units routed each way since the contract opened (schema 4)
  belts: Record<string, Belt>; // conveyors (schema 5)
  beltTile: number[]; // how many belts cross each tile (index y*w+x); belts may share tiles
}

export type Command =
  | { t: 'place'; kind: BuildingKind; x: number; y: number; rot: number }
  | { t: 'remove'; id: string }
  | { t: 'cancelRemove'; id: string }
  | { t: 'rotate'; id: string }
  | { t: 'buyLand'; x: number; y: number }
  | { t: 'orderTruck'; grade: TruckGrade }
  | { t: 'hire' }
  | { t: 'fire'; id: string }
  | { t: 'move'; id: string; x: number; y: number; rot: number }
  | { t: 'undo'; id: string }
  | { t: 'belt'; src: string; dst: string }
  | { t: 'removeBelt'; id: string }
  | { t: 'priority'; id: string; on: boolean }
  | { t: 'pause'; id: string; on: boolean }
  | { t: 'feed'; id: string; feed: FeedMode }
  | { t: 'policy'; item: SellableId; mode: Policy['mode']; floor?: number }
  | { t: 'recipeShare'; item: SellableId; share: number }
  | { t: 'accept'; id: string }
  | { t: 'upgrade'; id: UpgradeId }
  | { t: 'stationUpgrade'; id: string; upgrade: StationUpgradeId }
  | { t: 'pickup' }
  | { t: 'standing'; enabled: boolean; grade?: StandingGrade; threshold?: number };

export type Result = { ok: true } | { ok: false; reason: string };

// Transient presentation hints. Never read by the simulation.
export type Fx =
  | { t: 'cycleStart'; building: string; recipe: string }
  | { t: 'cycleDone'; building: string }
  | { t: 'pickup'; worker: string }
  | { t: 'drop'; worker: string }
  | { t: 'sale'; amount: number; x: number; y: number }
  | { t: 'chute'; from: string; to: string }
  | { t: 'truckArrive' }
  | { t: 'van' }
  | { t: 'cash'; amount: number }
  | { t: 'day'; day: number }
  | { t: 'chapter'; chapter: number };
