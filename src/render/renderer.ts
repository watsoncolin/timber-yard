import {
  seasonOf, day, UNLOAD_TICKS_PER_LOG, BELT_SPACING, BELT_SPEED, BUILDINGS, TPS, VAN_INTERVAL, buf, flowAllowed, isOwned, landCost, money, serviceTile, workerSpeed,
  type Building, type Fx, type ItemId, type World, isSource,
} from '../sim';
import { TH, TW, fromIso, iso, poly, prism, shade } from './iso';
import { drawBuilding, drawGhost, type AnimCtx } from './buildings';
import { drawItem, drawStack } from './items';

export interface ViewState {
  hover: [number, number] | null;
  cursor: [number, number] | null;
  selected: { kind: 'building' | 'worker' | 'belt'; id: string } | null;
  mode: 'select' | 'build' | 'land' | 'belt';
  buildKind: string | null;
  buildRot: number;
  placeOk: boolean;
  reduced: boolean;
  marker?: string | null; // station the coach is pointing at
  beltSrc?: string | null; // conveyor tool: chosen source station
  beltPreview?: { src: string; dst: string; tiles: [number, number][]; ok: boolean } | null;
  selectedBelt?: string | null;
}

/** Polyline for a belt in grid coords: half a tile out of the source, through each tile centre, half a tile into the destination. */
export function beltPolyline(w: World, src: string, dst: string, tiles: [number, number][]): [number, number][] {
  const a = w.buildings[src], b = w.buildings[dst];
  const c = (x: number, y: number): [number, number] => [x + 0.5, y + 0.5];
  const pts = tiles.map(([x, y]) => c(x, y));
  const first = pts[0], last = pts[pts.length - 1];
  const sa = c(a.x, a.y), sb = c(b.x, b.y);
  return [[(sa[0] + first[0]) / 2, (sa[1] + first[1]) / 2], ...pts, [(sb[0] + last[0]) / 2, (sb[1] + last[1]) / 2]];
}

function pointAlong(pts: [number, number][], d: number): { p: [number, number]; dir: [number, number] } {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (d <= len || i === pts.length - 2) {
      const k = len ? Math.min(1, d / len) : 0;
      return { p: [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k], dir: [(x1 - x0) / (len || 1), (y1 - y0) / (len || 1)] };
    }
    d -= len;
  }
  return { p: pts[0], dir: [1, 0] };
}

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; r: number }
interface Floater { x: number; y: number; text: string; life: number; color: string }

interface Palette { inA: string; inB: string; outA: string; outB: string; ownA: string; ownB: string; tree: string; bg: string; snow: boolean; blades: string }
const PALETTES: Record<string, Palette> = {
  Spring: { inA: '#88a457', inB: '#80a050', outA: '#6f8f47', outB: '#698944', ownA: '#c7b187', ownB: '#c0a97e', tree: '#3f6b35', bg: '#5f7f3d', snow: false, blades: 'rgba(40,70,20,0.35)' },
  Summer: { inA: '#93a84f', inB: '#8aa04a', outA: '#7a9042', outB: '#73893e', ownA: '#cdb388', ownB: '#c6ab7f', tree: '#3d6630', bg: '#69803a', snow: false, blades: 'rgba(60,70,20,0.35)' },
  Autumn: { inA: '#a09a52', inB: '#97904b', outA: '#857f43', outB: '#7d773f', ownA: '#c4ad85', ownB: '#bca57c', tree: '#8a5a2b', bg: '#78703a', snow: false, blades: 'rgba(90,60,20,0.35)' },
  Winter: { inA: '#e4eaec', inB: '#dbe2e5', outA: '#cfd8dc', outB: '#c7d1d5', ownA: '#bdb3a3', ownB: '#b5ab9b', tree: '#2f4f3a', bg: '#b9c4c8', snow: true, blades: 'rgba(120,140,150,0.35)' },
};

const VESTS = ['#f28c28', '#e4d23a', '#5fb0d8', '#d65f8c', '#7ac66b', '#b48ae0'];

