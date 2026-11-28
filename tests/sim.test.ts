import { describe, it, expect } from 'vitest';
import {
  apply, buf, checkInvariants, createWorld, deserialize, findKind, replay, serialize, step, total, get,
  DAY_TICKS, sec, type Command, issue, diagnose, run,
} from '../src/sim';
import { must, place, ownAll, runChecked, world, pileOf } from './helpers';

describe('starter flow', () => {
  it('one worker unloads, splits, ships everything and the books reconcile', () => {
    const w = createWorld(1);
    must(w, { t: 'place', kind: 'splitter', x: 2, y: 2, rot: 2 });
    must(w, { t: 'orderTruck', grade: 'mixed' });
    runChecked(w, sec(85));
    expect(w.stats.received.straight_log! + w.stats.received.crooked_log!).toBe(6);
    expect(w.stats.sold.firewood).toBe(12);
    // all sales recorded once
    const sales = w.ledger.filter((l) => l.kind === 'sale').reduce((s, l) => s + l.amount, 0);
    expect(sales).toBe(10 * 1000 + 850 + 800); // 10 at the day-1 $10 spot, then sliding: 85%, then 4% lower
  });
});

describe('waste backpressure', () => {
  it('a full offcut bin stops the saw while boards are empty; a scrap bay resumes it', () => {
    const w = world();
    ownAll(w);
    const saw = place(w, 'sawmill', 2, 2, 2);
    must(w, { t: 'policy', item: 'board', mode: 'sell' });
    pileOf(w).stock = { crooked_log: 6 };
    w.stats.received = { crooked_log: 6 };
    runChecked(w, sec(40));
    const waste = buf(w, saw, 'waste')!;
    expect(total(waste.stock)).toBe(4);
    expect(saw.status).toBe('waste_blocked');
    expect(total(buf(w, saw, 'out')!.stock)).toBeLessThan(6);
    expect(diagnose(w, saw).hint).toMatch(/No reachable destination/);
    place(w, 'scrapbay', 3, 2, 2);
    runChecked(w, sec(30));
    expect(w.stats.bottlenecksCleared).toBeGreaterThan(0);
    expect(w.stats.consumed.crooked_log).toBeGreaterThan(2);
  });
});

describe('competing transfers', () => {
  it('two workers and a chute racing for one slot never over-fill or duplicate', () => {
    const w = world();
    ownAll(w);
    must(w, { t: 'hire' });
    w.upgrades.push('sorter', 'chute');
    const saw = place(w, 'sawmill', 2, 2, 2);
    const gr = place(w, 'grinder', 3, 2, 2);
    const gin = buf(w, gr, 'in')!;
    gin.capacity = 1;
    must(w, { t: 'pause', id: gr.id, on: true }); // keep the slot contested
    must(w, { t: 'pause', id: gr.id, on: false });
    const waste = buf(w, saw, 'waste')!;
    waste.stock = { offcut: 4 };
    w.stats.produced = { offcut: 4 };
    runChecked(w, sec(60));
    expect(checkInvariants(w)).toEqual([]);
  });
});

describe('pickup race', () => {
  it('collects only unclaimed scrap and charges once', () => {
    const w = world();
    ownAll(w);
    const bay = place(w, 'scrapbay', 2, 2, 2);
    const gr = place(w, 'grinder', 3, 3, 2);
    const store = buf(w, bay, 'store')!;
    store.stock = { offcut: 6 };
    w.stats.produced = { offcut: 6 };
    // let the worker claim one for the grinder
    for (let i = 0; i < 10 && total(store.claimed) === 0; i++) step(w);
    expect(get(store.claimed, 'offcut')).toBe(1);
    const before = w.cash;
    must(w, { t: 'pickup' });
    expect(apply(w, { t: 'pickup' }).ok).toBe(false);
    expect(w.cash).toBe(before - 800);
    w.pickup!.arriveTick = w.tick + 3; // arrive while the claimed haul is still in flight
    runChecked(w, 4);
    expect(w.stats.disposed.offcut).toBe(5);
    runChecked(w, sec(20));
    expect(w.ledger.filter((l) => l.kind === 'pickup').length).toBe(1);
    expect(gr).toBeTruthy();
  });
});

describe('layout changes', () => {
  it('removing a station mid-haul preserves cargo and evacuates before it disappears', () => {
    const w = world();
    ownAll(w);
    const sp = place(w, 'splitter', 3, 3, 2);
    pileOf(w).stock = { crooked_log: 5 };
    w.stats.received = { crooked_log: 5 };
    // wait until a worker carries a log toward the splitter
    for (let i = 0; i < 400 && !w.workers[0].cargo; i++) step(w);
    expect(w.workers[0].cargo?.item).toBe('crooked_log');
    must(w, { t: 'remove', id: sp.id });
    runChecked(w, sec(60));
    expect(w.buildings[sp.id]).toBeUndefined();
    expect(checkInvariants(w)).toEqual([]);
    // firewood made before removal got shipped or remains; logs that were in the hopper were moved out
    const logsLeft = get(pileOf(w).stock, 'crooked_log');
    expect(logsLeft + (w.stats.consumed.crooked_log ?? 0)).toBe(5);
  });

  it('refuses placement that would cut off another station', () => {
    const w = world();
    place(w, 'splitter', 1, 2, 2);
    const r = apply(w, { t: 'place', kind: 'splitter', x: 1, y: 1, rot: 3 });
    expect(r.ok).toBe(false);
  });
});

