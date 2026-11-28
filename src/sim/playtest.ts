// Playtest recording format and analysis. Pure: used by the game to record and by scripts to analyze.
import { BUILDINGS, ITEMS, SELLABLE, TPS, type SellableId, type StallCause } from './content';
import type { Command, World } from './types';
import { deserialize, serialize } from './save';
import { apply } from './commands';
import { step } from './tick';
import { utilShare } from './world';
import { topStall } from './status';

export type BottleneckChoice = StallCause | 'unsure' | 'skipped';

export const BOTTLENECK_CHOICES: { id: BottleneckChoice; label: string }[] = [
  { id: 'starved', label: 'Machines waiting for logs or inputs' },
  { id: 'waste_blocked', label: 'Offcuts / waste piling up' },
  { id: 'output_blocked', label: 'Finished goods piling up at machines' },
  { id: 'shipping_full', label: 'Shipping dock full' },
  { id: 'worker_busy', label: 'Not enough workers' },
  { id: 'unsure', label: 'Not sure' },
];

export interface DayRecord {
  day: number;
  cash: number; // end of day, after payroll
  revenue: number;
  spending: number;
  wages: number;
  net: number;
  shipped: Partial<Record<SellableId, number>>;
  contractsMissed: number;
  contractsDoneTotal: number;
  firstSaleSec: number | null;
  crewBusy: number; // 0..1 rolling
  machinesIdle: number; // 0..1 rolling
  stallSeconds: Partial<Record<StallCause, number>>;
  workers: number;
  stations: Record<string, number>; // kind -> count
}

export interface Answer {
  day: number;
  said: BottleneckChoice;
  note: string;
  measured: StallCause | null;
  measuredSeconds: number;
  realMs: number; // wall time spent answering
}

export interface PlaytestSession {
  kind: 'timber-yard-playtest';
  version: 1;
  id: string;
  tester: string;
  build: string;
  startedAt: string;
  scenario: string;
  seed: number;
  startTick: number;
  snapshot: string; // serialized save at session start
  commands: { tick: number; cmd: Command }[];
  days: DayRecord[];
  answers: Answer[];
  final: { tick: number; cash: number; realSeconds: number };
}

export interface PlaytestFile { kind: 'timber-yard-playtests'; exportedAt: string; sessions: PlaytestSession[] }

