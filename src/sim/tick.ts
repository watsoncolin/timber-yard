import { TPS, sec } from './content';
import type { Command, Fx, Result, World } from './types';
import { stepMachines, stepChutes, finalizeRemovals } from './machines';
import { stepBelts } from './belts';
import { dispatchIdle, stepWorkers, updateWaitAges } from './dispatch';
import { dayBoundary, shippingFull, stepPickup, stepStanding, stepTrucks, stepVan } from './logistics';
import { evaluateChapter } from './campaign';
import { apply } from './commands';
import { today } from './world';

const UTIL_BUCKET = sec(30);

/**
 * One fixed simulation step. Documented order:
 * trucks → machines → chutes → belts → workers → dispatch → van → pickup → standing orders → removals → stats →
 * clock advance → day boundary (deadlines, payroll, market, offers, chapter).
 */
export function step(w: World, fx?: Fx[]) {
  stepTrucks(w, fx);
  stepMachines(w, fx);
  stepChutes(w, fx);
  stepBelts(w, fx);
  stepWorkers(w, fx);
  // workers who were let go leave once their hands are empty
  if (w.workers.some((k) => k.leaving)) w.workers = w.workers.filter((k) => !(k.leaving && !k.job && !k.cargo && k.handle === 0));
  dispatchIdle(w);
  updateWaitAges(w);
  stepVan(w, fx);
  stepPickup(w);
  stepStanding(w);
  finalizeRemovals(w);
  recordStalls(w);
  w.tick++;
  dayBoundary(w, fx);
  if (w.tick % UTIL_BUCKET === 0) rotateUtil(w);
  if (w.tick % TPS === 0) evaluateChapter(w, fx);
}

function recordStalls(w: World) {
  const d = today(w);
  const inc = (k: keyof typeof d.stalls) => (d.stalls[k] = (d.stalls[k] ?? 0) + 1);
  for (const b of Object.values(w.buildings)) {
    if (b.status === 'starved' || b.status === 'output_blocked' || b.status === 'waste_blocked') inc(b.status);
  }
  if (shippingFull(w)) inc('shipping_full');
  const idle = w.workers.some((k) => !k.job && !k.cargo);
  if (!idle) {
    for (const b of Object.values(w.bufferList)) {
      if (b.waitSince >= 0 && w.tick - b.waitSince > sec(15)) { inc('worker_busy'); break; }
    }
  }
}

function rotateUtil(w: World) {
  const all = [...Object.values(w.buildings).map((b) => b.util), ...w.workers.map((k) => k.util)];
  for (const u of all) {
    u.past.push(u.cur);
    if (u.past.length > 3) u.past.shift();
    u.cur = {};
  }
}

/** Apply a command at the current tick boundary and record it for replay. */
export function issue(w: World, c: Command, rec?: { tick: number; cmd: Command }[]): Result {
  const r = apply(w, c);
  if (r.ok && rec) rec.push({ tick: w.tick, cmd: c });
  return r;
}

export function run(w: World, ticks: number, fx?: Fx[]) {
  for (let i = 0; i < ticks; i++) step(w, fx);
}
