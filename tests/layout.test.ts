import { describe, it, expect } from 'vitest';
import { apply, buf, checkInvariants, findKind, get, run, sec, total, UNDO_TICKS } from '../src/sim';
import { must, ownAll, pileOf, place, runChecked, world } from './helpers';

describe('moving stations', () => {
  it('moves stock, a running cycle, and inbound hauls together', () => {
    const w = world();
    ownAll(w);
    const sp = place(w, 'splitter', 2, 2, 0);
    pileOf(w).stock = { crooked_log: 6 };
    w.stats.received = { crooked_log: 6 };
    // run until the splitter is working and a worker is carrying a log toward it
    for (let i = 0; i < 2000 && !(sp.cycle && w.workers[0].cargo?.item === 'crooked_log'); i++) run(w, 1);
    expect(sp.cycle).not.toBeNull();
    const before = JSON.stringify(Object.values(sp.buffers).map((id) => w.bufferList[id]));
    const cash = w.cash;
    must(w, { t: 'move', id: sp.id, x: 6, y: 5, rot: 0 });
    expect(w.cash).toBe(cash - 500);
    expect([sp.x, sp.y]).toEqual([6, 5]);
    expect(JSON.stringify(Object.values(sp.buffers).map((id) => w.bufferList[id]))).toBe(before);
    expect(sp.cycle).not.toBeNull();
    expect(checkInvariants(w)).toEqual([]);
    runChecked(w, sec(90));
    expect(get(w.stats.consumed, 'crooked_log')).toBe(6); // every log still reached the splitter
  });

  it('refuses moves that block access or leave the frontage', () => {
    const w = world();
    const sp = place(w, 'splitter', 2, 2, 0);
    place(w, 'splitter', 1, 2, 0);
    expect(apply(w, { t: 'move', id: sp.id, x: 1, y: 3, rot: 0 }).ok).toBe(false); // would cover a service tile
    must(w, { t: 'place', kind: 'shipping', x: 3, y: 0, rot: 0 });
    const dock = findKind(w, 'shipping')[1];
    expect(apply(w, { t: 'move', id: dock.id, x: 3, y: 2, rot: 0 }).ok).toBe(false);
    expect(apply(w, { t: 'move', id: findKind(w, 'shipping')[0].id, x: 2, y: 0, rot: 0 }).ok).toBe(false);
  });
});

describe('undo placement', () => {
  it('gives a full refund within the window while untouched', () => {
    const w = world();
    const cash = w.cash;
    const sp = place(w, 'splitter', 2, 2, 0);
    must(w, { t: 'undo', id: sp.id });
    expect(w.cash).toBe(cash);
    expect(w.buildings[sp.id]).toBeUndefined();
    expect(checkInvariants(w)).toEqual([]);
  });

  it('expires after the window', () => {
    const w = world();
    const sp = place(w, 'splitter', 2, 2, 0);
    run(w, UNDO_TICKS + 1);
    expect(apply(w, { t: 'undo', id: sp.id }).ok).toBe(false);
  });

  it('is refused once a worker has reserved space in it', () => {
    const w = world();
    pileOf(w).stock = { crooked_log: 2 };
    w.stats.received = { crooked_log: 2 };
    const sp = place(w, 'splitter', 2, 2, 0);
    run(w, 5);
    expect(total(buf(w, sp, 'in')!.stock) + buf(w, sp, 'in')!.inbound).toBeGreaterThan(0);
    expect(apply(w, { t: 'undo', id: sp.id }).ok).toBe(false);
  });
});

describe('letting workers go', () => {
  it('a worker finishes the current haul, then leaves without losing cargo', () => {
    const w = world();
    ownAll(w);
    must(w, { t: 'hire' });
    place(w, 'splitter', 2, 2, 0);
    pileOf(w).stock = { crooked_log: 4 };
    w.stats.received = { crooked_log: 4 };
    for (let i = 0; i < 2000 && !w.workers[1].cargo; i++) run(w, 1);
    const id = w.workers[1].id;
    must(w, { t: 'fire', id });
    expect(w.workers.find((k) => k.id === id)).toBeDefined(); // still carrying
    runChecked(w, sec(20));
    expect(w.workers.find((k) => k.id === id)).toBeUndefined();
    expect(apply(w, { t: 'fire', id: w.workers[0].id }).ok).toBe(false); // keep at least one
    runChecked(w, sec(30));
    expect(get(w.stats.consumed, 'crooked_log')).toBe(4);
  });
});
