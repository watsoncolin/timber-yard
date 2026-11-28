import { describe, it, expect } from 'vitest';
import { createWorld, step, TPS, day, checkInvariants, type Fx } from '../src/sim';
import { botAct } from '../src/sim/bot';

describe('campaign reachability', () => {
  it('a reasonable bot reaches every chapter and finishes the year with invariants intact', () => {
    const w = createWorld(7919);
    const reached: number[] = [];
    while (day(w) <= 40 && !w.chapterFlags.sandbox) {
      if (w.tick % TPS === 0) botAct(w);
      const fx: Fx[] = [];
      step(w, fx);
      for (const e of fx) if (e.t === 'chapter') reached.push(e.chapter);
      if (w.tick % (TPS * 30) === 0) expect(checkInvariants(w)).toEqual([]);
    }
    expect(reached).toEqual([2, 3, 4, 5]);
    expect(w.chapterFlags.sandbox).toBe(true);
  }, 30000);
});