describe('market boundary', () => {
  it('a floor-priced good never sells below its floor and contract stock is not sold at spot', () => {
    const w = world();
    ownAll(w);
    const st = buf(w, findKind(w, 'shipping')[0], 'stage')!;
    must(w, { t: 'policy', item: 'firewood', mode: 'floor', floor: 5000 });
    st.stock = { firewood: 3, board: 4 };
    w.stats.produced = { firewood: 3, board: 4 };
    w.contracts.push({ id: 'cx', buyer: 'hillside', item: 'board', qty: 3, price: 1600, deadlineDay: 2, offerExpiresDay: 1, state: 'active', delivered: 0 });
    run(w, sec(13));
    expect(get(st.stock, 'firewood')).toBe(3);
    const k = w.contracts.find((c) => c.id === 'cx')!;
    expect(k.state).toBe('done');
    expect(w.stats.sold.board).toBe(4);
    expect(w.market.soldToday.board).toBe(1); // only the surplus unit went to spot
    expect(checkInvariants(w)).toEqual([]);
  });

  it('recomputes quote and quota once at the day change', () => {
    const w = world();
    w.market.soldToday.firewood = 9;
    run(w, DAY_TICKS - w.tick);
    expect(w.market.day).toBe(2);
    expect(w.market.soldToday.firewood).toBe(0);
    expect(w.market.today.firewood.price).toBe(800);
  });
});

describe('deadline and wages', () => {
  it('a shipment on the deadline tick counts; payroll can go negative and freezes purchases', () => {
    const w = createWorld(3);
    w.chapter = 2;
    const st = buf(w, findKind(w, 'shipping')[0], 'stage')!;
    w.contracts.push({ id: 'cy', buyer: 'hillside', item: 'board', qty: 2, price: 1600, deadlineDay: 1, offerExpiresDay: 1, state: 'active', delivered: 0 });
    // force the van to dispatch on the last tick of day 1
    w.vans[findKind(w, 'shipping')[0].id].nextTick = DAY_TICKS - 1;
    run(w, DAY_TICKS - 2);
    st.stock = { board: 2 };
    w.stats.produced = { board: 2 };
    w.cash = 300; w.stats.startCash = 300 - w.stats.net;
    run(w, 2);
    expect(w.contracts.find((c) => c.id === 'cy')!.state).toBe('done');
    // payroll 600 from 300 + 3200
    expect(w.cash).toBe(300 + 3200 - 600);
    w.cash = 100; w.stats.startCash = 100 - w.stats.net;
    run(w, DAY_TICKS);
    expect(w.cash).toBeLessThan(0);
    expect(apply(w, { t: 'orderTruck', grade: 'mixed' }).ok).toBe(false);
    const w2 = deserialize(serialize(w));
    expect(w2.cash).toBe(w.cash);
    // salvage recovery is available with no logs
    expect(apply(w2, { t: 'orderTruck', grade: 'salvage' }).ok).toBe(true);
    expect(checkInvariants(w2)).toEqual([]);
  });
});

describe('save parity and replay', () => {
  function scripted() {
    const w = world(11);
    ownAll(w);
    const rec: { tick: number; cmd: Command }[] = [];
    issue(w, { t: 'hire' }, rec);
    issue(w, { t: 'place', kind: 'sawmill', x: 2, y: 2, rot: 2 }, rec);
    issue(w, { t: 'place', kind: 'grinder', x: 3, y: 2, rot: 2 }, rec);
    issue(w, { t: 'orderTruck', grade: 'premium' }, rec);
    return { w, rec };
  }

  it('save mid-haul and reload continues identically', () => {
    const { w } = scripted();
    for (let i = 0; i < 2000 && !w.workers.some((k) => k.cargo && k.path.length > 0); i++) step(w);
    expect(w.workers.some((k) => k.cargo)).toBe(true);
    const copy = deserialize(serialize(w));
    for (let i = 0; i < sec(120); i++) { step(w); step(copy); }
    expect(JSON.stringify(copy)).toBe(JSON.stringify(w));
    expect(checkInvariants(w)).toEqual([]);
  });

  it('same seed and commands replay to the same state', () => {
    const a = createWorld(99);
    const b = createWorld(99);
    const cmds: Command[] = [{ t: 'place', kind: 'splitter', x: 2, y: 2, rot: 2 }, { t: 'orderTruck', grade: 'mixed' }];
    for (const c of cmds) { apply(a, c); apply(b, c); }
    run(a, DAY_TICKS * 2);
    run(b, DAY_TICKS * 2);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const r = replay({ seed: 99, scenario: 'campaign', commands: cmds.map((cmd) => ({ tick: 0, cmd })) }, DAY_TICKS * 2);
    expect(JSON.stringify(r)).toBe(JSON.stringify(a));
  });
});

describe('stress and soak', () => {
  it('a large yard at speed for several days keeps every invariant', () => {
    const w = world(5, 10_000_000);
    ownAll(w);
    for (let i = 0; i < 5; i++) must(w, { t: 'hire' });
    w.upgrades.push('carts', 'boots', 'sorter', 'chute', 'standing', 'pallets');
    w.standing.enabled = true; w.standing.threshold = 6;
    const kinds = ['splitter', 'sawmill', 'grinder', 'scrapbay', 'press', 'sawmill', 'bench', 'shed', 'splitter', 'grinder'] as const;
    let k = 0;
    for (let y = 2; y < w.h - 1 && k < kinds.length * 2; y += 2) {
      for (let x = 1; x < w.w - 1; x += 2) {
        const r = apply(w, { t: 'place', kind: kinds[k % kinds.length], x, y, rot: 2 });
        if (r.ok) k++;
      }
    }
    must(w, { t: 'policy', item: 'board', mode: 'floor', floor: 1000 });
    runChecked(w, DAY_TICKS * 4, 7);
    expect(w.stats.shippedUnits).toBeGreaterThan(50);
    expect(w.log.length).toBeLessThanOrEqual(200);
  });
});
