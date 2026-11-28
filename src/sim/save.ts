import type { Command, World } from './types';
import { SCHEMA, createWorld, type Scenario } from './world';
import { issue, step } from './tick';

export interface SaveFile { kind: 'timber-yard-save'; schema: number; savedAt: number; world: World }

export function serialize(w: World): string {
  const f: SaveFile = { kind: 'timber-yard-save', schema: w.schema, savedAt: Date.now(), world: w };
  return JSON.stringify(f);
}

// One migration per schema step. migrations[n] upgrades n -> n+1.
const migrations: Record<number, (w: any) => any> = {};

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
