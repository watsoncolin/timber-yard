import { describe, it, expect } from 'vitest';
import { createWorld, deserialize, serialize, loadFirst, saveSchema, run, checkInvariants, SCHEMA, DAY_TICKS, apply } from '../src/sim';

function v1Save() {
  const w = createWorld(4);
  apply(w, { t: 'place', kind: 'splitter', x: 2, y: 2, rot: 0 });
  apply(w, { t: 'orderTruck', grade: 'mixed' });
  run(w, 600);
  const old = JSON.parse(JSON.stringify(w));
  delete old.coach;
  old.schema = 1;
  return JSON.stringify({ kind: 'timber-yard-save', schema: 1, savedAt: 0, world: old });
}

describe('save migrations', () => {
  it('migrates a schema-1 save one step at a time and keeps playing', () => {
    const text = v1Save();
    expect(saveSchema(text)).toBe(1);
    const w = deserialize(text);
    expect(w.schema).toBe(SCHEMA);
    expect(w.coach).toEqual({ dismissed: [] });
    run(w, DAY_TICKS);
    expect(checkInvariants(w)).toEqual([]);
  });

  it('refuses a save from a newer version', () => {
    const w = createWorld(1);
    const t = serialize(w).replace(`"schema":${SCHEMA}`, `"schema":${SCHEMA + 5}`);
    expect(() => deserialize(t)).toThrow(/newer/);
  });

  it('falls back to the last-good snapshot when the current save is corrupt', () => {
    const good = serialize(createWorld(2));
    const r = loadFirst(['{"kind":"timber-yard-save","schema":2,"world":', good]);
    expect(r?.index).toBe(1);
    expect(r?.world.seed).toBe(2);
    expect(loadFirst(['nope', null])).toBeNull();
  });
});
