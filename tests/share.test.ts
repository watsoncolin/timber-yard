import { describe, it, expect } from 'vitest';
import { buf, checkInvariants, get, sec, shareTurn, inputAccepts, type World } from '../src/sim';
import { must, ownAll, pileOf, place, runChecked, world } from './helpers';

function yard() {
  const w = world();
  ownAll(w);
  must(w, { t: 'hire' });
  const saw = place(w, 'sawmill', 1, 2, 0);
  place(w, 'scrapbay', 3, 2, 0);
  const bench = place(w, 'bench', 5, 2, 0);
  pileOf(w).stock = { straight_log: 12 };
  pileOf(w).capacity = 18;
  w.stats.received = { straight_log: 12 };
  w.contracts.push({ id: 'k1', buyer: 'hillside', item: 'board', qty: 12, price: 1600, deadlineDay: 9, offerExpiresDay: 1, state: 'active', delivered: 0 });
  w.shareCounts.board = { recipe: 0, contract: 0 };
  return { w, saw, bench };
}
const benchBoards = (w: World, bench: { id: string }) =>
  get(buf(w, w.buildings[bench.id], 'in')!.stock, 'board') + (w.stats.consumed.board ?? 0);

describe('recipe share with an open contract', () => {
  it('defaults to contract first: the bench gets nothing while the contract is open', () => {
    const { w, bench } = yard();
    must(w, { t: 'policy', item: 'board', mode: 'recipe' });
    runChecked(w, sec(60), 3);
    expect(w.contracts[0].delivered).toBeGreaterThan(0);
    expect(benchBoards(w, bench)).toBe(0);
  });

  it('at 50% boards go to both, roughly evenly, and the contract still completes', () => {
    const { w, bench } = yard();
    must(w, { t: 'recipeShare', item: 'board', share: 0.5 });
    runChecked(w, sec(70), 3);
    const t = w.shareCounts.board!;
    expect(t.recipe).toBeGreaterThan(0);
    expect(t.contract).toBeGreaterThan(0);
    expect(Math.abs(t.recipe - t.contract)).toBeLessThanOrEqual(3);
    expect(benchBoards(w, bench)).toBeGreaterThan(0);
    runChecked(w, sec(240), 5);
    expect(w.contracts[0].state).toBe('done');
    expect(checkInvariants(w)).toEqual([]);
  });

  it('works even when boards are set to sell on arrival', () => {
    const { w, bench } = yard();
    must(w, { t: 'policy', item: 'board', mode: 'sell' });
    must(w, { t: 'recipeShare', item: 'board', share: 0.25 });
    runChecked(w, sec(90), 3);
    expect(benchBoards(w, bench)).toBeGreaterThan(0);
    const t = w.shareCounts.board!;
    expect(t.recipe / (t.recipe + t.contract)).toBeLessThanOrEqual(0.4);
  });

  it('a recipe haul assigned on its turn stays valid at pickup after the turn flips', () => {
    const { w, bench } = yard();
    must(w, { t: 'recipeShare', item: 'board', share: 0.5 });
    expect(shareTurn(w, 'board')).toBe('recipe');
    w.shareCounts.board = { recipe: 1, contract: 0 }; // as if a haul to the bench was just assigned
    expect(shareTurn(w, 'board')).toBe('contract');
    const b = w.buildings[bench.id];
    expect(inputAccepts(w, b, 'board')).toBe(false); // no new hauls to the bench on the contract's turn
    expect(inputAccepts(w, b, 'board', true)).toBe(true); // but the committed one is not cancelled
  });
});
