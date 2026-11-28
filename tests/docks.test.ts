import { describe, it, expect } from 'vitest';
import { apply, buf, checkInvariants, createWorld, deserialize, findKind, run, sec, serialize, total, SCHEMA } from '../src/sim';
import { must, runChecked, world } from './helpers';

describe('extra docks', () => {
  it('docks must sit on the road frontage, facing the yard', () => {
    const w = world();
    expect(apply(w, { t: 'place', kind: 'receiving', x: 2, y: 1, rot: 0 }).ok).toBe(false);
    expect(apply(w, { t: 'place', kind: 'receiving', x: 2, y: 0, rot: 2 }).ok).toBe(false);
    must(w, { t: 'place', kind: 'receiving', x: 2, y: 0, rot: 0 });
    expect(findKind(w, 'receiving').length).toBe(2);
  });

  it('two pads unload two trucks at the same time', () => {
    const w = world();
    must(w, { t: 'place', kind: 'receiving', x: 2, y: 0, rot: 0 });
    must(w, { t: 'orderTruck', grade: 'mixed' });
    must(w, { t: 'orderTruck', grade: 'mixed' });
    expect(new Set(w.trucks.map((t) => t.pad)).size).toBe(2); // spread across pads
    run(w, sec(8.5));
    expect(w.trucks.filter((t) => t.state === 'unloading').length).toBe(2);
    runChecked(w, sec(5));
    for (const p of findKind(w, 'receiving')) expect(total(buf(w, p, 'pile')!.stock)).toBeGreaterThan(0);
  });

  it('one pad queues the second truck', () => {
    const w = world();
    must(w, { t: 'orderTruck', grade: 'mixed' });
    must(w, { t: 'orderTruck', grade: 'mixed' });
    run(w, sec(8.5));
    expect(w.trucks.filter((t) => t.state === 'unloading').length).toBe(1);
  });

  it('a second loading dock runs its own van, offset by half a route', () => {
    const w = world();
    const d2 = (must(w, { t: 'place', kind: 'shipping', x: 3, y: 0, rot: 0 }), findKind(w, 'shipping')[1]);
    const [a, b] = findKind(w, 'shipping').map((d) => w.vans[d.id].nextTick);
    expect(a).not.toBe(b);
    buf(w, findKind(w, 'shipping')[0], 'stage')!.stock = { firewood: 3 };
    buf(w, d2, 'stage')!.stock = { firewood: 3 };
    w.stats.produced = { firewood: 6 };
    runChecked(w, sec(13));
    expect(w.stats.sold.firewood).toBe(6);
  });

  it('the starting docks are fixed; built ones can be removed once trucks are done with them', () => {
    const w = world();
    expect(apply(w, { t: 'remove', id: findKind(w, 'receiving')[0].id }).ok).toBe(false);
    must(w, { t: 'place', kind: 'receiving', x: 2, y: 0, rot: 0 });
    const pad = findKind(w, 'receiving')[1];
    // fill the first pad so the next truck must use the new one
    buf(w, findKind(w, 'receiving')[0], 'pile')!.inbound = 0;
    must(w, { t: 'orderTruck', grade: 'mixed' });
    must(w, { t: 'orderTruck', grade: 'mixed' });
    const toNew = w.trucks.find((t) => t.pad === pad.id)!;
    expect(toNew).toBeTruthy();
    must(w, { t: 'remove', id: pad.id });
    run(w, sec(3));
    expect(w.buildings[pad.id]).toBeDefined(); // truck still inbound
    runChecked(w, sec(120));
    expect(w.buildings[pad.id]).toBeUndefined(); // logs evacuated, truck gone, then removed
    expect(checkInvariants(w)).toEqual([]);
  });

  it('migrates a schema-2 save to per-dock vans and truck pads', () => {
    const w = createWorld(3);
    must(w, { t: 'orderTruck', grade: 'mixed' });
    const old = JSON.parse(serialize(w));
    const ship = findKind(w, 'shipping')[0].id;
    old.world.van = old.world.vans[ship];
    delete old.world.vans;
    for (const t of old.world.trucks) delete t.pad;
    old.schema = 2; old.world.schema = 2;
    const m = deserialize(JSON.stringify(old));
    expect(m.schema).toBe(SCHEMA);
    expect(m.vans[ship]).toEqual(w.vans[ship]);
    expect(m.trucks[0].pad).toBe(findKind(w, 'receiving')[0].id);
    runChecked(m, sec(30));
  });
});
