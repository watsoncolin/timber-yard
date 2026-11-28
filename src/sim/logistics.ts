import { CONTRACT_PARTIAL_RATE, DAY_TICKS, ITEMS, SELLABLE, TRUCKS, UNLOAD_TICKS_PER_LOG, payrollFor, SAW_KINDS, sec } from './content';
import type { Buffer, Building, Contract, Fx, Van, World } from './types';
import { add, available, buf, day, findKind, get, ledger, log, makeQuote, serviceTile, space, today, vanIntervalOf } from './world';
import { buyerName, offerContracts, rollMarket, spotPrice } from './market';
import { evaluateChapter } from './campaign';
import { orderTruck } from './commands';

export const money = (c: number) => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toFixed(Math.abs(c) % 100 === 0 ? 0 : 2);

/** Log pile buffers on every pad. */
export function pads(w: World) {
  return findKind(w, 'receiving').map((b) => buf(w, b, 'pile')!);
}
/** Outbound staging buffers on every loading dock. */
export function stages(w: World) {
  return findKind(w, 'shipping').map((b) => buf(w, b, 'stage')!);
}
/** The pad a new truck of n logs should go to: most free space, not being removed. Null if none fits. */
export function pickPad(w: World, n: number) {
  let best: Buffer | null = null;
  for (const p of pads(w)) {
    if (w.buildings[p.building].removing || space(p) < n) continue;
    if (!best || space(p) > space(best)) best = p;
  }
  return best;
}
export const maxPadSpace = (w: World) => Math.max(0, ...pads(w).filter((p) => !w.buildings[p.building].removing).map(space));
/** True when every loading dock is full. */
export const shippingFull = (w: World) => stages(w).every((s) => space(s) <= 0);

export function stepTrucks(w: World, fx?: Fx[]) {
  for (const t of w.trucks) {
    const p = buf(w, w.buildings[t.pad], 'pile')!;
    if (t.state === 'enroute') {
      // one truck unloads per pad at a time; pads work in parallel
      if (w.tick >= t.arriveTick && !w.trucks.some((o) => o !== t && o.pad === t.pad && o.state === 'unloading')) {
        t.state = 'unloading';
        t.timer = UNLOAD_TICKS_PER_LOG * 2;
        w.stats.deliveries++;
        log(w, 'order', `${TRUCKS[t.grade].name} arrived: ${t.logs.straight_log} straight, ${t.logs.crooked_log} crooked.`);
        fx?.push({ t: 'truckArrive' });
      }
    } else if (t.state === 'unloading') {
      if (--t.timer > 0) continue;
      // alternate grades so the pile reads as mixed
      const item = t.logs.straight_log > 0 && (t.logs.crooked_log === 0 || (t.logs.straight_log + t.logs.crooked_log) % 2 === 0) ? 'straight_log' : 'crooked_log';
      t.logs[item]--;
      t.reserved--;
      p.inbound--;
      add(p.stock, item, 1);
      add(w.stats.received, item, 1);
      if (t.logs.straight_log + t.logs.crooked_log === 0) { t.state = 'leaving'; t.timer = sec(2.5); }
      else t.timer = UNLOAD_TICKS_PER_LOG;
    } else if (t.state === 'leaving') {
      if (--t.timer <= 0) t.timer = -1;
    }
  }
  w.trucks = w.trucks.filter((t) => !(t.state === 'leaving' && t.timer < 0));
}

export function logsOnHand(w: World) {
  let n = 0;
  for (const p of pads(w)) n += get(p.stock, 'straight_log') + get(p.stock, 'crooked_log') + p.inbound;
  return n;
}

export const vanInterval = vanIntervalOf;

/** Each loading dock has its own van route. Docks dispatch in a stable order (by id). */
export function stepVan(w: World, fx?: Fx[]) {
  for (const dock of findKind(w, 'shipping')) {
    const van = w.vans[dock.id];
    if (!van || w.tick < van.nextTick) continue;
    van.nextTick = w.tick + vanInterval(w);
    dispatchVan(w, dock, van, fx);
  }
}

function dispatchVan(w: World, dock: Building, van: Van, fx?: Fx[]) {
  const st = buf(w, dock, 'stage')!;
  let n = 0;
  let earned = 0;
  for (const item of SELLABLE) {
    let units = available(st, item);
    while (units-- > 0) {
      const c = w.contracts.find((k) => k.state === 'active' && k.item === item && k.delivered < k.qty);
      if (c) {
        c.delivered++;
        add(st.stock, item, -1);
        add(w.stats.sold, item, 1);
        w.stats.shippedUnits++;
        n++;
        (today(w).shipped[item] = (today(w).shipped[item] ?? 0) + 1);
        if (c.delivered >= c.qty) settleContract(w, c, true, fx);
        continue;
      }
      const pol = w.policies[item];
      const sp = spotPrice(w, item);
      if (pol.mode === 'floor' && sp.price < pol.floor) break; // re-evaluated at dispatch; stays staged
      add(st.stock, item, -1);
      add(w.stats.sold, item, 1);
      w.market.soldToday[item]++;
      w.stats.shippedUnits++;
      earned += sp.price;
      n++;
      const d = today(w);
      d.shipped[item] = (d.shipped[item] ?? 0) + 1;
      if (d.firstSaleTick < 0) d.firstSaleTick = w.tick;
      ledger(w, sp.price, 'sale', `${ITEMS[item].name}${sp.wholesale ? ' (wholesale)' : ''}`);
    }
  }
  if (n > 0) {
    van.leftTick = w.tick;
    van.carried = n;
    if (earned > 0) {
      log(w, 'sale', `Van left with ${n} unit${n > 1 ? 's' : ''}. Spot sales ${money(earned)}.`);
      const [x, y] = serviceTile(dock);
      fx?.push({ t: 'sale', amount: earned, x, y });
    }
    fx?.push({ t: 'van' });
  }
}

