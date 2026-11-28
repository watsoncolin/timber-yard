# Timber Yard

A desktop-first isometric management game about running a wood-products yard. You buy logs, place equipment, hire crew, and choose what to make. Workers haul everything automatically. Every stack, cart, and stalled saw is visible in the yard, and the inspector explains each stall.

**Play:** https://watsoncolin.github.io/timber-yard/ · **Factory showcase:** https://watsoncolin.github.io/timber-yard/?factory (deployed from `main` by GitHub Actions after the tests pass)

Built from `timber-yard-production-handoff.md`. The handoff is the spec. The earlier prototype was not used.

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # simulation scenario tests (handoff §10)
npm run build      # typecheck + production bundle in dist/
npx vite-node scripts/balance.ts [days]   # headless firewood-vs-lumber fixture run
npx vite-node scripts/campaign.ts [seeds] # bot plays the whole campaign, reports chapter pacing
npx vite-node scripts/bench.ts            # sim timing for the 30×30 profiling yard
open http://localhost:5173/?bench          # same yard in the browser; ty.fps() in the console
```

## Running a playtest

1. Send testers **https://watsoncolin.github.io/timber-yard/?playtest**. They're asked for an optional name, then play normally. A ● REC badge shows while recording is on.
2. At the end of each in-game day the game pauses and asks *what held your yard back most today?* before showing any numbers (handoff §9, first design sprint). The day report then shows their answer next to what the game measured.
3. When they're done, they choose **Menu → Export playtest data** and send you the file. Nothing leaves their browser until then.
4. Compare everyone:

   ```sh
   npx vite-node scripts/playtests.ts ~/Downloads/timber-yard-playtest-*.json
   ```

   The script prints, per tester: days played, final cash, product mix, contracts fulfilled and missed, how often their read of the bottleneck matched the measurement, and whether the recording replays exactly. Across all testers it prints a *said → measured* matrix, notes, decision timelines, and daily numbers. A low hit rate for a stall means that stall doesn't read clearly in the yard.

Each recording segment stores a snapshot at its start plus every command with its tick, so it replays to the identical world. A reload starts a new segment, because the save it resumes from may be a few seconds behind the last command. The analysis groups segments by tester. Recordings are stamped with the build (commit and date).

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
| `src/sim/scenarios.ts` | Profiling yard (30×30, 40 stations, 30 workers). |
| `src/sim/bot.ts` | Reasonable-player bot used by the campaign test and script. |
| `src/ui/coach.ts` | Onboarding: one context-aware "next step" hint at a time, pointing at a tool or a station. |
| `scripts/balance.ts` | Reactive bots playing the three-day economy fixture. Prints the metrics the handoff asks for. |

## Core rules (as implemented)

- **Reservations.** A job claims source stock (it stays physically there) and reserves destination space when assigned. Pickup moves the goods into the worker's cargo. Dropoff releases the reservation and adds stock in the same tick. A job cancelled before pickup frees both. Machines reserve every output (boards *and* offcuts) before starting a cycle.
- **Backpressure.** A full offcut bin stops the saw even when the board bin is empty. It shows as *waste blocked* even when the saw is also out of logs, because that is the actionable cause.
- **Dispatcher order.** Clearing a full output comes first, then priority stations and contract shipments, then filling inputs (emptier inputs first), shipping, and storage. Waiting stock gains priority with age, and distance counts against a job. Carts take 2 matching units and pallets take 4 to the dock.
- **Sales.** A van visits the dock every 12s and takes the price at dispatch. Contract units are allocated before spot sales. Floor-priced goods wait on the dock until the price meets the floor. Each product has a daily local demand cap, after which sales fall back to the wholesale price.
- **Policies.** Each product is *Sell on arrival*, *Hold for recipes*, or *Sell at or above a floor*. An active contract overrides policy and, by default, keeps that product away from recipes. Products that a recipe uses (boards) also have a **recipe share** for while a contract is open: none, 25%, 50% or 75%. The game tallies where each unit went since the contract opened and sends the next one to whichever side is behind. If the bench is full on its turn, the board goes to the contract instead, so nothing stalls. A haul assigned on the recipes' turn stays valid even if the turn flips before pickup.
- **Move, undo, let go.** A station can be moved with a $5 crane fee. Its stock, running cycle and reservations move with it in one step, and workers re-route. For 10 seconds after placing, an untouched station can be undone for a full refund (⌘/Ctrl+Z). A worker who is let go finishes what they're carrying, then leaves. You always keep at least one worker.
- **Removal.** A removed station is evacuated first: workers move its stock out (logs go back to the pile), running jobs finish, and the station is then removed for a 50% refund. Placement that would cut off any station's service tile is refused.
- **Day boundary order.** Contract deadlines are checked first (a van that dispatched earlier in the same tick counts), then payroll, market roll, new offers, and the chapter check.
- **Docks.** Extra log pads and loading docks can be built from chapter 2. Both need road frontage (the front row, facing the yard), so it pays to buy land along the road. Each pad unloads its own truck at the same time as the others, and new orders go to the pad with the most room. Each loading dock has its own van, offset half a route from the others. The starting pad and dock can't be removed. A built one is emptied before removal (logs go to another pad), and waits for any truck still headed to it.
- **Conveyors.** Unlocked by the Conveyors upgrade (Routing, after the sorter). In Build → Conveyor, click a station to take from, then the station to deliver to. The game lays the shortest belt over owned tiles without buildings, for $8 per tile. Workers can step over belts, and belts can cross or share tiles, so they never cut off access. They do stop you building on those tiles. A belt carries whatever the routing rules allow between the two stations, so policies, contract shares and the sorter all apply. It loads at most one item a second, moves at 1.5 tiles/s, and reserves destination space when an item gets on, just as a worker would. Removing a belt delivers what it's carrying, and removing a station waits for its belts to finish first. On a real day-15 save, conveyors let 6 workers ship 97% of what 18 shipped.
- **Market saturation.** Full-price demand grows with each chapter (×1 to ×2.5) and with trusted buyers. Past it, each unit sells a little lower (85% of spot, then −4% per unit) down to a floor, so diversifying beats flooding one product. Contract sizes scale the same way.
- **Wages scale with crew.** Each worker beyond 3 adds $1/day to everyone's wage, so labor and automation are a real tradeoff.
- **Return loads** (Crew upgrade): after a drop-off, workers prefer a load waiting where they stand.
- **Advanced machines** (chapter 4): the **gang saw** (straight log → 3 boards + 1 offcut, straight only); the **drying kiln** (3 boards + 1 offcut as fuel → 3 kiln-dried boards, with separate board and fuel bins so one can't crowd out the other); the **woodshop** (4 dried boards → a dining table); and the **firewood processor** (any log → 3 firewood, fast).
- **Standing orders** can alternate between mixed and premium loads, and the threshold scales with total pad capacity.

See [docs/balance.md](docs/balance.md) for the balance analysis behind these numbers.
- **Recovery.** Payroll can push cash negative, which freezes purchases. A free salvage load is available once a day when the yard has no logs and can't afford a truck.

## Milestone status vs. handoff §9

- **M0 Production foundation.** Done. The sim is deterministic, data is separate from rendering, and the tests cover JSON save/load, replay, and mid-haul save parity.
- **M1 First complete yard.** Done. Isometric map, placement with port preview, BFS pathfinding, hauling animation, inspection, waste recovery, land expansion, keyboard and mouse.
- **M2 Economy slice.** Done. Daily prices with a three-day forecast, two truck grades, sales policies, contracts, payroll, salvage recovery. Both strategies work in the fixture.
- **M3 Progression.** Done, apart from human playtests:
  - Four chapters with an onboarding coach.
  - Upgrade milestones, all six machines plus covered storage, seasons, and repeat buyers.
  - A bot finishes the campaign on every seed tried, around day 29 (`tests/campaign.test.ts`).
  - The playtester gate in the handoff (three people explaining a tradeoff they made) still needs real players.
- **M4 Release polish.** Mostly done:
  - **Audio.** Synthesized music and effects with separate volumes.
  - **Visuals.** Seasonal art, truck unloading animation, and reduced motion.
  - **Accessibility.** Keyboard-only build/inspect/cycle, a screen-reader announcer for stalls, contracts and chapters, focus-trapped dialogs, and status shown by shape as well as colour.
  - **Saves.** Schema migrations with a pre-migration snapshot and last-good fallback.
  - **Daily feedback.** An end-of-day report.
  - **Performance.** The profiling yard costs about 6 ms of sim per real second at 4×, and renders at about 8 ms per frame in Chrome.
  - **Remaining.** QA in Safari and Firefox (only Chrome was tested), a dedicated art pass by an artist, and balance tuning from real players.

## Controls

Space pauses. 1/2/3 set speed. B, L, T, H, U, M and G open the panels. The arrow keys move the plot cursor and Enter inspects or places. R rotates. ⌘/Ctrl+Z undoes the last placement. P pauses the selected station. [ and ] cycle stations, and N jumps to the next stalled one. Esc cancels or opens the menu. The mouse wheel zooms toward the cursor and dragging pans.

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
- Trucks take 8s (mixed) or 12s (premium) to arrive and unload at 0.3s per log.
- Station upgrades unlock after 3 cycles: drive (−25% cycle time), hopper (+3), rack (+3), waste bin (+4).
