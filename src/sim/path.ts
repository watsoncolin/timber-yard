import type { World } from './types';
import { DIRS, idx, isWalkable } from './world';

// Distance fields are a pure function of (map, target) so caching them never affects determinism.
const cache = new Map<string, Int32Array>();
let cacheKeyWorld: World | null = null;

export function distanceField(w: World, tx: number, ty: number): Int32Array {
  if (cacheKeyWorld !== w) { cache.clear(); cacheKeyWorld = w; }
  const key = `${w.mapVersion}:${tx},${ty}`;
  let f = cache.get(key);
  if (f) return f;
  if (cache.size > 400) cache.clear();
  f = new Int32Array(w.w * w.h).fill(-1);
  if (isWalkable(w, tx, ty)) {
    const q: number[] = [tx, ty];
    f[idx(w, tx, ty)] = 0;
    for (let qi = 0; qi < q.length; qi += 2) {
      const x = q[qi], y = q[qi + 1];
      const d = f[idx(w, x, y)];
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (!isWalkable(w, nx, ny)) continue;
        const ni = idx(w, nx, ny);
        if (f[ni] !== -1) continue;
        f[ni] = d + 1;
        q.push(nx, ny);
      }
    }
  }
  cache.set(key, f);
  return f;
}

/** Steps from (sx,sy) to (tx,ty), excluding the start. [] if already there, null if unreachable. */
export function pathTo(w: World, sx: number, sy: number, tx: number, ty: number): [number, number][] | null {
  if (sx === tx && sy === ty) return [];
  const f = distanceField(w, tx, ty);
  let x = sx, y = sy;
  let d = isWalkable(w, x, y) ? f[idx(w, x, y)] : Infinity;
  if (d === -1) return null;
  const out: [number, number][] = [];
  for (let guard = 0; guard < w.w * w.h; guard++) {
    if (x === tx && y === ty) return out;
    let best: [number, number] | null = null;
    let bd = d;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!isWalkable(w, nx, ny)) continue;
      const nd = f[idx(w, nx, ny)];
      if (nd >= 0 && nd < bd) { bd = nd; best = [nx, ny]; }
    }
    if (!best) return null;
    out.push(best);
    [x, y] = best;
    d = bd;
  }
  return null;
}

export function distance(w: World, sx: number, sy: number, tx: number, ty: number): number {
  if (sx === tx && sy === ty) return 0;
  const f = distanceField(w, tx, ty);
  if (isWalkable(w, sx, sy)) return f[idx(w, sx, sy)];
  // standing on a tile that just got built over: use best neighbour
  let best = -1;
  for (const [dx, dy] of DIRS) {
    const nx = sx + dx, ny = sy + dy;
    if (!isWalkable(w, nx, ny)) continue;
    const d = f[idx(w, nx, ny)];
    if (d >= 0 && (best < 0 || d + 1 < best)) best = d + 1;
  }
  return best;
}
