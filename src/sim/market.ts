import { BUYERS, FIXTURE_PRICES, ITEMS, MARKET_EVENTS, SELLABLE, type SellableId } from './content';
import type { Contract, DayPrice, World } from './types';
import { hash01, rand, randInt } from './rng';

export const SEASONS: { name: string; mult: Record<SellableId, number> }[] = [
  { name: 'Spring', mult: { firewood: 0.9, board: 1.05, mulch: 1.25, pellets: 0.85, bench: 1.0 } },
  { name: 'Summer', mult: { firewood: 0.8, board: 1.1, mulch: 1.1, pellets: 0.8, bench: 1.1 } },
  { name: 'Autumn', mult: { firewood: 1.15, board: 1.0, mulch: 0.9, pellets: 1.15, bench: 1.05 } },
  { name: 'Winter', mult: { firewood: 1.35, board: 0.9, mulch: 0.7, pellets: 1.35, bench: 0.95 } },
];
export const DAYS_PER_SEASON = 7;
export const seasonOf = (day: number) => SEASONS[Math.floor((day - 1) / DAYS_PER_SEASON) % SEASONS.length];

function eventFor(seed: number, day: number) {
  if (day <= 3) return null;
  if (hash01(seed, day, 911) >= 0.35) return null;
  return MARKET_EVENTS[Math.floor(hash01(seed, day, 912) * MARKET_EVENTS.length)];
}

/** Published expectation for a day. Deterministic from the seed so forecasts never change. */
export function expected(seed: number, day: number, item: SellableId): DayPrice {
  const def = ITEMS[item];
  const fx = FIXTURE_PRICES[item];
  let price: number;
  const ev = eventFor(seed, day);
  const event = ev && ev.item === item ? ev : null;
  if (fx && day <= fx.length) price = fx[day - 1];
  else {
    const drift = 0.92 + hash01(seed, day, SELLABLE.indexOf(item), 3) * 0.16;
    price = def.basePrice * seasonOf(day).mult[item] * drift * (event ? event.mult : 1);
  }
  price = Math.max(def.wholesale + 100, Math.round(price / 50) * 50); // round to 50 cents
  const demand = Math.round(def.dailyDemand * (event && event.mult > 1 ? 1.4 : 1));
  return { price, demand, event: event ? event.label : null };
}

/** Actual price includes a small bounded surprise (±5%) the forecast doesn't show. */
export function actual(seed: number, day: number, item: SellableId): DayPrice {
  const e = expected(seed, day, item);
  if (day <= 3) return e;
  const n = (hash01(seed, day, SELLABLE.indexOf(item), 7) - 0.5) * 0.1;
  return { ...e, price: Math.max(ITEMS[item].wholesale + 100, Math.round((e.price * (1 + n)) / 50) * 50) };
}

export function rollMarket(w: World, day: number) {
  w.market.day = day;
  w.market.today = Object.fromEntries(SELLABLE.map((s) => [s, actual(w.seed, day, s)])) as World['market']['today'];
  w.market.soldToday = Object.fromEntries(SELLABLE.map((s) => [s, 0])) as Record<SellableId, number>;
  w.market.forecast = [1, 2, 3].map((k) => Object.fromEntries(SELLABLE.map((s) => [s, expected(w.seed, day + k, s)])) as Record<SellableId, DayPrice>);
}

/** What one more unit sells for right now. */
export function spotPrice(w: World, item: SellableId): { price: number; wholesale: boolean } {
  const t = w.market.today[item];
  if (w.market.soldToday[item] < t.demand) return { price: t.price, wholesale: false };
  return { price: ITEMS[item].wholesale, wholesale: true };
}

export function unlockedProducts(chapter: number): SellableId[] {
  if (chapter <= 1) return ['firewood'];
  if (chapter === 2) return ['firewood', 'board', 'mulch'];
  return [...SELLABLE];
}

const QTY: Record<SellableId, [number, number]> = { firewood: [8, 14], board: [6, 10], mulch: [8, 12], pellets: [3, 5], bench: [1, 2] };

export function offerContracts(w: World, day: number) {
  const products = unlockedProducts(w.chapter);
  for (const buyer of BUYERS) {
    if (!products.includes(buyer.item)) continue;
    if (w.contracts.some((c) => c.buyer === buyer.id && (c.state === 'offered' || c.state === 'active'))) continue;
    const trust = w.trust[buyer.id] ?? 0;
    if (rand(w) > 0.3 + 0.1 * Math.max(0, trust)) continue;
    const [lo, hi] = QTY[buyer.item];
    const qty = randInt(w, lo, hi) + Math.max(0, trust);
    const prem = 1.25 + rand(w) * 0.25 + 0.03 * Math.max(0, trust);
    const price = Math.round((ITEMS[buyer.item].basePrice * prem) / 100) * 100;
    addContract(w, { buyer: buyer.id, item: buyer.item, qty, price, deadlineDay: day + randInt(w, 2, 3), offerExpiresDay: day + 1 });
  }
}

export function addContract(w: World, c: Omit<Contract, 'id' | 'state' | 'delivered'>) {
  w.contracts.push({ ...c, id: `c${w.nextId++}`, state: 'offered', delivered: 0 });
  // bound history
  const old = w.contracts.filter((k) => k.state !== 'offered' && k.state !== 'active');
  if (old.length > 30) {
    const drop = new Set(old.slice(0, old.length - 30).map((k) => k.id));
    w.contracts = w.contracts.filter((k) => !drop.has(k.id));
  }
}

export const buyerName = (id: string) => BUYERS.find((b) => b.id === id)?.name ?? id;
