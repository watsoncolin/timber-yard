import type { Command, World } from './types';
import { SELLABLE } from './content';
import { actual, expected } from './market';
import { SCHEMA, createWorld, type Scenario } from './world';
import { issue, step } from './tick';

export interface SaveFile { kind: 'timber-yard-save'; schema: number; savedAt: number; world: World }

export function serialize(w: World): string {
  const f: SaveFile = { kind: 'timber-yard-save', schema: w.schema, savedAt: Date.now(), world: w };
  return JSON.stringify(f);
}

// One migration per schema step. migrations[n] upgrades n -> n+1.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const migrations: Record<number, (w: any) => any> = {
  1: (w) => ({ ...w, coach: { dismissed: [] } }),
  // 2 -> 3: one van route per dock; trucks name the pad they unload at
  2: (w) => {
    const ship = Object.values(w.buildings as Record<string, { id: string; kind: string }>).find((b) => b.kind === 'shipping')!;
    const recv = Object.values(w.buildings as Record<string, { id: string; kind: string }>).find((b) => b.kind === 'receiving')!;
    const { van, ...rest } = w;
    return { ...rest, vans: { [ship.id]: van }, trucks: w.trucks.map((t: object) => ({ ...t, pad: recv.id })) };
  },
  // 3 -> 4: recipe share tallies for contracts
  3: (w) => ({ ...w, shareCounts: {} }),
  // 4 -> 5: conveyors
  4: (w) => ({ ...w, belts: {}, beltTile: new Array(w.w * w.h).fill(0) }),
  // 5 -> 6: advanced products (kiln-dried boards, dining tables) need a policy and today's market
  5: (w) => {
    for (const item of SELLABLE) {
      w.policies[item] ??= { mode: 'sell', floor: 0 };
      if (!w.market.today[item]) {
        w.market.today[item] = actual(w.seed, w.market.day, item);
        w.market.soldToday[item] = 0;
        w.market.forecast.forEach((f: Record<string, unknown>, k: number) => { f[item] = expected(w.seed, w.market.day + k + 1, item); });
      }
    }
    return w;
  },
};

export function deserialize(text: string): World {
  const f = JSON.parse(text) as SaveFile;
  if (f.kind !== 'timber-yard-save') throw new Error('Not a Timber Yard save');
  let w: any = f.world;
  let v = f.schema;
  if (v > SCHEMA) throw new Error(`Save is from a newer version (schema ${v})`);
  while (v < SCHEMA) {
    const m = migrations[v];
    if (!m) throw new Error(`No migration from schema ${v}`);
    w = m(w);
    v++;
    w.schema = v;
  }
  return w as World;
}

export const saveSchema = (text: string): number | null => {
  try { const f = JSON.parse(text); return f?.kind === 'timber-yard-save' ? f.schema : null; } catch { return null; }
};

/** Try each candidate in order (current save, then last-good). Returns the first that loads. */
export function loadFirst(candidates: (string | null)[]): { world: World; index: number } | null {
  for (let i = 0; i < candidates.length; i++) {
    const t = candidates[i];
    if (!t) continue;
    try { return { world: deserialize(t), index: i }; } catch { /* fall through to the next snapshot */ }
  }
  return null;
}

export type Recording = { seed: number; scenario: Scenario; commands: { tick: number; cmd: Command }[] };

/** Re-run a recording to a tick. Same seed + commands = same world. */
export function replay(r: Recording, untilTick: number): World {
  const w = createWorld(r.seed, r.scenario);
  let i = 0;
  while (w.tick < untilTick) {
    while (i < r.commands.length && r.commands[i].tick === w.tick) issue(w, r.commands[i++].cmd);
    step(w);
  }
  while (i < r.commands.length && r.commands[i].tick === w.tick) issue(w, r.commands[i++].cmd);
  return w;
}
