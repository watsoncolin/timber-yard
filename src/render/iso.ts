export const TW = 64;
export const TH = 32;

/** Grid (x, y) and height z (px) to iso pixel coordinates. */
export function iso(x: number, y: number, z = 0): [number, number] {
  return [(x - y) * (TW / 2), (x + y) * (TH / 2) - z];
}

export function fromIso(sx: number, sy: number): [number, number] {
  const a = sx / (TW / 2), b = sy / (TH / 2);
  return [(a + b) / 2, (b - a) / 2];
}

/** Rotate tile-local (u, v) in [0,1]² so that canonical "front" (+v) faces the building's service side. */
export function rotLocal(rot: number, u: number, v: number): [number, number] {
  switch (rot & 3) {
    case 0: return [u, v];
    case 1: return [1 - v, u];
    case 2: return [1 - u, 1 - v];
    default: return [v, 1 - u];
  }
}

export function shade(color: string, amt: number): string {
  let r: number, g: number, b: number;
  if (color.startsWith('rgb')) [r, g, b] = color.slice(color.indexOf('(') + 1, -1).split(',').map(Number);
  else { const n = parseInt(color.slice(1), 16); r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255; }
  if (amt >= 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
  else { r *= 1 + amt; g *= 1 + amt; b *= 1 + amt; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export function poly(ctx: CanvasRenderingContext2D, pts: [number, number][], fill: string | null, stroke?: string, lw = 1) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

export interface Frame { tx: number; ty: number; rot: number }

/** Axis-aligned box in tile-local canonical coords, rotated with the building. */
export function prism(
  ctx: CanvasRenderingContext2D, f: Frame,
  u0: number, v0: number, u1: number, v1: number, z0: number, z1: number,
  color: string, opts: { top?: string; outline?: string } = {},
) {
  const [a0, b0] = rotLocal(f.rot, u0, v0);
  const [a1, b1] = rotLocal(f.rot, u1, v1);
  const x0 = f.tx + Math.min(a0, a1), x1 = f.tx + Math.max(a0, a1);
  const y0 = f.ty + Math.min(b0, b1), y1 = f.ty + Math.max(b0, b1);
  const P = (x: number, y: number, z: number) => iso(x, y, z);
  const ol = opts.outline ?? 'rgba(30,22,14,0.35)';
  if (z1 > z0) {
    poly(ctx, [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], shade(color, -0.12), ol, 0.6);
    poly(ctx, [P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)], shade(color, -0.3), ol, 0.6);
  }
  poly(ctx, [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], opts.top ?? shade(color, 0.08), ol, 0.6);
}

/** Screen point for tile-local canonical coords. */
export function at(f: Frame, u: number, v: number, z = 0): [number, number] {
  const [a, b] = rotLocal(f.rot, u, v);
  return iso(f.tx + a, f.ty + b, z);
}

/** Vertical cylinder centred at tile-local (u, v). */
export function cylinder(ctx: CanvasRenderingContext2D, f: Frame, u: number, v: number, r: number, z0: number, z1: number, color: string) {
  const [cx, cy0] = at(f, u, v, z0);
  const [, cy1] = at(f, u, v, z1);
  const rx = r * TW * 0.71, ry = r * TH * 0.71;
  ctx.fillStyle = shade(color, -0.2);
  ctx.beginPath();
  ctx.ellipse(cx, cy0, rx, ry, 0, 0, Math.PI);
  ctx.lineTo(cx - rx, cy1);
  ctx.ellipse(cx, cy1, rx, ry, 0, Math.PI, 0, true);
  ctx.closePath();
  ctx.fill();
  const g = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
  g.addColorStop(0, shade(color, 0.05));
  g.addColorStop(0.6, shade(color, -0.15));
  g.addColorStop(1, shade(color, -0.35));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.fillStyle = shade(color, 0.15);
  ctx.beginPath();
  ctx.ellipse(cx, cy1, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,22,14,0.35)';
  ctx.lineWidth = 0.6;
  ctx.stroke();
}
