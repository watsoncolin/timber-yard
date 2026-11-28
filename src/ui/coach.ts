import { BUILDINGS, findKind, logsOnHand, utilShare, type Building, type World } from '../sim';
import type { Tool } from './ui';

/**
 * Onboarding: one short "next step" at a time, chosen from what the yard is doing.
 * Hints point at a tool button or a station. Players can dismiss any hint, or turn hints off.
 */
export interface Hint {
  id: string;
  text: string;
  tool?: Tool; // tool button to pulse
  building?: (w: World) => Building | undefined; // station to mark in the yard
  when: (w: World) => boolean; // relevant now
  done: (w: World) => boolean; // completed
  urgent?: boolean;
}

const has = (w: World, k: Building['kind']) => findKind(w, k).length > 0;
const stalled = (w: World, s: Building['status']) => Object.values(w.buildings).find((b) => b.status === s);
const sold = (w: World, i: 'firewood' | 'board') => w.stats.sold[i] ?? 0;
const crewBusy = (w: World) => {
  if (!w.workers.length) return 0;
  return w.workers.reduce((a, k) => { const u = utilShare(k.util); return a + (u.hauling ?? 0) + (u.walking ?? 0); }, 0) / w.workers.length;
};

export const HINTS: Hint[] = [
  // Urgent, any chapter
  {
    id: 'waste-stall', urgent: true, text: 'A saw has stopped: its offcut bin is full. Select it to see why. A scrap bay, a grinder, or a waste pickup will clear it.',
    building: (w) => stalled(w, 'waste_blocked'), when: (w) => !!stalled(w, 'waste_blocked'), done: () => false,
  },
  {
    id: 'out-of-logs', urgent: true, text: 'The yard is out of logs. Order a truck from Logs.', tool: 'logs',
    when: (w) => Object.values(w.buildings).some((b) => BUILDINGS[b.kind].recipes.length) && logsOnHand(w) === 0 && w.trucks.length === 0 && w.stats.deliveries > 0,
    done: (w) => w.trucks.length > 0,
  },
  {
    id: 'broke', urgent: true, text: 'Cash is negative, so purchases are frozen. Sell what you have. If the yard is empty, a free salvage load is in Logs.', tool: 'logs',
    when: (w) => w.cash < 0, done: (w) => w.cash >= 0,
  },
  {
    id: 'policy', urgent: true, text: 'The furniture bench needs boards, but boards are set to “Sell on arrival”. In Market, set Boards to “Hold for recipes” or a floor price.', tool: 'market',
    when: (w) => has(w, 'bench') && w.policies.board.mode === 'sell', done: (w) => w.policies.board.mode !== 'sell',
  },
  {
    id: 'docks', text: 'Your loading dock was full for a while yesterday. A second loading dock on the road frontage gets its own van.', tool: 'build',
    when: (w) => w.chapter >= 2 && (w.days[w.days.length - 2]?.stalls.shipping_full ?? 0) > 20 * 20 && findKind(w, 'shipping').length < 2,
    done: (w) => findKind(w, 'shipping').length >= 2,
  },
  {
    id: 'conveyors', text: 'A big crew spends half its time walking back empty-handed. The Conveyors upgrade (Routing) moves goods between stations with no worker at all.', tool: 'upgrades',
    when: (w) => w.workers.length >= 6 && !w.upgrades.includes('conveyors') && crewBusy(w) > 0.85, done: (w) => w.upgrades.includes('conveyors'),
  },
  {
    id: 'lay-belts', text: 'Conveyors are unlocked. In Build, choose Conveyor, click a station to take from, then the station to deliver to. Machine-to-dock belts save the most walking.', tool: 'build',
    when: (w) => w.upgrades.includes('conveyors'), done: (w) => Object.keys(w.belts).length >= 2,
  },
  {
    id: 'advanced', text: 'Advanced machines are open: a gang saw (3 boards per straight log), a drying kiln that burns offcuts, a woodshop for dining tables, and a firewood processor.', tool: 'build',
    when: (w) => w.chapter >= 4 && !w.chapterFlags.factory, done: (w) => Object.values(w.buildings).some((b) => ['gangsaw', 'kiln', 'woodshop', 'processor'].includes(b.kind)),
  },
  // Chapter 1
  { id: 'c1-splitter', text: 'Open Build and place a log splitter. A worker serves it from the dotted tile in front.', tool: 'build', when: (w) => w.chapter === 1, done: (w) => has(w, 'splitter') },
  { id: 'c1-truck', text: 'Open Logs and order a mixed load. It arrives on the road in a few seconds.', tool: 'logs', when: (w) => w.chapter === 1 && has(w, 'splitter'), done: (w) => w.stats.deliveries > 0 || w.trucks.length > 0 },
  { id: 'c1-watch', text: 'Your worker hauls logs to the splitter, then firewood to the dock. A van collects every 12 seconds. Press 2 or 3 to speed up, Space to pause.', when: (w) => w.chapter === 1 && (w.stats.deliveries > 0 || w.trucks.length > 0), done: (w) => sold(w, 'firewood') >= 4 },
  { id: 'c1-improve', text: 'Firewood is selling. Spend some profit: buy a plot (Land), hire a second worker (Crew), or buy an upgrade.', tool: 'crew', when: (w) => w.chapter === 1 && sold(w, 'firewood') >= 4, done: (w) => w.landBought > 0 || w.workers.length > 1 || w.stats.upgradesBought > 0 },
  // Chapter 2
  { id: 'c2-accept', text: 'Hillside Hardware wants boards. Read the terms in Market and accept if you can deliver in time.', tool: 'market', when: (w) => w.chapter === 2 && w.contracts.some((c) => c.featured && c.state === 'offered'), done: (w) => w.contracts.some((c) => c.state === 'active' || c.state === 'done') },
  { id: 'c2-saw', text: 'Build a sawmill. Straight logs make 2 boards and 1 offcut. Crooked logs make 1 board and 2 offcuts. Premium trucks are mostly straight.', tool: 'build', when: (w) => w.chapter === 2, done: (w) => has(w, 'sawmill') },
  { id: 'c2-waste', text: 'The saw’s offcut bin holds only 4. Plan where offcuts go before it fills: a scrap bay is cheap, and a grinder turns them into mulch.', tool: 'build', when: (w) => w.chapter >= 2 && has(w, 'sawmill'), done: (w) => has(w, 'scrapbay') || has(w, 'grinder') || has(w, 'press') },
  // Chapter 3
  { id: 'c3-hire', text: 'Your crew has been busy almost all the time. Another worker, or carts in Upgrades, will move more per minute.', tool: 'crew', when: (w) => w.chapter >= 3 && crewBusy(w) > 0.9 && w.tick > 1800, done: (w) => w.workers.length >= 3 },
  { id: 'c3-land', text: 'Grow the yard. Buy plots next to it. Leave walkways so every station keeps a reachable service tile.', tool: 'land', when: (w) => w.chapter >= 3 && w.owned.filter(Boolean).length < 30, done: (w) => w.owned.filter(Boolean).length >= 30 },
  { id: 'c3-lines', text: 'Regional buyers want reliability. Ship two product lines (4 or more units each) at a profit, two days running.', tool: 'goals', when: (w) => w.chapter === 3, done: (w) => !!w.chapterFlags.steady },
  // Chapter 4
  { id: 'c4-buyers', text: 'A buyer becomes a repeat customer after 2 fulfilled contracts. Repeat buyers order more and pay better.', tool: 'market', when: (w) => w.chapter === 4, done: (w) => Object.values(w.trust).filter((t) => t >= 2).length >= 3 },
];

export function activeHint(w: World): Hint | null {
  if (w.chapterFlags.fixture) return null;
  for (const h of HINTS) {
    if (w.coach.dismissed.includes(h.id)) continue;
    if (h.when(w) && !h.done(w)) return h;
  }
  return null;
}
