import { TPS, type MilestoneStat } from './content';
import type { Fx, World } from './types';
import { day, findKind, log } from './world';
import { addContract, offerContracts } from './market';
import { nextPayroll } from './logistics';

export function milestoneProgress(w: World, stat: MilestoneStat): number {
  switch (stat) {
    case 'deliveries': return w.stats.deliveries;
    case 'hauls': return w.stats.hauls;
    case 'sawCycles': return w.stats.sawCycles;
    case 'shippedUnits': return w.stats.shippedUnits;
    case 'wasteBlockedSec': return w.stats.wasteBlockedTicks / TPS;
    case 'daysPlayed': return day(w) - 1;
  }
}

export interface Objective { id: string; text: string; done: (w: World) => boolean; progress?: (w: World) => string }
export interface Chapter { n: number; title: string; intro: string; unlocks: string; objectives: Objective[] }

const linesShipped = (w: World, dayIdxFromEnd: number) => {
  const d = w.days[w.days.length - 1 - dayIdxFromEnd];
  if (!d) return 0;
  return Object.values(d.shipped).filter((n) => (n ?? 0) >= 4).length;
};
const dayProfit = (w: World, dayIdxFromEnd: number) => {
  const d = w.days[w.days.length - 1 - dayIdxFromEnd];
  return d ? d.revenue - d.spending - d.wages : 0;
};

export const CHAPTERS: Chapter[] = [
  {
    n: 1, title: 'Roadside yard',
    intro: 'An empty lot by the highway, one worker, $100. Place a splitter, order logs, and get firewood onto the van.',
    unlocks: 'Log splitter',
    objectives: [
      { id: 'splitter', text: 'Place a log splitter', done: (w) => findKind(w, 'splitter').length > 0 },
      { id: 'truck', text: 'Receive a truck of logs', done: (w) => w.stats.deliveries >= 1 },
      { id: 'ship', text: 'Ship 8 firewood', done: (w) => (w.stats.sold.firewood ?? 0) >= 8, progress: (w) => `${w.stats.sold.firewood ?? 0}/8` },
      { id: 'improve', text: 'Buy an improvement: land, a worker, or an upgrade', done: (w) => w.landBought > 0 || w.workers.length > 1 || w.stats.upgradesBought > 0 },
    ],
  },
  {
    n: 2, title: 'Small mill',
    intro: 'Hillside Hardware wants boards. A sawmill earns more from straight logs, but every cut leaves offcuts that need somewhere to go.',
    unlocks: 'Sawmill, scrap bay, mulch grinder, contracts',
    objectives: [
      { id: 'saw', text: 'Build a sawmill', done: (w) => findKind(w, 'sawmill').length > 0 },
      { id: 'stall', text: 'Clear a stalled machine so it resumes', done: (w) => w.stats.bottlenecksCleared >= 1 },
      { id: 'contract', text: 'Fulfill a contract before its deadline', done: (w) => w.stats.contractsDone >= 1, progress: (w) => `${w.stats.contractsDone}/1` },
      { id: 'boards', text: 'Ship 30 boards', done: (w) => (w.stats.sold.board ?? 0) >= 30, progress: (w) => `${w.stats.sold.board ?? 0}/30` },
    ],
  },
  {
    n: 3, title: 'Regional supplier',
    intro: 'More buyers, bigger orders, and a payroll that grows with you. Show you can deliver day after day.',
    unlocks: 'Pellet press, furniture bench, covered storage',
    objectives: [
      { id: 'land', text: 'Grow the yard to 30 plots', done: (w) => w.owned.filter((o) => o).length >= 30, progress: (w) => `${w.owned.filter((o) => o).length}/30` },
      { id: 'crew', text: 'Run a crew of 3', done: (w) => w.workers.length >= 3, progress: (w) => `${w.workers.length}/3` },
      {
        id: 'steady', text: 'Two days in a row with profit and 2+ product lines (4+ units each)',
        done: (w) => !!w.chapterFlags.steady,
      },
    ],
  },
  {
    n: 4, title: 'Established business',
    intro: 'Seasons turn and buyers remember you. Finish the year with loyal customers and money in the bank.',
    unlocks: 'Advanced machines: gang saw, drying kiln, woodshop, firewood processor. Sandbox continues after the year.',
    objectives: [
      { id: 'buyers', text: 'Three repeat buyers (2+ fulfilled contracts each)', done: (w) => Object.values(w.trust).filter((t) => t >= 2).length >= 3, progress: (w) => `${Object.values(w.trust).filter((t) => t >= 2).length}/3` },
      { id: 'year', text: 'Reach day 29 (one full year)', done: (w) => day(w) >= 29, progress: (w) => `day ${day(w)}/29` },
      { id: 'cash', text: 'Hold $750 beyond next payroll', done: (w) => w.cash >= nextPayroll(w) + 75000, progress: (w) => `$${Math.max(0, Math.floor((w.cash - nextPayroll(w)) / 100))}/750` },
    ],
  },
];

export function chapterDef(n: number) {
  return CHAPTERS[Math.min(n, CHAPTERS.length) - 1];
}

/** Called every second and at day boundaries. */
export function evaluateChapter(w: World, fx?: Fx[]) {
  // rolling flags
  if (linesShipped(w, 1) >= 2 && linesShipped(w, 2) >= 2 && dayProfit(w, 1) > 0 && dayProfit(w, 2) > 0) w.chapterFlags.steady = true;
  if (w.chapterFlags.fixture || w.chapterFlags.sandbox) return;
  const ch = chapterDef(w.chapter);
  if (!ch.objectives.every((o) => o.done(w))) return;
  if (w.chapter >= CHAPTERS.length) {
    w.chapterFlags.sandbox = true;
    log(w, 'chapter', 'Campaign complete. The yard is yours to run — sandbox continues.');
    fx?.push({ t: 'chapter', chapter: 5 });
    return;
  }
  w.chapter++;
  const next = chapterDef(w.chapter);
  log(w, 'chapter', `Chapter ${next.n} · ${next.title}. Unlocked: ${next.unlocks}.`);
  if (w.chapter === 2) {
    const d = day(w);
    addContract(w, { buyer: 'hillside', item: 'board', qty: 8, price: 1600, deadlineDay: d + 2, offerExpiresDay: d + 1, featured: true });
  }
  if (w.chapter === 3) offerContracts(w, day(w));
  fx?.push({ t: 'chapter', chapter: w.chapter });
}
