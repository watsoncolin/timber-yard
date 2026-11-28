import { describe, it, expect } from 'vitest';
import { apply, buf, checkInvariants, createWorld, deserialize, get, serialize, total, sec, SCHEMA, payrollFor, spotPrice, rollMarket } from '../src/sim';
import { must, ownAll, pileOf, place, runChecked, world } from './helpers';

describe('advanced machines', () => {
  it('unlock in chapter 4', () => {
    const w = world();
    w.chapter = 3;
    expect(apply(w, { t: 'place', kind: 'gangsaw', x: 2, y: 2, rot: 0 }).ok).toBe(false);
    w.chapter = 4;
    must(w, { t: 'place', kind: 'gangsaw', x: 2, y: 2, rot: 0 });
  });

  it('the gang saw takes only straight logs and cuts 3 boards + 1 offcut', () => {
    const w = world(); w.chapter = 4; ownAll(w);
    const g = place(w, 'gangsaw', 2, 2, 0);
    place(w, 'scrapbay', 4, 2, 0);
    pileOf(w).stock = { crooked_log: 3, straight_log: 2 };
    w.stats.received = { crooked_log: 3, straight_log: 2 };
    runChecked(w, sec(60));
    expect(get(w.stats.consumed, 'crooked_log')).toBe(0);
    expect(get(w.stats.consumed, 'straight_log')).toBe(2);
    expect(get(w.stats.produced, 'board')).toBe(6);
    expect(get(w.stats.produced, 'offcut')).toBe(2);
    expect(g.cycles).toBe(2);
  });

  it('the kiln keeps boards and fuel in separate bins, so a full board bin cannot starve it of fuel', () => {
    const w = world(); w.chapter = 4; ownAll(w);
    const k = place(w, 'kiln', 2, 2, 0);
    must(w, { t: 'policy', item: 'board', mode: 'recipe' });
    const yardStore = place(w, 'shed', 4, 4, 0);
    const bay = place(w, 'scrapbay', 6, 4, 0);
    buf(w, yardStore, 'store')!.stock = { board: 12 };
    buf(w, bay, 'store')!.stock = { offcut: 4 };
    w.stats.produced = { board: 12, offcut: 4 };
    runChecked(w, sec(80));
    expect(get(w.stats.produced, 'dried_board')).toBeGreaterThanOrEqual(6);
    expect(get(w.stats.consumed, 'offcut')).toBeGreaterThanOrEqual(2);
    expect(buf(w, k, 'fuel')).toBeTruthy();
  });

  it('the woodshop turns 4 dried boards into a table that sells', () => {
    const w = world(); w.chapter = 4; ownAll(w);
    const ws = place(w, 'woodshop', 2, 2, 0);
    must(w, { t: 'policy', item: 'dried_board', mode: 'recipe' });
    buf(w, ws, 'in')!.stock = { dried_board: 8 };
    w.stats.produced = { dried_board: 8 };
    runChecked(w, sec(70));
    expect(get(w.stats.produced, 'table')).toBe(2);
    expect(get(w.stats.sold, 'table')).toBeGreaterThanOrEqual(1);
    expect(checkInvariants(w)).toEqual([]);
  });

  it('the firewood processor makes 3 bundles per log', () => {
    const w = world(); w.chapter = 4; ownAll(w);
    place(w, 'processor', 2, 2, 0);
    pileOf(w).stock = { crooked_log: 4 };
    w.stats.received = { crooked_log: 4 };
    runChecked(w, sec(50));
    expect(get(w.stats.produced, 'firewood')).toBe(12);
  });

  it('migrates a schema-5 save, adding markets and policies for the new products', () => {
    const w = createWorld(5);
    const f = JSON.parse(serialize(w));
    for (const k of ['dried_board', 'table']) { delete f.world.policies[k]; delete f.world.market.today[k]; delete f.world.market.soldToday[k]; for (const d of f.world.market.forecast) delete d[k]; }
    f.schema = 5; f.world.schema = 5;
    const m = deserialize(JSON.stringify(f));
    expect(m.schema).toBe(SCHEMA);
    expect(m.policies.table.mode).toBe('sell');
    expect(m.market.today.dried_board.price).toBeGreaterThan(0);
    expect(m.market.forecast[2].table.price).toBeGreaterThan(0);
  });
});

describe('balance rules', () => {
  it('wages rise with crew size', () => {
    expect(payrollFor(3)).toBe(1800);
    expect(payrollFor(4)).toBe(4 * 700);
    expect(payrollFor(18)).toBe(18 * 2100);
  });

  it('past demand, the price slides toward a floor instead of a flat wholesale', () => {
    const w = world();
    const t = w.market.today.firewood;
    w.market.soldToday.firewood = t.demand;
    const first = spotPrice(w, 'firewood');
    w.market.soldToday.firewood = t.demand + 60;
    const deep = spotPrice(w, 'firewood');
    expect(first.wholesale).toBe(true);
    expect(first.price).toBeGreaterThan(deep.price);
    expect(deep.price).toBe(Math.round((300 * 0.75) / 50) * 50);
    expect(total({})).toBe(0);
  });

  it('demand grows by chapter', () => {
    const a = createWorld(1); const b = createWorld(1);
    b.chapter = 4;
    rollMarket(a, 1); rollMarket(b, 1);
    expect(b.market.today.board.demand).toBeGreaterThan(a.market.today.board.demand * 2);
  });
});