export function settleContract(w: World, c: Contract, complete: boolean, fx?: Fx[]) {
  if (complete) {
    c.state = 'done';
    const pay = c.qty * c.price;
    ledger(w, pay, 'contract', `${buyerName(c.buyer)}: ${c.qty} ${ITEMS[c.item].plural}`);
    w.trust[c.buyer] = (w.trust[c.buyer] ?? 0) + 1;
    w.stats.contractsDone++;
    log(w, 'contract', `Contract fulfilled for ${buyerName(c.buyer)}. Paid ${money(pay)}.`);
    fx?.push({ t: 'cash', amount: pay });
  } else {
    c.state = 'missed';
    const pay = Math.round(c.delivered * c.price * CONTRACT_PARTIAL_RATE);
    if (pay > 0) ledger(w, pay, 'contract', `${buyerName(c.buyer)}: partial ${c.delivered}/${c.qty}`);
    w.trust[c.buyer] = (w.trust[c.buyer] ?? 0) - 1;
    today(w).contractsMissed++;
    log(w, 'warn', `Missed ${buyerName(c.buyer)}: ${c.delivered}/${c.qty} delivered. Paid ${money(pay)} at the partial rate.`);
  }
}

export function stepPickup(w: World) {
  if (!w.pickup || w.tick < w.pickup.arriveTick) return;
  let n = 0;
  for (const b of Object.values(w.buildings)) {
    const key = b.kind === 'scrapbay' ? 'store' : SAW_KINDS.includes(b.kind) ? 'waste' : null;
    if (!key) continue;
    const x = buf(w, b, key)!;
    const k = available(x, 'offcut'); // only eligible, unclaimed material
    if (k <= 0) continue;
    add(x.stock, 'offcut', -k);
    add(w.stats.disposed, 'offcut', k);
    n += k;
  }
  w.pickup = null;
  log(w, 'pickup', `Waste pickup hauled away ${n} offcut${n === 1 ? '' : 's'}.`);
}

export function stepStanding(w: World) {
  if (!w.standing.enabled || !w.upgrades.includes('standing') || w.tick % 20 !== 0) return;
  if (logsOnHand(w) > w.standing.threshold) return;
  const grade = w.standing.grade === 'alternate' ? (w.standing.flip ? 'premium' : 'mixed') : w.standing.grade;
  const q = w.quotes[grade];
  if (!pickPad(w, q.straight + q.crooked)) return;
  const reserve = nextPayroll(w);
  if (w.cash - q.price < reserve) return;
  const r = orderTruck(w, grade, true);
  if (r.ok) {
    if (w.standing.grade === 'alternate') w.standing.flip = !w.standing.flip;
    log(w, 'order', `Standing order placed: ${TRUCKS[grade].name} for ${money(q.price)}.`);
  }
}

export const nextPayroll = (w: World) => payrollFor(w.workers.length);

/** Documented boundary order: contract deadlines, payroll, market roll, new offers, chapter check. */
export function dayBoundary(w: World, fx?: Fx[]) {
  if (w.tick === 0 || w.tick % DAY_TICKS !== 0) return;
  const newDay = day(w);
  const ended = newDay - 1;
  // 1. deadlines: shipments dispatched earlier in this tick already counted
  for (const c of w.contracts) {
    if (c.state === 'active' && c.deadlineDay < newDay) settleContract(w, c, false, fx);
    if (c.state === 'offered' && c.offerExpiresDay < newDay) c.state = 'expired';
  }
  // 2. payroll (charged against the day that just ended)
  const wages = nextPayroll(w);
  w.tick--; // attribute to the ended day's stats
  ledger(w, -wages, 'wage', `Payroll for ${w.workers.length} worker${w.workers.length > 1 ? 's' : ''}`);
  w.tick++;
  log(w, 'wage', `Day ${ended} payroll: ${money(wages)}.${w.cash < 0 ? ' Cash is negative — purchases are frozen.' : ''}`);
  // 3. market
  rollMarket(w, newDay);
  // 4. offers
  if (w.chapter >= 2) offerContracts(w, newDay);
  today(w);
  // refresh truck quotes daily
  w.quotes.mixed = makeQuote(w, 'mixed');
  w.quotes.premium = makeQuote(w, 'premium');
  fx?.push({ t: 'day', day: newDay });
  evaluateChapter(w, fx);
}
