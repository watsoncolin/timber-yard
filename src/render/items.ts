import type { ItemId } from '../sim';
import { at, shade, type Frame } from './iso';

export const ITEM_COLORS: Record<ItemId, string> = {
  straight_log: '#8a5a33',
  crooked_log: '#6e4a2c',
  firewood: '#c89a62',
  board: '#e6c88e',
  offcut: '#a99a80',
  mulch: '#5a3b22',
  pellets: '#e8e4d8',
  bench: '#a8703e',
  dried_board: '#c48a4a',
  table: '#7a4a28',
};

type Dir = [number, number];

/** Draw a single unit centered at screen point p. `axis` is the screen direction of the item's long axis. */
export function drawItem(ctx: CanvasRenderingContext2D, item: ItemId, p: [number, number], axis: Dir, s = 1) {
  const [x, y] = p;
  const [ax, ay] = axis;
  const c = ITEM_COLORS[item];
  switch (item) {
    case 'straight_log':
    case 'crooked_log': {
      const L = 9 * s, r = 2.8 * s;
      const bend = item === 'crooked_log' ? 2.2 * s : 0;
      ctx.lineCap = 'round';
      ctx.strokeStyle = shade(c, -0.35);
      ctx.lineWidth = r * 2 + 1;
      ctx.beginPath();
      ctx.moveTo(x - ax * L, y - ay * L);
      ctx.quadraticCurveTo(x, y - bend, x + ax * L, y + ay * L);
      ctx.stroke();
      ctx.strokeStyle = c;
      ctx.lineWidth = r * 2 - 0.5;
      ctx.stroke();
      ctx.strokeStyle = shade(c, 0.18);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - ax * L * 0.8, y - ay * L * 0.8 - r * 0.6);
      ctx.quadraticCurveTo(x, y - bend - r * 0.6, x + ax * L * 0.8, y + ay * L * 0.8 - r * 0.6);
      ctx.stroke();
      // cut end
      ctx.fillStyle = '#e0c08f';
      ctx.beginPath();
      ctx.ellipse(x + ax * L, y + ay * L, r * 0.75, r, Math.atan2(ay, ax), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = shade(c, -0.3);
      ctx.lineWidth = 0.7;
      ctx.stroke();
      ctx.lineCap = 'butt';
      return;
    }
    case 'firewood': {
      // split wedge: a triangle prism
      const L = 5 * s;
      ctx.fillStyle = shade(c, -0.2);
      ctx.beginPath();
      ctx.moveTo(x - ax * L, y - ay * L);
      ctx.lineTo(x + ax * L, y + ay * L);
      ctx.lineTo(x + ax * L, y + ay * L - 3.5 * s);
      ctx.lineTo(x - ax * L, y - ay * L - 3.5 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#e8cc9a';
      ctx.beginPath();
      ctx.moveTo(x + ax * L - 2 * s, y + ay * L + 1 * s);
      ctx.lineTo(x + ax * L + 2.2 * s, y + ay * L);
      ctx.lineTo(x + ax * L, y + ay * L - 3.8 * s);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = shade(c, -0.45);
      ctx.lineWidth = 0.5;
      ctx.stroke();
      return;
    }
    case 'board':
    case 'dried_board': {
      const L = 10 * s, wd = 3 * s;
      const nx = -ay, ny = ax * 0.5;
      const pts: [number, number][] = [
        [x - ax * L - nx * wd, y - ay * L - ny * wd],
        [x + ax * L - nx * wd, y + ay * L - ny * wd],
        [x + ax * L + nx * wd, y + ay * L + ny * wd],
        [x - ax * L + nx * wd, y - ay * L + ny * wd],
      ];
      ctx.fillStyle = shade(c, -0.25);
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py + 1.5 * s) : ctx.moveTo(px, py + 1.5 * s)));
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = c;
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = shade(c, -0.15);
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(x - ax * L * 0.7, y - ay * L * 0.7);
      ctx.lineTo(x + ax * L * 0.5, y + ay * L * 0.5);
      ctx.stroke();
      if (item === 'dried_board') {
        // kiln stamp: a dark band reads as "treated" at a glance
        ctx.fillStyle = '#4a2c14';
        ctx.fillRect(x - 1.2 * s, y - 1.6 * s, 2.4 * s, 2 * s);
      }
      return;
    }
    case 'offcut': {
      // irregular wedge chunk: reads as scrap, not product
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(x - 4.5 * s, y + 1.5 * s);
      ctx.lineTo(x + 3.5 * s, y + 2.5 * s);
      ctx.lineTo(x + 1.5 * s, y - 4 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = shade(c, -0.3);
      ctx.beginPath();
      ctx.moveTo(x + 3 * s, y + 2 * s);
      ctx.lineTo(x + 1.5 * s, y - 4 * s);
      ctx.lineTo(x + 4.5 * s, y - 1 * s);
      ctx.closePath();
      ctx.fill();
      return;
    }
    case 'mulch':
    case 'pellets': {
      const w = 5 * s, h = 6 * s;
      ctx.fillStyle = shade(c, -0.25);
      roundRect(ctx, x - w + 1, y - h + 1, w * 2, h, 2.5 * s);
      ctx.fill();
      ctx.fillStyle = c;
      roundRect(ctx, x - w, y - h, w * 2 - 1, h - 0.5, 2.5 * s);
      ctx.fill();
      ctx.fillStyle = item === 'mulch' ? '#7fa34a' : '#3d6fb0';
      ctx.fillRect(x - w + 1, y - h * 0.62, w * 2 - 3, 2 * s);
      return;
    }
    case 'table': {
      const L = 9 * s, D = 4 * s;
      const nx = -ay, ny = ax * 0.5;
      ctx.strokeStyle = shade(c, -0.35);
      ctx.lineWidth = 1.5 * s;
      for (const [a, b] of [[-0.8, -1], [0.8, -1], [-0.8, 1], [0.8, 1]]) {
        const px = x + ax * L * a + nx * D * b, py = y + ay * L * a + ny * D * b;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py - 7 * s); ctx.stroke();
      }
      const top = (k: number): [number, number][] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + ax * L * a + nx * D * b, y + ay * L * a + ny * D * b - 7 * s - k] as [number, number]);
      ctx.fillStyle = shade(c, -0.2);
      ctx.beginPath(); top(0).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); ctx.fill();
      ctx.fillStyle = c;
      ctx.beginPath(); top(1.6 * s).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); ctx.fill();
      return;
    }
    case 'bench': {
      const L = 8 * s;
      ctx.strokeStyle = shade(c, -0.4);
      ctx.lineWidth = 1.4 * s;
      for (const k of [-0.75, 0.75]) {
        ctx.beginPath();
        ctx.moveTo(x + ax * L * k, y + ay * L * k);
        ctx.lineTo(x + ax * L * k, y + ay * L * k - 5 * s);
        ctx.stroke();
      }
      ctx.strokeStyle = c;
      ctx.lineWidth = 3 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - ax * L, y - ay * L - 5 * s);
      ctx.lineTo(x + ax * L, y + ay * L - 5 * s);
      ctx.stroke();
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      ctx.moveTo(x - ax * L, y - ay * L - 10 * s);
      ctx.lineTo(x + ax * L, y + ay * L - 10 * s);
      ctx.stroke();
      ctx.lineCap = 'butt';
      return;
    }
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

