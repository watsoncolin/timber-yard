import type { Building, ItemId, World } from '../sim';
import { buf } from '../sim';
import { at, cylinder, poly, prism, shade, type Frame } from './iso';
import { drawStack } from './items';

export interface AnimCtx { t: number; reduced: boolean; alpha: number }

const STEEL = '#6f747a';
const PAD = '#aea796';

export const KIND_COLORS: Record<string, string> = {
  splitter: '#d4622c',
  sawmill: '#3c7d69',
  scrapbay: '#8d8a84',
  grinder: '#e0ad35',
  press: '#4a6fa5',
  bench: '#9b6b3d',
  shed: '#8c4a32',
  gangsaw: '#8f2f2b',
  kiln: '#9c5236',
  woodshop: '#4f7a7a',
  processor: '#c94a2a',
  receiving: '#7d7466',
  shipping: '#5b4a3a',
};

function expand(counts: Partial<Record<ItemId, number>>, order?: ItemId[]): ItemId[] {
  const out: ItemId[] = [];
  const keys = order ?? (Object.keys(counts) as ItemId[]);
  for (const k of keys) for (let i = 0; i < (counts[k] ?? 0); i++) out.push(k);
  return out;
}

function stockOf(w: World, b: Building, key: string): ItemId[] {
  const x = buf(w, b, key);
  return x ? expand(x.stock, ['straight_log', 'crooked_log', 'firewood', 'board', 'offcut', 'mulch', 'pellets', 'bench', 'dried_board', 'table']) : [];
}

function progress(b: Building, a: AnimCtx): number {
  if (!b.cycle) return 0;
  return Math.min(1, (b.cycle.total - b.cycle.left + a.alpha) / b.cycle.total);
}

function pad(ctx: CanvasRenderingContext2D, f: Frame, color = PAD) {
  prism(ctx, f, 0.04, 0.04, 0.96, 0.96, 0, 2, color);
}

type Part = { d: number; draw: () => void };

/** Sort sub-parts back to front by their canonical position after rotation. */
function drawParts(f: Frame, parts: Part[]) {
  const key = (p: Part) => p.d;
  parts.sort((a, b) => key(a) - key(b));
  for (const p of parts) p.draw();
  void f;
}
const depth = (f: Frame, u: number, v: number) => { const [x, y] = at(f, u, v); return y + x * 0.0001; };