export function newSession(w: World, tester: string, build: string): PlaytestSession {
  return {
    kind: 'timber-yard-playtest', version: 1,
    id: `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    tester, build, startedAt: new Date().toISOString(),
    scenario: w.chapterFlags.fixture ? 'fixture' : 'campaign', seed: w.seed, startTick: w.tick,
    snapshot: serialize(w), commands: [], days: [], answers: [],
    final: { tick: w.tick, cash: w.cash, realSeconds: 0 },
  };
}

/** Metrics for the day that just ended. Call right after the day boundary. */
export function dayRecord(w: World): DayRecord | null {
  const d = w.days[w.days.length - 2];
  if (!d) return null;
  const crew = w.workers.map((k) => utilShare(k.util));
  const machines = Object.values(w.buildings).filter((b) => BUILDINGS[b.kind].recipes.length);
  const stations: Record<string, number> = {};
  for (const b of Object.values(w.buildings)) stations[b.kind] = (stations[b.kind] ?? 0) + 1;
  const stallSeconds: Partial<Record<StallCause, number>> = {};
  for (const [k, v] of Object.entries(d.stalls)) stallSeconds[k as StallCause] = Math.round((v ?? 0) / TPS);
  return {
    day: d.day, cash: w.cash, revenue: d.revenue, spending: d.spending, wages: d.wages,
    net: d.revenue - d.spending - d.wages, shipped: { ...d.shipped }, contractsMissed: d.contractsMissed,
    contractsDoneTotal: w.stats.contractsDone,
    firstSaleSec: d.firstSaleTick >= 0 ? Math.round((d.firstSaleTick % (90 * TPS)) / TPS) : null,
    crewBusy: crew.length ? crew.reduce((a, u) => a + (u.hauling ?? 0) + (u.walking ?? 0), 0) / crew.length : 0,
    machinesIdle: machines.length ? machines.reduce((a, b) => a + 1 - (utilShare(b.util).working ?? 0), 0) / machines.length : 0,
    stallSeconds, workers: w.workers.length, stations,
  };
}

export function measuredBottleneck(w: World): { cause: StallCause | null; seconds: number } {
  const t = topStall(w);
  return t ? { cause: t.cause, seconds: t.seconds } : { cause: null, seconds: 0 };
}

/** Rebuild the tester's world: load the start snapshot, then replay every command at its tick. */
export function replaySession(s: PlaytestSession, untilTick = s.final.tick): World {
  const w = deserialize(s.snapshot);
  let i = 0;
  const cmds = s.commands;
  while (w.tick < untilTick) {
    while (i < cmds.length && cmds[i].tick === w.tick) apply(w, cmds[i++].cmd);
    step(w);
  }
  while (i < cmds.length && cmds[i].tick === w.tick) apply(w, cmds[i++].cmd);
  return w;
}

export interface SessionSummary {
  id: string;
  tester: string;
  scenario: string;
  days: number;
  finalCash: number;
  bestDayNet: number;
  mainProduct: string;
  productMix: string;
  contractsDone: number;
  contractsMissed: number;
  answered: number;
  agreed: number;
  replayOk: boolean | null;
  timeline: string[]; // notable decisions
}

const DECISIONS: Partial<Record<Command['t'], (c: Command) => string>> = {
  place: (c) => `built ${(c as { kind: keyof typeof BUILDINGS }).kind}`,
  upgrade: (c) => `upgrade ${(c as { id: string }).id}`,
  hire: () => 'hired',
  fire: () => 'let a worker go',
  accept: () => 'accepted contract',
  policy: (c) => { const p = c as { item: string; mode: string }; return `${p.item} → ${p.mode}`; },
  recipeShare: (c) => { const p = c as { item: string; share: number }; return `${p.item} recipe share ${Math.round(p.share * 100)}%`; },
  move: () => 'moved a station',
  remove: () => 'removed a station',
};

export function summarize(s: PlaytestSession, verifyReplay = true): SessionSummary {
  const shipped: Record<string, number> = {};
  for (const d of s.days) for (const [k, v] of Object.entries(d.shipped)) shipped[k] = (shipped[k] ?? 0) + (v ?? 0);
  const total = Object.values(shipped).reduce((a, b) => a + b, 0) || 1;
  const mix = SELLABLE.filter((p) => shipped[p]).sort((a, b) => shipped[b] - shipped[a]);
  const answered = s.answers.filter((a) => a.said !== 'skipped' && a.said !== 'unsure');
  let replayOk: boolean | null = null;
  if (verifyReplay) {
    try { replayOk = replaySession(s).cash === s.final.cash; } catch { replayOk = false; }
  }
  return {
    id: s.id, tester: s.tester || '(anonymous)', scenario: s.scenario, days: s.days.length,
    finalCash: s.final.cash,
    bestDayNet: s.days.length ? Math.max(...s.days.map((d) => d.net)) : 0,
    mainProduct: mix[0] ? ITEMS[mix[0]].plural : '—',
    productMix: mix.map((p) => `${ITEMS[p].plural} ${Math.round((shipped[p] / total) * 100)}%`).join(', ') || '—',
    contractsDone: s.days.length ? s.days[s.days.length - 1].contractsDoneTotal : 0,
    contractsMissed: s.days.reduce((a, d) => a + d.contractsMissed, 0),
    answered: answered.length,
    agreed: answered.filter((a) => a.said === a.measured).length,
    replayOk,
    timeline: s.commands.map((c) => {
      const f = DECISIONS[c.cmd.t];
      return f ? `d${Math.floor(c.tick / (90 * TPS)) + 1} ${f(c.cmd)}` : '';
    }).filter(Boolean),
  };
}
