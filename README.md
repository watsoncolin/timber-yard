# Timber Yard

A desktop-first isometric management game about running a wood-products yard. You buy logs, place equipment, hire crew, and choose what to make. Workers haul everything automatically. Every stack, cart, and stalled saw is visible in the yard, and the inspector explains each stall.

Built from `timber-yard-production-handoff.md`. The handoff is the spec. The earlier prototype was not used.

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # simulation scenario tests (handoff §10)
npm run build      # typecheck + production bundle in dist/
npx vite-node scripts/balance.ts [days]   # headless firewood-vs-lumber fixture run
```

## Layout

| Path | What it owns |
|---|---|
| `src/sim/` | Deterministic simulation with no browser globals. Fixed 20 Hz tick, integer cents, integer counts, seeded RNG kept in the save. |
| `src/sim/content.ts` | Versioned data for items, buildings, recipes, trucks, upgrades, market events, buyers, and prices. |
| `src/sim/dispatch.ts` | Worker job selection, reservations, pickup and drop, rerouting. |
| `src/sim/rules.ts` | Routing rules: what may flow where under policies, feed modes, and contract protection. |
| `src/sim/status.ts` | Stall diagnosis: the cause plus an actionable hint for every station. |
| `src/sim/invariants.ts` | Conservation, reservation, capacity, and cash reconciliation checks. |
| `src/sim/save.ts` | JSON saves, schema migrations, command replay. |
| `src/render/` | Canvas 2D isometric renderer. All art is procedural (no image assets). Includes depth sorting, interpolated motion, particles, and badges. |
| `src/ui/` | HTML interface: top bar, tool strip, drawers, inspector, log, dialogs, and synthesized sound effects. |
| `tests/` | Vitest scenarios for starter flow, waste backpressure, competing transfers, pickup race, layout change, market boundary, deadline and wages, save parity, replay, and soak. |
| `scripts/balance.ts` | Reactive bots playing the three-day economy fixture. Prints the metrics the handoff asks for. |

## Core rules (as implemented)

- **Reservations.** A job claims source stock (it stays physically there) and reserves destination space when assigned. Pickup moves the goods into the worker's cargo. Dropoff releases the reservation and adds stock in the same tick. A job cancelled before pickup frees both. Machines reserve every output (boards *and* offcuts) before starting a cycle.
- **Backpressure.** A full offcut bin stops the saw even when the board bin is empty. It shows as *waste blocked* even when the saw is also out of logs, because that is the actionable cause.
- **Dispatcher order.** Clearing a full output comes first, then priority stations and contract shipments, then filling inputs (emptier inputs first), shipping, and storage. Waiting stock gains priority with age, and distance counts against a job. Carts take 2 matching units and pallets take 4 to the dock.
- **Sales.** A van visits the dock every 12s and takes the price at dispatch. Contract units are allocated before spot sales. Floor-priced goods wait on the dock until the price meets the floor. Each product has a daily local demand cap, after which sales fall back to the wholesale price.
- **Policies.** Each product is *Sell on arrival*, *Hold for recipes*, or *Sell at or above a floor*. An active contract overrides policy and keeps that product away from recipes.
- **Removal.** A removed station is evacuated first: workers move its stock out (logs go back to the pile), running jobs finish, and the station is then removed for a 50% refund. Placement that would cut off any station's service tile is refused.
- **Day boundary order.** Contract deadlines are checked first (a van that dispatched earlier in the same tick counts), then payroll, market roll, new offers, and the chapter check.
- **Recovery.** Payroll can push cash negative, which freezes purchases. A free salvage load is available once a day when the yard has no logs and can't afford a truck.

## Milestone status vs. handoff §9

- **M0 Production foundation.** Done: deterministic sim, data separated from rendering, tests, JSON save/load, replay, mid-haul save parity.
- **M1 First complete yard.** Done: isometric map, placement with port preview, BFS pathfinding, hauling animation, inspection, waste recovery, land expansion, keyboard and mouse controls.
- **M2 Economy slice.** Done: daily prices, a three-day forecast, mixed and premium trucks, sales policies, contracts, payroll, salvage recovery. Both strategies work in the fixture (see below).
- **M3 Progression.** Partly done. In place: upgrade milestones, all six machines plus covered storage, four chapters, seasons, and repeat buyers (trust). Still needed: real playtests and per-chapter tutorial pacing.
- **M4 Polish.** Not started. Covers music, final art pass, the accessibility audit, browser QA, the 30×30 profiling scenario, and save migrations beyond schema 1.

## Balance snapshot (fixture, `scripts/balance.ts 6`)

| Bot | Cash after 6 days | Units shipped | Notes |
|---|---|---|---|
| Firewood (mixed trucks, second splitter) | $233–284 | 84 | Margins shrink as firewood falls from $10 to $6. Machines are idle about 80% of the time, so the single worker is the limit. |
| Lumber (saw early, premium logs, scrap bay, pickup, grinder) | $321–349 | 56 | Wins through the contract. Waste-blocked for about 3 minutes total; one worker is 96% busy. |

Firewood wholesale was lowered from $4 to $3, because at $4 a mixed truck sold entirely at wholesale still made a profit, which made firewood dominant. All numbers are starting values for playtesting.

## Choices made where the handoff left room

- The map is 14 × 10 with a 5 × 4 starting lot along the road. The road has two lanes: log trucks use the near lane and the sales van uses the far lane.
- Days are 90 seconds long. Seasons are 7 days, and a year is 28 days, which is the end of the chapter 4 campaign.
- The forecast shows expected prices. Actual prices vary by ±5%, and market events are visible in the forecast.
- Missed contracts pay 50% for the units delivered, and the buyer's trust drops by 1. Trust 2 or higher makes a repeat buyer, who sends larger, better-priced offers.
- Station upgrades unlock after 3 cycles: drive (−25% cycle time), hopper (+3), rack (+3), waste bin (+4).