export function drawBuilding(ctx: CanvasRenderingContext2D, w: World, b: Building, a: AnimCtx) {
  const f: Frame = { tx: b.x, ty: b.y, rot: b.rot };
  const p = progress(b, a);
  const working = b.status === 'working' && !a.reduced;
  ctx.save();
  if (b.removing) ctx.globalAlpha = 0.55;
  switch (b.kind) {
    case 'receiving': return void (drawReceiving(ctx, w, b, f), ctx.restore());
    case 'shipping': return void (drawShipping(ctx, w, b, f), ctx.restore());
  }
  pad(ctx, f);
  const parts: Part[] = [];
  const stack = (key: string, u: number, v: number, z = 2) => parts.push({ d: depth(f, u, v), draw: () => drawStack(ctx, f, u, v, z, stockOf(w, b, key)) });
  const box = (u0: number, v0: number, u1: number, v1: number, z0: number, z1: number, c: string, top?: string) =>
    parts.push({ d: depth(f, (u0 + u1) / 2, (v0 + v1) / 2), draw: () => prism(ctx, f, u0, v0, u1, v1, z0, z1, c, { top }) });

  switch (b.kind) {
    case 'splitter': {
      const c = KIND_COLORS.splitter;
      parts.push({ d: depth(f, 0.5, 0.42), draw: () => {
        prism(ctx, f, 0.6, 0.12, 0.86, 0.3, 2, 13, shade(c, -0.15)); // engine
        cylinder(ctx, f, 0.8, 0.16, 0.025, 13, 19, '#3a3a3a'); // exhaust
        prism(ctx, f, 0.16, 0.38, 0.84, 0.52, 2, 9, STEEL);
        prism(ctx, f, 0.13, 0.35, 0.3, 0.55, 9, 16, c);
        const ext = working ? (p < 0.8 ? p / 0.8 : 1 - (p - 0.8) / 0.2) : 0;
        const r = 0.3 + ext * 0.34;
        prism(ctx, f, 0.3, 0.42, r, 0.48, 11, 14, '#b9bcc0');
        prism(ctx, f, r, 0.38, r + 0.07, 0.52, 9, 16, c);
        prism(ctx, f, 0.76, 0.4, 0.84, 0.5, 9, 19, '#4b4f55');
        if (b.cycle && p < 0.8) drawStack(ctx, f, 0.58 + ext * 0.04, 0.45, 9, [b.cycle.consumed.straight_log ? 'straight_log' : 'crooked_log']);
      } });
      stack('in', 0.27, 0.78);
      stack('out', 0.74, 0.8);
      break;
    }
    case 'sawmill': {
      const c = KIND_COLORS.sawmill;
      parts.push({ d: depth(f, 0.5, 0.46), draw: () => {
        prism(ctx, f, 0.05, 0.4, 0.95, 0.58, 2, 10, STEEL);
        prism(ctx, f, 0.05, 0.42, 0.95, 0.44, 10, 11, '#9aa0a6');
        prism(ctx, f, 0.05, 0.54, 0.95, 0.56, 10, 11, '#9aa0a6');
        if (b.cycle) {
          const u = 0.12 + p * 0.76;
          const item: ItemId = b.cycle.consumed.straight_log ? 'straight_log' : 'crooked_log';
          if (u < 0.5) drawStack(ctx, f, u, 0.49, 11, [item]);
          else drawStack(ctx, f, u, 0.49, 11, ['board']);
        }
        prism(ctx, f, 0.44, 0.36, 0.6, 0.62, 10, 21, c);
        prism(ctx, f, 0.44, 0.36, 0.6, 0.62, 21, 23, shade(c, 0.25));
        // blade peeking out the front of the hood
        const [bx, by] = at(f, 0.52, 0.62, 13);
        ctx.save();
        ctx.translate(bx, by);
        ctx.scale(1, 0.85);
        ctx.fillStyle = '#c9ced3';
        ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#555';
        ctx.lineWidth = 0.8;
        const spin = working ? a.t * 30 : 0;
        for (let k = 0; k < 6; k++) {
          const ang = spin + (k * Math.PI) / 3;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(ang) * 5, Math.sin(ang) * 5); ctx.stroke();
        }
        ctx.restore();
      } });
      // waste bin: grey hopper with hazard stripe, distinct from product racks
      parts.push({ d: depth(f, 0.82, 0.18), draw: () => {
        prism(ctx, f, 0.66, 0.05, 0.96, 0.32, 2, 8, '#55606a');
        prism(ctx, f, 0.66, 0.05, 0.96, 0.08, 8, 12, '#e3b23c');
        drawStack(ctx, f, 0.81, 0.19, 8, stockOf(w, b, 'waste'));
      } });
      stack('in', 0.18, 0.8);
      stack('out', 0.76, 0.82);
      break;
    }
    case 'scrapbay': {
      const c = KIND_COLORS.scrapbay;
      box(0.08, 0.08, 0.92, 0.17, 2, 14, c);
      box(0.08, 0.08, 0.17, 0.88, 2, 11, c);
      parts.push({ d: depth(f, 0.5, 0.5), draw: () => {
        const items = stockOf(w, b, 'store');
        drawStack(ctx, f, 0.5, 0.5, 2, items);
      } });
      parts.push({ d: depth(f, 0.88, 0.5) + 1, draw: () => {
        prism(ctx, f, 0.83, 0.08, 0.92, 0.88, 2, 11, c);
        prism(ctx, f, 0.83, 0.08, 0.92, 0.88, 11, 12, '#e3b23c');
      } });
      break;
    }
    case 'grinder': {
      const c = KIND_COLORS.grinder;
      const jitter = working ? Math.sin(a.t * 70) * 0.6 : 0;
      parts.push({ d: depth(f, 0.5, 0.45), draw: () => {
        ctx.save();
        ctx.translate(jitter, 0);
        prism(ctx, f, 0.28, 0.24, 0.72, 0.6, 2, 13, c);
        // funnel: wider box with dark mouth
        prism(ctx, f, 0.2, 0.16, 0.8, 0.68, 13, 22, shade(c, -0.05), { top: '#2e2a24' });
        prism(ctx, f, 0.25, 0.21, 0.75, 0.63, 21.9, 22, '#2e2a24', { top: '#1f1c18' });
        // discharge chute
        prism(ctx, f, 0.62, 0.6, 0.76, 0.78, 3, 7, STEEL);
        ctx.restore();
      } });
      stack('in', 0.18, 0.82);
      stack('out', 0.82, 0.86);
      break;
    }
    case 'press': {
      const c = KIND_COLORS.press;
      parts.push({ d: depth(f, 0.32, 0.32), draw: () => cylinder(ctx, f, 0.32, 0.3, 0.17, 2, 30, c) });
      parts.push({ d: depth(f, 0.72, 0.42), draw: () => {
        prism(ctx, f, 0.55, 0.26, 0.9, 0.6, 2, 15, shade(c, -0.1));
        const lift = working ? Math.abs(Math.sin(p * Math.PI * 3)) * 5 : 0;
        prism(ctx, f, 0.68, 0.38, 0.76, 0.46, 15, 22 + lift, '#b9bcc0');
        prism(ctx, f, 0.62, 0.32, 0.82, 0.52, 22 + lift, 25 + lift, c);
      } });
      stack('in', 0.2, 0.82);
      stack('out', 0.75, 0.84);
      break;
    }
    case 'bench': {
      const c = KIND_COLORS.bench;
      parts.push({ d: depth(f, 0.5, 0.42), draw: () => {
        for (const [u, v] of [[0.17, 0.3], [0.79, 0.3], [0.17, 0.5], [0.79, 0.5]]) prism(ctx, f, u, v, u + 0.04, v + 0.04, 2, 11, shade(c, -0.3));
        prism(ctx, f, 0.14, 0.28, 0.86, 0.56, 11, 13, c, { top: '#c79a63' });
        // pegboard
        prism(ctx, f, 0.14, 0.12, 0.86, 0.16, 2, 26, '#7b6a55');
        if (b.cycle) drawStack(ctx, f, 0.5, 0.42, 13, p > 0.6 ? ['bench'] : ['board', 'board']);
      } });
      stack('in', 0.22, 0.8);
      stack('out', 0.76, 0.82);
      break;
    }
    case 'gangsaw': {
      const c = KIND_COLORS.gangsaw;
      parts.push({ d: depth(f, 0.5, 0.46), draw: () => {
        prism(ctx, f, 0.04, 0.38, 0.96, 0.6, 2, 11, STEEL);
        if (b.cycle) drawStack(ctx, f, 0.1 + p * 0.8, 0.49, 12, [p < 0.5 ? 'straight_log' : 'board']);
        // twin hoods read as "bigger saw" from far away
        for (const u0 of [0.3, 0.58]) {
          prism(ctx, f, u0, 0.33, u0 + 0.14, 0.64, 11, 24, c);
          prism(ctx, f, u0, 0.33, u0 + 0.14, 0.64, 24, 26, shade(c, 0.25));
          const [bx, by] = at(f, u0 + 0.07, 0.64, 15);
          ctx.save(); ctx.translate(bx, by); ctx.scale(1, 0.85);
          ctx.fillStyle = '#c9ced3'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#555'; ctx.lineWidth = 0.8;
          const spin = working ? a.t * 36 : 0;
          for (let k = 0; k < 6; k++) { const ang = spin + (k * Math.PI) / 3; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(ang) * 5, Math.sin(ang) * 5); ctx.stroke(); }
          ctx.restore();
        }
      } });
      parts.push({ d: depth(f, 0.82, 0.18), draw: () => {
        prism(ctx, f, 0.66, 0.05, 0.96, 0.3, 2, 8, '#55606a');
        prism(ctx, f, 0.66, 0.05, 0.96, 0.08, 8, 12, '#e3b23c');
        drawStack(ctx, f, 0.81, 0.18, 8, stockOf(w, b, 'waste'));
      } });
      stack('in', 0.16, 0.82);
      stack('out', 0.78, 0.84);
      break;
    }
    case 'kiln': {
      const c = KIND_COLORS.kiln;
      parts.push({ d: depth(f, 0.5, 0.32), draw: () => {
        cylinder(ctx, f, 0.78, 0.16, 0.07, 2, 34, '#6a3a28'); // chimney
        prism(ctx, f, 0.1, 0.08, 0.9, 0.58, 2, 22, c);
        prism(ctx, f, 0.08, 0.06, 0.92, 0.6, 22, 25, shade(c, -0.25));
        // loading door glows while firing
        prism(ctx, f, 0.36, 0.58, 0.64, 0.6, 4, 17, working ? '#e8742c' : '#3a2a22');
        if (working && !a.reduced) {
          const [sx, sy] = at(f, 0.78, 0.16, 36 + ((a.t * 12) % 10));
          ctx.fillStyle = 'rgba(200,200,200,0.35)';
          ctx.beginPath(); ctx.arc(sx, sy, 4 + ((a.t * 3) % 3), 0, Math.PI * 2); ctx.fill();
        }
      } });
      stack('in', 0.18, 0.82);
      stack('fuel', 0.5, 0.86);
      stack('out', 0.82, 0.82);
      break;
    }
    case 'woodshop': {
      const c = KIND_COLORS.woodshop;
      parts.push({ d: depth(f, 0.5, 0.3), draw: () => {
        prism(ctx, f, 0.08, 0.06, 0.92, 0.14, 2, 28, shade(c, -0.1)); // back wall
        prism(ctx, f, 0.08, 0.06, 0.14, 0.56, 2, 28, shade(c, -0.15)); // side wall
        prism(ctx, f, 0.24, 0.24, 0.76, 0.48, 9, 11, '#b98a55', { top: '#d4a970' }); // workbench
        for (const [u, v] of [[0.26, 0.26], [0.72, 0.26], [0.26, 0.44], [0.72, 0.44]]) prism(ctx, f, u, v, u + 0.03, v + 0.03, 2, 9, '#6e4a2a');
        if (b.cycle) drawStack(ctx, f, 0.5, 0.36, 11, p > 0.7 ? ['table'] : ['dried_board', 'dried_board']);
      } });
      parts.push({ d: 9998, draw: () => {
        ctx.save(); ctx.globalAlpha *= 0.94;
        prism(ctx, f, 0.04, 0.02, 0.96, 0.6, 28, 31, c, { top: shade(c, 0.12) });
        ctx.restore();
      } });
      stack('in', 0.22, 0.82);
      stack('out', 0.76, 0.84);
      break;
    }
    case 'processor': {
      const c = KIND_COLORS.processor;
      const jit = working ? Math.sin(a.t * 50) * 0.4 : 0;
      parts.push({ d: depth(f, 0.5, 0.4), draw: () => {
        ctx.save(); ctx.translate(jit, 0);
        prism(ctx, f, 0.1, 0.36, 0.62, 0.5, 2, 8, STEEL); // infeed trough
        prism(ctx, f, 0.55, 0.22, 0.88, 0.58, 2, 18, c); // processing head
        prism(ctx, f, 0.6, 0.27, 0.83, 0.53, 18, 21, shade(c, 0.2));
        prism(ctx, f, 0.86, 0.32, 0.96, 0.48, 8, 14, '#4b4f55'); // discharge chute
        if (b.cycle) drawStack(ctx, f, 0.2 + p * 0.3, 0.43, 8, [b.cycle.consumed.straight_log ? 'straight_log' : 'crooked_log']);
        ctx.restore();
      } });
      stack('in', 0.22, 0.8);
      stack('out', 0.78, 0.82);
      break;
    }
    case 'shed': {
      const c = KIND_COLORS.shed;
      box(0.08, 0.08, 0.13, 0.13, 2, 26, '#6e5a44');
      box(0.87, 0.08, 0.92, 0.13, 2, 26, '#6e5a44');
      parts.push({ d: depth(f, 0.5, 0.45), draw: () => drawStack(ctx, f, 0.5, 0.45, 2, stockOf(w, b, 'store').slice(0, 12)) });
      parts.push({ d: 9999, draw: () => {
        prism(ctx, f, 0.87, 0.82, 0.92, 0.87, 2, 26, '#6e5a44');
        prism(ctx, f, 0.08, 0.82, 0.13, 0.87, 2, 26, '#6e5a44');
        ctx.save();
        ctx.globalAlpha *= 0.92;
        prism(ctx, f, 0.03, 0.03, 0.97, 0.92, 26, 29, c, { top: shade(c, 0.1) });
        ctx.restore();
        ctx.strokeStyle = 'rgba(0,0,0,0.18)';
        ctx.lineWidth = 0.6;
        for (let k = 1; k < 8; k++) {
          const u = 0.03 + (k * 0.94) / 8;
          const [x0, y0] = at(f, u, 0.03, 29), [x1, y1] = at(f, u, 0.92, 29);
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        }
      } });
      break;
    }
  }
  drawParts(f, parts);
  ctx.restore();
}

