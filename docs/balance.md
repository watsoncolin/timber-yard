# Balance analysis (2026-11-28)

Measured with `scripts/economics.ts`, `scripts/campaign.ts`, `scripts/balance.ts`, a real day-15 save from play, and the factory showcase.

## What was wrong

| Finding | Evidence | Why it mattered |
|---|---|---|
| The market stopped mattering after the first few days | Full-price demand was fixed (10 firewood/day, 2 benches/day). The day-15 save made **80%** of revenue at flat wholesale; the factory made **91%**. | Spot prices, forecasts, seasons and events barely affected a late yard, against the handoff's "a market shift should send two players toward different yards." |
| Labor was nearly free | Wages were a flat $6/day: **6%** of revenue for an 18-person crew, 1% in the factory. | There was no labor-versus-automation decision; hiring more was always right. |
| Contracts vanished late | Contract sizes were fixed at 6–14 units: **0%** of late revenue. | Buyers and trust stopped mattering. |
| Some chains broke even at wholesale | Firewood and grinding logs into mulch made about $0 per log at wholesale; benches made about $22. | Every late yard converged on benches. |
| A gang saw could starve with straight logs on the pad | Without the sorter, workers only took the top grade of the pile. | A jam with no visible cause; found while adding the gang saw. |
| One standing-order grade starved one line or the other | Mixed loads starved the gang saws; premium loads starved firewood. | Running both a firewood line and a lumber line needed manual ordering. |

## What changed

- **Demand grows with the business.** Full-price demand is ×1, ×1.5, ×2 and ×2.5 by chapter, plus 10% per trust point with that product's buyers (up to +100%).
- **Saturation instead of a flat wholesale.** Past demand, a unit sells at 85% of spot, then 4% less for each extra unit, down to a floor of 75% of the listed wholesale price. Diversifying pays more than flooding one product.
- **Wages rise with crew size.** Every worker beyond 3 adds $1/day to everyone's wage, so 18 workers cost $21 each.
- **Contracts scale** by chapter (×1 to ×2.5) and trust.
- **Workers dig past the top grade** of a pile when it has nowhere to go (a 250-point dispatch penalty instead of exclusion).
- **Alternating standing orders** (mixed, premium, mixed, ...) and a threshold that scales with total pad capacity.

## Results

| Check | Before | After |
|---|---|---|
| Day-15 save: share of revenue at full price | 20% | 47% |
| Day-15 save: wages as share of revenue | 6% | 18% |
| Day-15 save: 9 workers + belts vs 18 workers, net over 3 days | about equal | **+$550 for automation** |
| Campaign bot: contracts as share of revenue | 0% | 61% |
| Campaign completion (bot, 3 seeds) | day 29 | day 29 (chapter 4 by days 6–8) |

## New in this pass

- **Return loads** (Crew upgrade, $50): after a drop-off, workers strongly prefer a load waiting where they stand. On the day-15 save with 12 workers, output rose 11% (429 → 475 units over 3 days) and empty walking fell from 45% to 38%. With 18 workers it barely matters, because that yard is limited by log supply.
- **Advanced machines** (chapter 4). Each wins on a different measure, so none replaces the others:

| Chain | Per log (spot) | Machine-seconds per log | Notes |
|---|---|---|---|
| Sawmill → benches | $43 | 12.7 | The old late-game default |
| Gang saw → boards | $41.50 | 7 | Best value per machine-second; straight logs only |
| Gang saw → kiln → dried boards | $54 | 22 | Burns offcuts as fuel, so it competes with presses |
| Gang saw → kiln → woodshop tables | $112 | 37 | Best per log; demand about 1–3/day, so best for log-limited yards |
| Firewood processor | $24 | 3 | Highest throughput until firewood saturates; seasonal and contract play |
