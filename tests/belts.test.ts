import { describe, it, expect } from 'vitest';
import { apply, buf, checkInvariants, deserialize, findKind, get, planBelt, run, sec, serialize, total, SCHEMA, step } from '../src/sim';
import { must, ownAll, pileOf, place, runChecked, world } from './helpers';

function beltYard() {
  const w = world();
  ownAll(w);
  w.upgrades.push('sorter', 'conveyors');
  const pad = findKind(w, 'receiving')[0];
  return { w, pad };
}

describe('conveyors', () => {
  it('needs the upgrade, plans the shortest path, and charges per tile', () => {
    const w = world(); ownAll(w);
    const saw = place(w, 'sawmill', 4, 4, 0);
    const pad = findKind(w, 'receiving')[0];
    expect(apply(w, { t: 'belt', src: pad.id, dst: saw.id }).ok).toBe(false);
    w.upgrades.push('sorter', 'conveyors');
    const p = planBelt(w, pad.id, saw.id);
    if ('reason' in p) throw new Error(p.reason);
    const cash = w.cash;
    must(w, { t: 'belt', src: pad.id, dst: saw.id });
    expect(w.cash).toBe(cash - p.cost);
    expect(p.tiles.length).toBeGreaterThan(3);
    expect(apply(w, { t: 'belt', src: pad.id, dst: saw.id }).ok).toBe(false); // already connected
  });

  it('feeds a saw from the log pad with no workers at all, never over-filling it', () => {
    const { w, pad } = beltYard();
    const saw = place(w, 'sawmill', 4, 4, 0);
    place(w, 'scrapbay', 6, 4, 0);
    must(w, { t: 'belt', src: pad.id, dst: saw.id });
    w.workers = [];
    pileOf(w).stock = { straight_log: 10 };
    w.stats.received = { straight_log: 10 };
    runChecked(w, sec(20));
    expect(get(w.stats.consumed, 'straight_log')).toBeGreaterThan(0);
    const inb = buf(w, saw, 'in')!;
    expect(total(inb.stock) + inb.inbound).toBeLessThanOrEqual(inb.capacity);
  });

  it('follows sales policy: boards only reach the bench when held for recipes', () => {
    const { w } = beltYard();
    const saw = place(w, 'sawmill', 2, 2, 0);
    const bench = place(w, 'bench', 4, 2, 0);
    must(w, { t: 'belt', src: saw.id, dst: bench.id });
    w.workers = [];
    buf(w, saw, 'out')!.stock = { board: 6 };
    w.stats.produced = { board: 6 };
    runChecked(w, sec(10));
    expect(total(buf(w, bench, 'in')!.stock)).toBe(0); // boards are set to sell
    must(w, { t: 'policy', item: 'board', mode: 'recipe' });
    runChecked(w, sec(15));
    expect(total(buf(w, bench, 'in')!.stock) + (w.stats.consumed.board ?? 0)).toBeGreaterThan(0);
  });

  it('removing a belt mid-transit delivers what it carries; blocked tiles and moves are refused', () => {
    const { w, pad } = beltYard();
    const sp = place(w, 'splitter', 5, 5, 0);
    must(w, { t: 'belt', src: pad.id, dst: sp.id });
    const belt = Object.values(w.belts)[0];
    w.workers = [];
    pileOf(w).stock = { crooked_log: 6 };
    w.stats.received = { crooked_log: 6 };
    run(w, sec(3));
    expect(belt.items.length).toBeGreaterThan(0);
    const [bx, by] = belt.tiles[1];
    expect(apply(w, { t: 'place', kind: 'splitter', x: bx, y: by, rot: 0 }).ok).toBe(false);
    expect(apply(w, { t: 'move', id: sp.id, x: 7, y: 7, rot: 0 }).ok).toBe(false);
    must(w, { t: 'removeBelt', id: belt.id });
    expect(Object.keys(w.belts)).toHaveLength(0);
    expect(w.beltTile.every((t) => t === 0)).toBe(true);
    expect(checkInvariants(w)).toEqual([]);
  });

  it('removing a station waits for its belt deliveries, then removes the belt', () => {
    const { w, pad } = beltYard();
    const sp = place(w, 'splitter', 5, 5, 0);
    must(w, { t: 'belt', src: pad.id, dst: sp.id });
    pileOf(w).stock = { crooked_log: 6 };
    w.stats.received = { crooked_log: 6 };
    run(w, sec(3));
    must(w, { t: 'remove', id: sp.id });
    runChecked(w, sec(90));
    expect(w.buildings[sp.id]).toBeUndefined();
    expect(Object.keys(w.belts)).toHaveLength(0);
  });

  it('saves and reloads with items on a belt, continuing identically', () => {
    const { w, pad } = beltYard();
    const saw = place(w, 'sawmill', 4, 4, 0);
    place(w, 'grinder', 6, 4, 0);
    must(w, { t: 'belt', src: pad.id, dst: saw.id });
    pileOf(w).stock = { straight_log: 8, crooked_log: 4 };
    w.stats.received = { straight_log: 8, crooked_log: 4 };
    run(w, sec(4));
    expect(Object.values(w.belts)[0].items.length).toBeGreaterThan(0);
    const copy = deserialize(serialize(w));
    for (let i = 0; i < sec(60); i++) { step(w); step(copy); }
    expect(JSON.stringify(copy)).toBe(JSON.stringify(w));
  });

  it('migrates a schema-4 save', () => {
    const w = world();
    const f = JSON.parse(serialize(w));
    delete f.world.belts; delete f.world.beltTile;
    f.schema = 4; f.world.schema = 4;
    const m = deserialize(JSON.stringify(f));
    expect(m.schema).toBe(SCHEMA);
    expect(m.belts).toEqual({});
    expect(m.beltTile.length).toBe(m.w * m.h);
  });
});

describe('factory showcase', () => {
  it('builds every station and belt in the plan and runs a day cleanly', async () => {
    const { factoryYard, DAY_TICKS } = await import('../src/sim');
    const { w, failures } = factoryYard();
    expect(failures).toEqual([]);
    expect(Object.keys(w.belts).length).toBeGreaterThanOrEqual(50);
    runChecked(w, DAY_TICKS, 11);
    expect(w.stats.shippedUnits).toBeGreaterThan(100);
  }, 30000);
});