function drawReceiving(ctx: CanvasRenderingContext2D, w: World, b: Building, f: Frame) {
  pad(ctx, f, '#9d978a');
  // painted bay lines
  ctx.strokeStyle = '#e8cf6a';
  ctx.lineWidth = 1.2;
  for (const u of [0.1, 0.9]) {
    const [x0, y0] = at(f, u, 0.1, 2), [x1, y1] = at(f, u, 0.9, 2);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
  const items = stockOf(w, b, 'pile');
  const half = Math.ceil(items.length / 2);
  // chocks
  prism(ctx, f, 0.12, 0.3, 0.16, 0.7, 2, 6, '#5a4632');
  prism(ctx, f, 0.84, 0.3, 0.88, 0.7, 2, 6, '#5a4632');
  drawStack(ctx, f, 0.34, 0.5, 2, items.slice(0, half));
  drawStack(ctx, f, 0.66, 0.5, 2, items.slice(half));
}

function drawShipping(ctx: CanvasRenderingContext2D, w: World, b: Building, f: Frame) {
  pad(ctx, f, '#9d978a');
  prism(ctx, f, 0.06, 0.06, 0.94, 0.16, 2, 30, '#6d6a63');
  // roll-up door
  prism(ctx, f, 0.25, 0.16, 0.75, 0.17, 4, 24, '#b6a68a');
  ctx.strokeStyle = 'rgba(0,0,0,0.2)';
  ctx.lineWidth = 0.6;
  for (let z = 6; z < 24; z += 3) {
    const [x0, y0] = at(f, 0.25, 0.17, z), [x1, y1] = at(f, 0.75, 0.17, z);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
  // pallets
  prism(ctx, f, 0.12, 0.3, 0.48, 0.66, 2, 5, '#b48a55');
  prism(ctx, f, 0.52, 0.3, 0.88, 0.66, 2, 5, '#b48a55');
  const items = stockOf(w, b, 'stage');
  const half = Math.ceil(items.length / 2);
  drawStack(ctx, f, 0.3, 0.48, 5, items.slice(0, half));
  drawStack(ctx, f, 0.7, 0.48, 5, items.slice(half));
}

/** Ghost shape used for placement preview. */
export function drawGhost(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, rot: number, ok: boolean) {
  const f: Frame = { tx: x, ty: y, rot };
  ctx.save();
  ctx.globalAlpha = 0.6;
  const c = ok ? KIND_COLORS[kind] ?? '#888888' : '#c0392b';
  prism(ctx, f, 0.08, 0.08, 0.92, 0.92, 0, kind === 'press' || kind === 'kiln' ? 26 : kind === 'shed' || kind === 'woodshop' ? 28 : 14, c);
  ctx.restore();
  // front marker
  const [x0, y0] = at(f, 0.3, 0.98), [x1, y1] = at(f, 0.7, 0.98), [x2, y2] = at(f, 0.5, 1.25);
  poly(ctx, [[x0, y0], [x1, y1], [x2, y2]], ok ? 'rgba(255,255,255,0.85)' : 'rgba(255,120,120,0.85)');
}
