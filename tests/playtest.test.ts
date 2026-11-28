import { describe, it, expect } from 'vitest';
import {
  apply, createWorld, step, serialize, DAY_TICKS, TPS, newSession, dayRecord, measuredBottleneck, replaySession, summarize,
  type Command, type Fx, type PlaytestSession,
} from '../src/sim';

/** Drive a world like the UI does: commands between ticks, recorded into a session that starts mid-game. */
function playRecorded(days: number): { s: PlaytestSession; finalWorld: string } {
  const w = createWorld(4242);
  apply(w, { t: 'place', kind: 'splitter', x: 2, y: 2, rot: 0 });
  apply(w, { t: 'orderTruck', grade: 'mixed' });
  for (let i = 0; i < 700; i++) step(w); // tester continues an existing save
  const s = newSession(w, 'tester-a', 'test');
  const record = (c: Command) => { const t = w.tick; if (apply(w, c).ok) s.commands.push({ tick: t, cmd: c }); };
  const since = () => w.tick - s.startTick;
  while (since() < DAY_TICKS * days) {
    if (since() % (TPS * 20) === 0) record({ t: 'orderTruck', grade: 'mixed' });
    if (since() === TPS * 30) record({ t: 'hire' });
    if (since() % (TPS * 45) === 0) record({ t: 'policy', item: 'firewood', mode: (since() / (TPS * 45)) % 2 ? 'sell' : 'floor', floor: 700 });
    const fx: Fx[] = [];
    step(w, fx);
    if (fx.some((e) => e.t === 'day')) {
      const d = dayRecord(w)!;
      s.days.push(d);
      const m = measuredBottleneck(w);
      s.answers.push({ day: d.day, said: m.cause ?? 'unsure', note: '', measured: m.cause, measuredSeconds: m.seconds, realMs: 0 });
    }
  }
  s.final = { tick: w.tick, cash: w.cash, realSeconds: 0 };
  return { s, finalWorld: JSON.stringify(JSON.parse(serialize(w)).world) };
}

describe('playtest recording', () => {
  it('replays a recorded session (started mid-game) to the identical world', () => {
    const { s, finalWorld } = playRecorded(3);
    expect(s.commands.length).toBeGreaterThan(5);
    expect(s.days.length).toBe(3);
    const r = replaySession(s);
    expect(JSON.stringify(r)).toBe(finalWorld);
  }, 20000);

  it('summarizes strategy, contracts, and bottleneck agreement', () => {
    const { s } = playRecorded(2);
    const sum = summarize(s);
    expect(sum.replayOk).toBe(true);
    expect(sum.days).toBe(2);
    expect(sum.mainProduct).toBe('firewood');
    expect(sum.agreed).toBe(sum.answered); // this recorder always answered with the measured cause
    expect(sum.timeline.some((t) => t.includes('hired'))).toBe(true);
  }, 20000);

  it('detects a recording that no longer replays to the same result', () => {
    const { s } = playRecorded(1);
    s.final.cash += 100;
    expect(summarize(s).replayOk).toBe(false);
  }, 20000);
});
