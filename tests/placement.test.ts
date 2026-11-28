import { describe, it, expect } from 'vitest';
import { canPlace, createWorld, serviceTile, findKind, apply } from '../src/sim';

describe('placement probes', () => {
  it('checking one tile never poisons the answer for another', () => {
    const w = createWorld(1);
    // the first probe after a map change blocks the tile in front of the log pad
    const [rx, ry] = serviceTile(findKind(w, 'receiving')[0]);
    expect(canPlace(w, 'splitter', rx, ry, 0).ok).toBe(false);
    // ...which must not leak into later checks
    expect(canPlace(w, 'splitter', 2, 2, 0)).toEqual({ ok: true });
    expect(canPlace(w, 'splitter', 3, 1, 0)).toEqual({ ok: true });
  });

  it('a harmless first probe does not hide a real blockage later', () => {
    const w = createWorld(1);
    expect(canPlace(w, 'splitter', 2, 2, 0).ok).toBe(true);
    const r = canPlace(w, 'splitter', 0, 1, 0);
    expect(r.ok).toBe(false);
    // and the move probe (which vacates a tile) must not leak either
    expect(apply(w, { t: 'place', kind: 'splitter', x: 2, y: 2, rot: 0 }).ok).toBe(true);
    expect(canPlace(w, 'splitter', 3, 1, 0)).toEqual({ ok: true });
  });
});