interface StackShape { cols: number; rows: number; du: number; dv: number; dz: number; offset?: boolean }
const STACKS: Record<ItemId, StackShape> = {
  straight_log: { cols: 1, rows: 3, du: 0.3, dv: 0.09, dz: 4.5, offset: true },
  crooked_log: { cols: 1, rows: 3, du: 0.3, dv: 0.09, dz: 4.5, offset: true },
  firewood: { cols: 2, rows: 2, du: 0.12, dv: 0.09, dz: 3.6 },
  board: { cols: 1, rows: 2, du: 0.3, dv: 0.1, dz: 1.8 },
  offcut: { cols: 2, rows: 2, du: 0.1, dv: 0.08, dz: 3.2 },
  mulch: { cols: 2, rows: 2, du: 0.12, dv: 0.11, dz: 5 },
  pellets: { cols: 2, rows: 2, du: 0.12, dv: 0.11, dz: 5 },
  bench: { cols: 1, rows: 2, du: 0.3, dv: 0.16, dz: 0 },
  dried_board: { cols: 1, rows: 2, du: 0.3, dv: 0.1, dz: 1.8 },
  table: { cols: 1, rows: 1, du: 0.3, dv: 0.2, dz: 0 },
};

/** Draw n units of a mixed stack at canonical (u, v) on a frame. Long items lie along canonical u. */
export function drawStack(ctx: CanvasRenderingContext2D, f: Frame, u: number, v: number, z: number, items: ItemId[], s = 1) {
  if (items.length === 0) return;
  const p0 = at(f, 0, 0), p1 = at(f, 1, 0);
  const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const axis: Dir = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len];
  const shape = STACKS[items[0]];
  const per = shape.cols * shape.rows;
  // draw back-to-front within each layer
  const slots: { u: number; v: number; z: number; i: number }[] = [];
  items.forEach((_, i) => {
    const layer = Math.floor(i / per);
    const k = i % per;
    const c = k % shape.cols, r = Math.floor(k / shape.cols);
    const off = shape.offset && layer % 2 ? shape.dv / 2 : 0;
    const uu = u + (c - (shape.cols - 1) / 2) * shape.du;
    const vv = v + (r - (shape.rows - 1) / 2) * shape.dv + off;
    slots.push({ u: uu, v: vv, z: z + layer * shape.dz + (shape.dz === 0 ? layer * 6 : 0), i });
  });
  slots.sort((a, b) => a.z - b.z || depthOf(f, a.u, a.v) - depthOf(f, b.u, b.v));
  for (const sl of slots) drawItem(ctx, items[sl.i], at(f, sl.u, sl.v, sl.z), axis, s);
}

function depthOf(f: Frame, u: number, v: number) {
  const [x, y] = at(f, u, v);
  return y + x * 0.001;
}