export class Renderer {
  ctx: CanvasRenderingContext2D;
  cam = { x: 0, y: 0, zoom: 2.2 };
  dpr = 1;
  particles: Particle[] = [];
  floaters: Floater[] = [];
  private terrain: HTMLCanvasElement | null = null;
  private terrainKey = '';
  private terrainOrigin: [number, number] = [0, 0];
  private bg = '#5f7f3d';

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
  }

  centerOn(w: World, tx: number, ty: number) {
    const r = this.canvas.getBoundingClientRect();
    const [sx, sy] = iso(tx, ty);
    this.cam.x = r.width / 2 - sx * this.cam.zoom;
    this.cam.y = r.height / 2 - sy * this.cam.zoom;
    void w;
  }

  /** CSS pixel -> fractional grid coords. */
  screenToGrid(mx: number, my: number): [number, number] {
    return fromIso((mx - this.cam.x) / this.cam.zoom, (my - this.cam.y) / this.cam.zoom);
  }
  gridToScreen(x: number, y: number, z = 0): [number, number] {
    const [sx, sy] = iso(x, y, z);
    return [sx * this.cam.zoom + this.cam.x, sy * this.cam.zoom + this.cam.y];
  }

  zoomAt(mx: number, my: number, factor: number) {
    const z = Math.max(0.6, Math.min(3, this.cam.zoom * factor));
    const k = z / this.cam.zoom;
    this.cam.x = mx - (mx - this.cam.x) * k;
    this.cam.y = my - (my - this.cam.y) * k;
    this.cam.zoom = z;
  }

  workerScreenPos(w: World, id: string, alpha: number): [number, number] | null {
    const wk = w.workers.find((k) => k.id === id);
    if (!wk) return null;
    const [gx, gy] = this.workerGrid(w, wk, alpha);
    return this.gridToScreen(gx, gy);
  }

  private workerGrid(w: World, wk: World['workers'][number], alpha: number): [number, number] {
    let x = wk.x, y = wk.y;
    if (wk.path.length > 0 && !wk.blockedReason && wk.handle === 0) {
      const fr = Math.min(1, (wk.progress + alpha * workerSpeed(w)) / 1000);
      x += (wk.path[0][0] - wk.x) * fr;
      y += (wk.path[0][1] - wk.y) * fr;
    }
    const i = w.workers.indexOf(wk);
    const off = ((i % 3) - 1) * 0.12;
    return [x + 0.5 + off, y + 0.5 - off];
  }

  pickWorker(w: World, mx: number, my: number, alpha: number): string | null {
    let best: string | null = null, bd = 14 * this.cam.zoom;
    for (const wk of w.workers) {
      const [sx, sy] = this.workerScreenPos(w, wk.id, alpha)!;
      const d = Math.hypot(sx - mx, sy - 10 * this.cam.zoom - my);
      if (d < bd) { bd = d; best = wk.id; }
    }
    return best;
  }

  ingest(w: World, fx: Fx[], reduced: boolean) {
    for (const e of fx) {
      if (e.t === 'sale') this.floaters.push({ ...this.centerOf(e.x, e.y, 30), text: `+${money(e.amount)}`, life: 1.6, color: '#ffe680' });
      if (e.t === 'cash') {
        const s = Object.values(w.buildings).find((b) => b.kind === 'shipping')!;
        this.floaters.push({ ...this.centerOf(s.x, s.y, 44), text: `+${money(e.amount)} contract`, life: 2.2, color: '#9be38a' });
      }
      if (reduced) continue;
      if (e.t === 'cycleDone' || e.t === 'cycleStart') {
        const b = w.buildings[e.building];
        if (!b) continue;
        const c = this.centerOf(b.x, b.y, 14);
        if (b.kind === 'grinder' && e.t === 'cycleDone') this.puff(c.x, c.y, '#a88a66', 10, 2.2);
        if ((b.kind === 'sawmill' || b.kind === 'gangsaw') && e.t === 'cycleStart') this.puff(c.x, c.y, '#e9d3a8', 6, 1.2);
        if (b.kind === 'processor' && e.t === 'cycleDone') this.puff(c.x, c.y, '#d9b98a', 4, 0.9);
        if (b.kind === 'kiln' && e.t === 'cycleStart') this.puff(c.x, c.y - 24, '#cfcfcf', 8, 1.4);
        if (b.kind === 'splitter' && e.t === 'cycleDone') this.puff(c.x, c.y, '#d9b98a', 5, 1);
        if (b.kind === 'press' && e.t === 'cycleDone') this.puff(c.x, c.y - 10, '#d8d8d8', 6, 1.5);
      }
      if (e.t === 'chute') {
        const a = w.buildings[e.from], b = w.buildings[e.to];
        if (a && b) {
          const c = this.centerOf((a.x + b.x) / 2, (a.y + b.y) / 2, 10);
          this.puff(c.x, c.y, '#9b8f7e', 3, 0.8);
        }
      }
    }
  }

  private centerOf(x: number, y: number, z: number) {
    const [sx, sy] = iso(x + 0.5, y + 0.5, z);
    return { x: sx, y: sy };
  }

  private puff(x: number, y: number, color: string, n: number, spread: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (0.3 + Math.random()) * spread * 12;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.5 - 10, life: 0, max: 0.6 + Math.random() * 0.5, color, r: 1.5 + Math.random() * 2.5 });
    }
    if (this.particles.length > 400) this.particles.splice(0, this.particles.length - 400);
  }

  private buildTerrain(w: World, mode: ViewState['mode']) {
    const season = seasonOf(day(w)).name;
    const P = PALETTES[season];
    this.bg = P.bg;
    const key = `${w.mapVersion}|${mode}|${w.landBought}|${w.cash >= landCost(w.landBought)}|${season}`;
    if (this.terrain && key === this.terrainKey) return;
    this.terrainKey = key;
    const pad = 7;
    const corners = [iso(-pad, -pad), iso(w.w + pad, -pad), iso(-pad, w.h + pad), iso(w.w + pad, w.h + pad)];
    const minX = Math.min(...corners.map((c) => c[0])), maxX = Math.max(...corners.map((c) => c[0]));
    const minY = Math.min(...corners.map((c) => c[1])) - 40, maxY = Math.max(...corners.map((c) => c[1]));
    const S = 2;
    const cv = this.terrain ?? document.createElement('canvas');
    cv.width = Math.ceil((maxX - minX) * S);
    cv.height = Math.ceil((maxY - minY) * S);
    const g = cv.getContext('2d')!;
    g.setTransform(S, 0, 0, S, -minX * S, -minY * S);
    this.terrainOrigin = [minX, minY];
    const h = (x: number, y: number) => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;
    for (let y = -pad; y < w.h + pad; y++) {
      for (let x = -pad; x < w.w + pad; x++) {
        const inside = x >= 0 && y >= 0 && x < w.w && y < w.h;
        const owned = inside && isOwned(w, x, y);
        const road = y === -1 || y === -2;
        let c: string;
        if (road) c = '#4d4b48';
        else if (owned) c = h(x, y) > 0.5 ? P.ownA : P.ownB;
        else if (inside) c = h(x, y) > 0.5 ? P.inA : P.inB;
        else c = h(x, y) > 0.5 ? P.outA : P.outB;
        const pts: [number, number][] = [iso(x, y), iso(x + 1, y), iso(x + 1, y + 1), iso(x, y + 1)];
        poly(g, pts, c, road ? undefined : owned ? 'rgba(120,96,60,0.25)' : 'rgba(40,60,20,0.12)', 0.6);
        if (owned) {
          // gravel speckles
          g.fillStyle = 'rgba(110,90,60,0.35)';
          for (let k = 0; k < 6; k++) {
            const u = h(x * 7 + k, y * 3), v = h(y * 5 + k, x * 11);
            const [sx, sy] = iso(x + u, y + v);
            g.fillRect(sx, sy, 1.2, 1.2);
          }
        } else if (!road) {
          g.strokeStyle = P.blades;
          g.lineWidth = 0.7;
          for (let k = 0; k < 4; k++) {
            const u = h(x * 3 + k, y * 13), v = h(y * 7 + k, x * 5);
            const [sx, sy] = iso(x + u, y + v);
            g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + 1, sy - 3); g.stroke();
          }
        }
        if (y === -1 && x % 2 === 0) {
          // centre line between the two road lanes
          const [a0, b0] = iso(x + 0.15, y), [a1, b1] = iso(x + 0.75, y);
          g.strokeStyle = '#e8d27a';
          g.lineWidth = 1.2;
          g.beginPath(); g.moveTo(a0, b0); g.lineTo(a1, b1); g.stroke();
        }
        if (mode === 'land' && inside && !owned) {
          const adj = [[0, 1], [1, 0], [0, -1], [-1, 0]].some(([dx, dy]) => isOwned(w, x + dx, y + dy));
          if (adj) {
            poly(g, pts, 'rgba(255,236,150,0.35)', '#f3d36b', 1.2);
            const [cx, cy] = iso(x + 0.5, y + 0.5);
            g.fillStyle = '#3a2d12';
            g.font = 'bold 9px ui-sans-serif, system-ui';
            g.textAlign = 'center';
            g.fillText(money(landCost(w.landBought)), cx, cy + 3);
          }
        }
      }
    }
    // fence along the owned boundary
    for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
      if (!isOwned(w, x, y)) continue;
      const edges: [number, number, number, number, number, number][] = [
        [0, -1, x, y, x + 1, y], [-1, 0, x, y, x, y + 1], [0, 1, x, y + 1, x + 1, y + 1], [1, 0, x + 1, y, x + 1, y + 1],
      ];
      for (const [dx, dy, ax, ay, bx, by] of edges) {
        if (isOwned(w, x + dx, y + dy)) continue;
        if (dy === -1 && y === 0) continue; // open to the road
        const [p0x, p0y] = iso(ax, ay), [p1x, p1y] = iso(bx, by);
        g.strokeStyle = '#7b5c3b';
        g.lineWidth = 1.1;
        for (const z of [3, 6]) { g.beginPath(); g.moveTo(p0x, p0y - z); g.lineTo(p1x, p1y - z); g.stroke(); }
        g.fillStyle = '#5e4429';
        g.fillRect(p0x - 0.8, p0y - 8, 1.6, 8);
      }
    }
    // trees outside the map
    for (let y = -pad; y < w.h + pad; y++) for (let x = -pad; x < w.w + pad; x++) {
      const inside = x >= -1 && y >= -3 && x <= w.w && y <= w.h;
      if (inside || y === -1 || y === -2 || h(x + 100, y + 50) > 0.28) continue;
      const [tx, ty] = iso(x + 0.5, y + 0.5);
      const s = 0.8 + h(x, y + 9) * 0.6;
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.beginPath(); g.ellipse(tx, ty, 10 * s, 5 * s, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#5a3d24';
      g.fillRect(tx - 1.5, ty - 8 * s, 3, 8 * s);
      for (let k = 0; k < 3; k++) {
        g.fillStyle = shade(P.tree === '#8a5a2b' && h(x, y + 3) > 0.5 ? '#3f6b35' : P.tree, -0.1 + k * 0.1);
        g.beginPath();
        g.moveTo(tx - (11 - k * 3) * s, ty - (6 + k * 8) * s);
        g.lineTo(tx + (11 - k * 3) * s, ty - (6 + k * 8) * s);
        g.lineTo(tx, ty - (20 + k * 8) * s);
        g.closePath();
        g.fill();
        if (P.snow) {
          g.fillStyle = 'rgba(245,250,252,0.9)';
          g.beginPath();
          g.moveTo(tx - (5 - k * 1.5) * s, ty - (14 + k * 8) * s);
          g.lineTo(tx + (5 - k * 1.5) * s, ty - (14 + k * 8) * s);
          g.lineTo(tx, ty - (20 + k * 8) * s);
          g.closePath();
          g.fill();
        }
      }
    }
    this.terrain = cv;
  }

  render(w: World, v: ViewState, alpha: number, t: number, dt: number) {
    const ctx = this.ctx;
    const r = this.canvas.getBoundingClientRect();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const z = this.cam.zoom * this.dpr;
    ctx.setTransform(z, 0, 0, z, this.cam.x * this.dpr, this.cam.y * this.dpr);
    this.buildTerrain(w, v.mode);
    if (this.terrain) ctx.drawImage(this.terrain, this.terrainOrigin[0], this.terrainOrigin[1], this.terrain.width / 2, this.terrain.height / 2);

    const a: AnimCtx = { t, reduced: v.reduced, alpha };
    this.drawVehicles(w, a);

    // service markers in build mode
    if (v.mode === 'build') {
      for (const b of Object.values(w.buildings)) {
        const [sx, sy] = serviceTile(b);
        const [cx, cy] = iso(sx + 0.5, sy + 0.5);
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.beginPath(); ctx.ellipse(cx, cy, 6, 3, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    // conveyors: flat, under everything that stands in the yard
    const beltOffset = (id: string) => ((parseInt(id.slice(1), 10) % 3) - 1) * 2.5;
    for (const b of Object.values(w.belts)) {
      if (!w.buildings[b.src] || !w.buildings[b.dst]) continue;
      this.drawBeltPath(beltPolyline(w, b.src, b.dst, b.tiles), beltOffset(b.id), t, v.reduced, v.selectedBelt === b.id ? '#ffe27a' : null);
    }
    if (v.beltPreview) {
      const pv = v.beltPreview;
      for (const [x, y] of pv.tiles) poly(ctx, [iso(x, y), iso(x + 1, y), iso(x + 1, y + 1), iso(x, y + 1)], pv.ok ? 'rgba(255,226,122,0.22)' : 'rgba(229,72,77,0.25)');
      if (pv.tiles.length) this.drawBeltPath(beltPolyline(w, pv.src, pv.dst, pv.tiles), 0, t, true, pv.ok ? '#ffe27a' : '#e5484d', 0.7);
    }
    for (const id of [v.beltSrc, v.beltPreview?.dst]) {
      const b = id ? w.buildings[id] : null;
      if (b) poly(ctx, [iso(b.x, b.y), iso(b.x + 1, b.y), iso(b.x + 1, b.y + 1), iso(b.x, b.y + 1)], id === v.beltSrc ? 'rgba(143,209,122,0.3)' : 'rgba(255,226,122,0.3)', id === v.beltSrc ? '#8fd17a' : '#ffe27a', 2);
    }

    // hover and cursor
    const outline = (x: number, y: number, color: string, dash: number[] = []) => {
      ctx.setLineDash(dash);
      poly(ctx, [iso(x, y), iso(x + 1, y), iso(x + 1, y + 1), iso(x, y + 1)], null, color, 1.5);
      ctx.setLineDash([]);
    };
    if (v.cursor) outline(v.cursor[0], v.cursor[1], '#ffffff', [4, 3]);
    if (v.hover && v.mode !== 'build') outline(v.hover[0], v.hover[1], 'rgba(255,255,255,0.7)');

    // selection base
    const sel = v.selected?.kind === 'building' ? w.buildings[v.selected.id] : null;
    if (sel) {
      poly(ctx, [iso(sel.x, sel.y), iso(sel.x + 1, sel.y), iso(sel.x + 1, sel.y + 1), iso(sel.x, sel.y + 1)], 'rgba(255,240,170,0.25)', '#ffe27a', 2);
      const [sx, sy] = serviceTile(sel);
      outline(sx, sy, 'rgba(255,226,122,0.8)', [2, 2]);
    }

    // entities by depth
    type D = { d: number; draw: () => void };
    const list: D[] = [];
    for (const b of Object.values(w.buildings)) list.push({ d: b.x + b.y + 0.5, draw: () => drawBuilding(ctx, w, b, a) });
    for (const b of Object.values(w.belts)) {
      if (!b.items.length || !w.buildings[b.src] || !w.buildings[b.dst]) continue;
      const pts = beltPolyline(w, b.src, b.dst, b.tiles);
      const off = ((parseInt(b.id.slice(1), 10) % 3) - 1) * 2.5;
      for (let i = 0; i < b.items.length; i++) {
        const it = b.items[i];
        const ahead = i === 0 ? b.tiles.length * 1000 : b.items[i - 1].pos - BELT_SPACING;
        const pos = Math.min(ahead, it.pos + alpha * BELT_SPEED);
        const { p, dir } = pointAlong(pts, pos / 1000);
        list.push({ d: p[0] + p[1] - 0.45, draw: () => {
          const [sx, sy] = iso(p[0], p[1], 6);
          const [ax, ay] = iso(dir[0], dir[1]);
          const l = Math.hypot(ax, ay) || 1;
          drawItem(ctx, it.item, [sx + off, sy + off * 0.5], [ax / l, ay / l], 0.8);
        } });
      }
    }
    for (const wk of w.workers) {
      const [gx, gy] = this.workerGrid(w, wk, alpha);
      list.push({ d: gx + gy - 0.4, draw: () => this.drawWorker(w, wk, gx, gy, a) });
    }
    const gt = v.hover ?? v.cursor;
    if (v.mode === 'build' && gt && v.buildKind) {
      const [hx, hy] = gt;
      list.push({ d: hx + hy + 0.6, draw: () => drawGhost(ctx, v.buildKind!, hx, hy, v.buildRot, v.placeOk) });
    }
    list.sort((p, q) => p.d - q.d);
    for (const e of list) e.draw();

    if (sel) this.drawLinks(w, sel);
    this.drawBadges(w);
    const mk = v.marker ? w.buildings[v.marker] : null;
    if (mk) {
      const bounce = v.reduced ? 0 : Math.sin(t * 5) * 4;
      const [x, y] = iso(mk.x + 0.5, mk.y + 0.5, 58 + bounce);
      ctx.fillStyle = '#fff6dc';
      ctx.strokeStyle = '#1c1712';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x - 7, y - 10); ctx.lineTo(x + 7, y - 10); ctx.lineTo(x + 7, y - 2); ctx.lineTo(x + 12, y - 2); ctx.lineTo(x, y + 9); ctx.lineTo(x - 12, y - 2); ctx.lineTo(x - 7, y - 2); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }

    // particles and floaters
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 8 * dt;
      const k = 1 - p.life / p.max;
      if (k <= 0) continue;
      ctx.globalAlpha = k * 0.8;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1.5 - k * 0.5), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((p) => p.life < p.max);
    ctx.textAlign = 'center';
    ctx.font = 'bold 11px ui-sans-serif, system-ui';
    for (const f of this.floaters) {
      f.life -= dt;
      const rise = (1.6 - f.life) * 14;
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText(f.text, f.x + 1, f.y - rise + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y - rise);
    }
    ctx.globalAlpha = 1;
    this.floaters = this.floaters.filter((f) => f.life > 0);
    void r;
  }

  private drawBeltPath(pts: [number, number][], off: number, t: number, still: boolean, highlight: string | null, alpha = 1) {
    const ctx = this.ctx;
    const sp = pts.map(([x, y]) => { const [sx, sy] = iso(x, y, 3); return [sx + off, sy + off * 0.5] as [number, number]; });
    const path = () => { ctx.beginPath(); sp.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // frame and shadow
    path(); ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 12; ctx.translate(0, 2); ctx.stroke(); ctx.translate(0, -2);
    path(); ctx.strokeStyle = highlight ?? '#5d636a'; ctx.lineWidth = 10; ctx.stroke();
    path(); ctx.strokeStyle = '#2c2f33'; ctx.lineWidth = 7; ctx.stroke();
    // moving slats show direction
    path(); ctx.strokeStyle = '#4b5056'; ctx.lineWidth = 6; ctx.setLineDash([2, 4]);
    ctx.lineDashOffset = still ? 0 : -((t * 54) % 6);
    ctx.stroke();
    ctx.restore();
  }

  private drawWorker(w: World, wk: World['workers'][number], gx: number, gy: number, a: AnimCtx) {
    const ctx = this.ctx;
    const [x, y] = iso(gx, gy);
    const i = w.workers.indexOf(wk);
    const moving = wk.path.length > 0 && wk.handle === 0 && !wk.blockedReason;
    const bob = moving && !a.reduced ? Math.abs(Math.sin(a.t * 10 + i)) * 1.5 : 0;
    const crouch = wk.handle > 0 ? 2 : 0;
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath(); ctx.ellipse(x, y, 5, 2.5, 0, 0, Math.PI * 2); ctx.fill();
    // legs
    const stride = moving && !a.reduced ? Math.sin(a.t * 10 + i) * 2 : 0;
    ctx.strokeStyle = '#3b4a63';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 1.5, y - 7 + crouch); ctx.lineTo(x - 1.5 + stride, y - 0.5);
    ctx.moveTo(x + 1.5, y - 7 + crouch); ctx.lineTo(x + 1.5 - stride, y - 0.5);
    ctx.stroke();
    const top = y - 15 - bob + crouch;
    // torso + vest
    ctx.fillStyle = VESTS[i % VESTS.length];
    ctx.beginPath();
    ctx.moveTo(x - 3.5, top + 2); ctx.lineTo(x + 3.5, top + 2); ctx.lineTo(x + 3, top + 9); ctx.lineTo(x - 3, top + 9);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(x - 3.2, top + 5, 6.4, 1);
    // head + hat
    ctx.fillStyle = '#e2b48c';
    ctx.beginPath(); ctx.arc(x, top - 0.5, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f1c40f';
    ctx.beginPath(); ctx.ellipse(x, top - 2, 3.4, 2.2, 0, Math.PI, 0); ctx.fill();
    ctx.fillRect(x - 4, top - 2, 8, 1);
    if (wk.cargo) {
      const n = Math.min(wk.cargo.qty, 4);
      const items: ItemId[] = new Array(n).fill(wk.cargo.item);
      if (n === 1) drawItem(ctx, wk.cargo.item, [x + 1, top + 4], [0.89, 0.45], 0.9);
      else drawStack(ctx, { tx: gx - 0.5, ty: gy - 0.5, rot: 0 }, 0.55, 0.55, 18 + bob, items, 0.85);
    }
    if (wk.blockedReason) {
      ctx.fillStyle = '#e74c3c';
      ctx.font = 'bold 9px ui-sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('?', x, top - 7);
    }
  }

  private drawVehicles(w: World, a: AnimCtx) {
    const recv = Object.values(w.buildings).find((b) => b.kind === 'receiving')!;
    const driveIn = 2.5 * TPS;
    // log trucks use the near lane (y = -1); each queues behind its own pad
    const queue = new Map<string, number>();
    for (const t of w.trucks) {
      const pad = w.buildings[t.pad];
      if (!pad) continue;
      let gx: number | null = null;
      if (t.state === 'unloading') gx = pad.x;
      else if (t.state === 'enroute') {
        const left = t.arriveTick - w.tick;
        if (left > driveIn) continue;
        const q = queue.get(pad.id) ?? 0;
        gx = pad.x - Math.max(0, left / driveIn) * 8 - q * 2.2;
        if (left <= 0) { queue.set(pad.id, q + 1); gx = pad.x - 2.2 * (q + 1); }
      } else if (t.state === 'leaving') {
        gx = pad.x + (1 - t.timer / (2.5 * TPS)) * 10;
      }
      if (gx === null) continue;
      const load = t.logs.straight_log + t.logs.crooked_log;
      this.drawTruck(gx, -1, '#a8492f', load, t.state === 'leaving' ? 0 : load, a);
      if (t.state === 'unloading' && load > 0) {
        // a log rolls off the bed onto the pile
        const k = Math.max(0, Math.min(1, 1 - (t.timer - a.alpha) / UNLOAD_TICKS_PER_LOG));
        const fromX = gx + 0.3, fromY = -0.5, toX = pad.x + 0.5, toY = pad.y + 0.5;
        const px = fromX + (toX - fromX) * k, py = fromY + (toY - fromY) * k;
        const z = 12 * (1 - k) + Math.sin(k * Math.PI) * 8;
        drawItem(this.ctx, t.logs.straight_log >= t.logs.crooked_log ? 'straight_log' : 'crooked_log', iso(px, py, z), [0.89, 0.45], 1);
      }
    }
    // vans use the far lane (y = -2); each dock has its own route on a fixed schedule
    const interval = w.upgrades.includes('freight') ? 8 * TPS : VAN_INTERVAL;
    const vis = 1.8 * TPS;
    for (const ship of Object.values(w.buildings)) {
      const van = ship.kind === 'shipping' ? w.vans[ship.id] : null;
      if (!van) continue;
      const eta = van.nextTick - w.tick;
      const since = interval - eta;
      let vx: number | null = null;
      if (eta < vis) vx = ship.x + (eta / vis) * 9;
      else if (since < vis) vx = ship.x - (since / vis) * 12;
      if (vx !== null) this.drawVan(vx, -2, since < vis && w.tick - van.leftTick < vis ? van.carried : 0);
    }
    if (w.pickup) {
      const left = w.pickup.arriveTick - w.tick;
      if (left < driveIn) this.drawTruck(recv.x + 2 + Math.max(0, left / driveIn) * 8, -1, '#6f7a5a', 0, 0, a);
    }
  }

  private drawTruck(gx: number, gy: number, color: string, _load: number, logs: number, a: AnimCtx) {
    const ctx = this.ctx;
    const f = { tx: gx, ty: gy, rot: 0 };
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    const [sx, sy] = iso(gx + 0.5, gy + 0.5);
    ctx.beginPath(); ctx.ellipse(sx, sy, 34, 12, Math.atan2(16, 32), 0, Math.PI * 2); ctx.fill();
    prism(ctx, f, -0.6, 0.2, 1.0, 0.8, 4, 9, '#3d3a37'); // flatbed chassis
    prism(ctx, f, 1.0, 0.2, 1.55, 0.8, 4, 20, color); // cab
    prism(ctx, f, 1.3, 0.25, 1.56, 0.75, 13, 19, '#9cc3d5'); // windshield
    if (logs > 0) {
      const items: ItemId[] = new Array(logs).fill('straight_log').map((_, i) => (i % 2 ? 'crooked_log' : 'straight_log'));
      drawStack(ctx, f, 0.2, 0.5, 9, items, 1.25);
    }
    for (const u of [-0.35, 0.5, 1.3]) {
      const [wx, wy] = iso(gx + u, gy + 0.82, 3);
      ctx.fillStyle = '#1f1f1f';
      ctx.beginPath(); ctx.ellipse(wx, wy, 3.2, 3.6, 0, 0, Math.PI * 2); ctx.fill();
    }
    void a;
  }

  private drawVan(gx: number, gy: number, carried: number) {
    const ctx = this.ctx;
    const f = { tx: gx, ty: gy, rot: 0 };
    const [sx, sy] = iso(gx + 0.5, gy + 0.5);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath(); ctx.ellipse(sx, sy, 26, 10, Math.atan2(16, 32), 0, Math.PI * 2); ctx.fill();
    prism(ctx, f, -0.4, 0.2, 0.9, 0.8, 4, 22, '#ece6da');
    prism(ctx, f, -0.4, 0.2, 0.9, 0.8, 22, 23, '#d6cfbf');
    prism(ctx, f, -0.75, 0.2, -0.4, 0.8, 4, 15, '#2f6f9f');
    // logo stripe
    const [a0, b0] = iso(gx - 0.2, gy + 0.8, 14), [a1, b1] = iso(gx + 0.8, gy + 0.8, 14);
    ctx.strokeStyle = '#2f6f9f';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(a0, b0); ctx.lineTo(a1, b1); ctx.stroke();
    for (const u of [-0.55, 0.65]) {
      const [wx, wy] = iso(gx + u, gy + 0.82, 3);
      ctx.fillStyle = '#1f1f1f';
      ctx.beginPath(); ctx.ellipse(wx, wy, 3, 3.4, 0, 0, Math.PI * 2); ctx.fill();
    }
    void carried;
  }

  private drawLinks(w: World, sel: Building) {
    const ctx = this.ctx;
    const mine = new Set(Object.values(sel.buffers));
    const center = (bid: string): [number, number] | null => {
      const b = w.bufferList[bid];
      if (!b) return null;
      const bb = w.buildings[b.building];
      return iso(bb.x + 0.5, bb.y + 0.5, 12);
    };
    const curve = (p: [number, number], q: [number, number], color: string, dash: number[], lw: number) => {
      ctx.setLineDash(dash);
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      const mx = (p[0] + q[0]) / 2, my = Math.min(p[1], q[1]) - 24;
      ctx.quadraticCurveTo(mx, my, q[0], q[1]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(q[0], q[1], 2.5, 0, Math.PI * 2); ctx.fill();
    };
    // possible destinations for this station's outputs (faint)
    for (const bid of mine) {
      const src = w.bufferList[bid];
      if (!isSource(w, src)) continue;
      const accepts = BUILDINGS[sel.kind].buffers.find((d) => d.key === src.key)!.accepts;
      const seen = new Set<string>();
      for (const dst of Object.values(w.bufferList)) {
        if (seen.has(dst.building)) continue;
        if (accepts.some((i) => flowAllowed(w, src, dst, i))) {
          seen.add(dst.building);
          const p = center(src.id), q = center(dst.id);
          if (p && q) curve(p, q, 'rgba(255,255,255,0.35)', [3, 4], 1);
        }
      }
    }
    // live reservations
    for (const wk of w.workers) {
      const j = wk.job;
      if (!j || (!mine.has(j.src) && !mine.has(j.dst))) continue;
      const p = center(j.src), q = center(j.dst);
      if (p && q) curve(p, q, wk.cargo ? '#ffd166' : '#9be7ff', [], 1.8);
    }
  }

  private drawBadges(w: World) {
    const ctx = this.ctx;
    for (const b of Object.values(w.buildings)) {
      let kind: 'waste' | 'out' | 'starved' | 'paused' | 'full' | null = null;
      if (b.paused) kind = 'paused';
      else if (b.status === 'waste_blocked') kind = 'waste';
      else if (b.status === 'output_blocked') kind = 'out';
      else if (b.status === 'starved' && b.cycles > 0) kind = 'starved';
      else if (b.kind === 'scrapbay' || b.kind === 'shed' || b.kind === 'shipping') {
        const key = b.kind === 'shipping' ? 'stage' : 'store';
        const x = buf(w, b, key)!;
        if (Object.values(x.stock).reduce((s, n) => s + (n ?? 0), 0) + x.inbound >= x.capacity) kind = 'full';
      }
      if (!kind) continue;
      const [x, y] = iso(b.x + 0.5, b.y + 0.5, b.kind === 'press' ? 40 : 34);
      ctx.save();
      ctx.translate(x, y);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#1b1b1b';
      if (kind === 'waste') {
        ctx.fillStyle = '#e5484d';
        ctx.fillRect(-6, -6, 12, 12); ctx.strokeRect(-6, -6, 12, 12);
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.moveTo(-3, 3); ctx.lineTo(3, 3); ctx.lineTo(1, -3); ctx.closePath(); ctx.fill();
      } else if (kind === 'out' || kind === 'full') {
        ctx.fillStyle = '#f0a020';
        ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(7, 6); ctx.lineTo(-7, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1b1b1b';
        ctx.fillRect(-0.8, -3, 1.6, 5); ctx.fillRect(-0.8, 3.2, 1.6, 1.4);
      } else if (kind === 'starved') {
        ctx.fillStyle = 'rgba(240,240,240,0.9)';
        ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#333';
        for (const k of [-2.5, 0, 2.5]) { ctx.beginPath(); ctx.arc(k, 0, 0.9, 0, Math.PI * 2); ctx.fill(); }
      } else if (kind === 'paused') {
        ctx.fillStyle = '#8fa3b8';
        ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.fillRect(-2.5, -3, 1.8, 6); ctx.fillRect(0.7, -3, 1.8, 6);
      }
      ctx.restore();
    }
  }
}

export { TW, TH };
