# Hex Tycoon (working codename)

Post-apocalyptic hex-grid tycoon and logistics game. Phase 2 and its follow-ups, PR 1 to PR 5 in `docs/PLAN.md`, are complete, and so are the Supply Depot (D32) and rotation, forced sides and auto-connect (D33, D35 to D37), free links (D41), corridor pieces and the ring of the Focus (D42, D43), build sourcing without free buildings (D45, D46), slots, grinding by hand and power from nothing (D48), cargo that stays on the robot (D50), the pace (D51), the Research Studio (D53, D54), Load and Unload at any building (D55), Cargo Mites on tracks (D64), moving the robot by right click (D65), fewer ports with small Junctions (D67), and large hexagonal regions with thermal rifts and lakes (D68 to D70). Heat vents and crystal seams (D58) are a trial: its numbers and four of its rules are still open. Marcin is replacing the whole economy (D71): real mites run on the test page `mites.html`, and the new game grows on the page `wasteland.html` (D72 to D83), beside the old one until it can replace it. The next piece of work starts when Marcin says so.

Read `docs/GUARDRAILS.md` before writing code. `docs/PLAN.md` holds phases and the Parking Lot. `docs/SPEC_V1.md` holds the design and its open decisions (TBD).

## Commands (from the repo root)

- `npm install`: install everything
- `npm run dev`: web app with hot reload
- `npm test`: all tests; `npm run test:sim`: sim only, includes the 10,000-tick test
- `npm run typecheck`: strict TypeScript in every package
- `npm run build`, then `npm run preview`: production PWA
- `npm run check`: type check, tests and build

## Structure

- `packages/sim`: pure deterministic engine. No dependencies, DOM, Node APIs, clock or `Math.random`. The compiler and `test/guardrails.test.ts` enforce this.
- `packages/render`: Canvas 2D map, camera and input. Reads sim state, never changes it.
- `packages/ui`: HUD shell and panel in plain DOM. Knows nothing about sim or render.
- `apps/web`: wires the packages together; `panel.ts` turns state into panel text and buttons; owns the clock, storage and PWA.
- `apps/mobile`: Capacitor wrapper around `apps/web/dist`. Parked: the game is PC first.

Packages are consumed as TypeScript source, so there is no per-package build step. Relative imports include the `.ts` extension.

## Rules for changes

- `tick(state, dt, seed)` is pure. `dt` is whole milliseconds. Randomness comes only from `rngForTick`.
- Bot work is a `Job`: one entry per type in `RULES` in `jobs.ts`, with its ticks in `fleet.ts`. Only removing, unlinking and links between buildings side by side (`openBays`) are instant, and turning, bending and lifting corridor pieces.
- A corridor longer than a touch is a line of `pieces`, one per hex (D42). Corridors follow from where pieces lie: only `joinUp` makes or drops them, after every command and finished job. Ask `linesOf` for lines and `lineProblem` for why one carries nothing.
- Corridors have no price: pieces, links, upgrades and moves are free, and nothing comes back for them (D41).
- A job is paid in full when it is ordered, or refused. Only a staged job, the plan, is unpaid (D18). No job ever waits for its price.
- No building is free (D46). What keeps a base from getting stuck is work by hand: gathering needs no goods and never runs out, and pays for the first Vent Clamp; grinding makes the Components for the first pylon (`HAND_GRIND`, D48).
- Where goods for construction come from is decided only by `planSources` in `sourcing.ts` (D45), for the preview and for the order. On a job, `sources`, `carried` and `delivered` together make up `paid`, except for goods lost with their source.
- Player actions are `Command`s, run by the pure `applyCommand`. The UI asks it, through a dry run, what is allowed; it never repeats a rule.
- Where a bot may walk comes only from `paths.ts`, by the `JOB_TRAVEL` of its job. Only exploring trips lift fog on the way (D39).
- Amounts are whole micro-units (`UNIT`) and rates are milli-units per second. Keep sim math in integers.
- Power is never a resource: `sharePower` shares it out within a tick, and grids follow from where pylons and taps stand (D25, D43, D58). Nothing gives power at the start (D48). Building never needs power. Supply, demand and shortages come only from `powerReports` (D38).
- A slot holds one `stack` of one good, for the robot (`BACKPACK_SLOTS`), the yard (`YARD_SLOTS`) and the Supply Depot. What else is in the backpack comes from `packBeside`, and takes slots too (D48).
- Goods on a robot stay there (`Bot.cargo`) until an order uses them, an `unload` job puts them down, or `lacksRoom` says that the next job needs the slots. Where they go comes from `homeFor`, what the slots show from `packSlots` (D50). A `load` job sets its goods aside in `sources` like a price, and `unloadProblem` says which building takes what (D55). Only the player sends goods into a machine or a depot. Making room, and bringing goods back after a cancel (`returnsFor`), use storage alone.
- A move that would break a corridor is refused (Q2-B, `brokenByMove` in `jobs.ts`).
- Rates of a building come from `workDef(kind, techs)`, which adds what was researched (`IMPROVEMENTS`), never from `structureDef` (D51). Research is a `TECHS` entry with a price in `components`, used up by the buildings with `opensResearch`; its rules are in `research.ts` (D54). Components become EU only in an Exploration Depot. What a technology unlocks is the `tech` of a building, a tool or a corridor tier, or the `terrainTech` of a building.
- A piece turns by 60 degrees at most (D64): ask `bendReason` in `lines.ts`. `pieceWay` finds only ways that keep to it.
- A right click is a `walk` job (D65): `walkTo` puts it first and pauses the job of the robot without losing its goods, but never work that has begun (`isAtWork`).
- Goods on their way are only drawn (D64): `mites.ts` in `packages/render` makes Cargo Mites from `Corridor.moved`, on a canvas of their own that is painted in every frame. Never put them into the sim or a save.
- Worker Mites (D71) are real units: `mites.ts` in `packages/sim` moves them, `mite-map.ts` and `mite-layer.ts` in `packages/render` draw them, and only `apps/web/mites.html` uses them. The Cargo Mites of D64 are something else, in `render/src/mites.ts`.
- The wasteland (D72) shares no rules, goods or saves with the old game. Its data is in `waste-data.ts`, its land in `waste-land.ts` and its rules in `wasteland.ts`, all in `packages/sim` and exported as `wasteland`; `waste-map.ts` in `packages/render` draws it, and `waste-main.ts`, `waste-panel.ts` and `waste-art.ts` in `apps/web` are its page. Amounts there are whole things, not micro-units. What a player may order comes only from `order`, and what there will be from `forecast`. Tracks and their mites are in `waste-tracks.ts` (D73), which knows no buildings: `runTracks` in `wasteland.ts` gives each track its `Docks`. A track goes from wall to wall of two buildings, never to a hopper on a tile of its own, and has one direction (Marcin, D74): what it could carry comes only from `cargoBetween`. Brine is a good that only flows (`isFluid`, D75): `runFluids` moves it over an aqueduct or side by side, to the buildings of `flowsTo`, and nothing else may carry it. Tracks and aqueducts are both `LINES`, ordered and laid by the same code. What a machine can make on a tile comes only from `recipesAt`. A machine with `places` runs only for its `crew` or for Rocky (D76): ask `statusNow`, not `statusOf`, for what it does. Which tiles a building covers comes only from `tilesOf`, goods in at the first and out at the last, and lines between buildings come from `lineThrough`. A line is a `Way` (D77): `under` are those of its `hexes` that lie underground, so never take all of `hexes` for what is on the ground. `isLine` and `findLine` hold the rules. `trackWay` keeps points that lie side by side as they are, because they were dragged by hand, and `bendWay` gives the other way of a finished line, which a `reroute` job lays (D80). A left click on `isOpenGround` moves Rocky, and the menu of a right click is `menuPanel` (Marcin, D78). Which Stockpiles trade with a machine that has `places`, which way and what comes only from `joinsOf` (D79). A machine with a choice has no `recipe` until the player sets one. What can be copied between machines is `View.copied`; a new setting joins it.
- The panel of every machine is `crewSection` and `productionSection` in `waste-panel.ts` (Marcin, D82): crew, materials, recipes, output, always in this order and there even when empty.
- The panel of the chosen tile is a popup beside it (Marcin, D83): `placePopup` in `popup.ts` says where. It moves with the camera, so sizes come from a `ResizeObserver`, never from the page.
- There are two Rockies from discovery 4 on (D81): `state.rocky` and `state.jobs` are always those of the one that takes orders, `state.other` is the second. `switched` swaps them and `forEach` does something for both. Ask `allJobs` wherever an order of either one counts, and `state.jobs` only for its own. What a machine can make now comes from `choicesAt`, not from `recipesAt`.
- The walk of the robot is only drawn (Marcin, D56): `walker.ts` in `packages/render` lets it turn on the spot and walk head first a little behind the sim. Never slow the robot down in the sim for it.
- Corridors join and split only at a Junction (`relay`, D63), a building that `runCorridors` treats like any other. It may stand on a piece: `splitAt` cuts the corridor there, for orders (`linksOf`) and when it is built. What it carries comes from its corridors (`junctionCargo`) and is never saved.
- A Junction joins up to `relay.branches` corridors into one or splits one into as many (D67): only `relayFull` in `jobs.ts` decides it. Ground that takes research to build on is `terrainTech` of a building.
- What fits in storage comes only from `roomFor`, and which side a corridor uses from `portsOf`. Neither is saved. Saved are only `facing` and the sides the player `forced`.
- Turning a building (D61): `turnTo` drops what does not fit and `reconnect` joins what does, except pairs in `state.unlinked`. Only a laid corridor (`cutByTurn`) stops it, until the player agrees with `cut` (D62). What it changes comes from `linkChanges`, what each side shows from `portViews`.
- `facing` counts counterclockwise, like `DIRECTIONS`. On the screen R turns clockwise: use `turned` in `panel.ts`. A side is IN, OUT, `none` for a plain wall, or null for any (D62).
- Pictures of buildings bring the rails of their ports, and shapes get theirs from `drawRails`. No icons on gates (Marcin, D66): `drawPorts` shows only what a turn does and which sides are forced. `statusMarks` says which marks stand in the middle (D62). No mark of a state may cover the middle of a wall.
- Gates never light up or move where goods pass (Marcin, D66, instead of the old rule in D62). Goods show as mites, and Water as a light on its corridor: `litCorridors` in `lens.ts` decides that by `flow` alone, never by the status, and `flow` is 0 only if nothing moved.
- Whether a corridor fits the sides comes only from `wrongEnd` in `ports.ts`, and whether two neighbours would share a side from `sharedSide`. That one refuses orders only, it never cuts what is there (D60). What a new building connects to comes only from `autoConnect`, for the ghost and for the order.
- What a player may know about a hex comes only from `survey`. Never show the type or the technology of an unreadable deposit (D16).
- Sim state is plain JSON. If its shape changes, raise `SAVE_VERSION`, add a migration and test it with an old save.
- If the recorded value in `determinism.test.ts` changes, sim behaviour changed. Update it only on purpose.
- Ids are older than some names: `smelter` is the Grinder, `metal` is Components (D29), `depot` is the Exploration Depot and `hub` is the Supply Depot. Keep the ids, saves use them.
- Gameplay content is data (see `STRUCTURES`, `CORRIDOR_TIERS`, `TERRAINS`, `DEPOSITS`, `EXPANSION`, `EU_VALUES`, `PICKUP_ROLES`, `JOB_PERCENT`, `TOOL_TIERS`, `RECON_TIERS`, `ECOLOGY`, `TECHS`), not `if` chains on ids.
- Do not resolve a TBD yourself. Give Marcin two options worded to paste to Gemini, and wait for the answer.
- The map is a stack of layers (`render/src/layers.ts`, D52): land, flows with the buildings on them, moving parts, marks of buildings, and the overlay. Moving the camera moves them and paints nothing but new strips. Whatever a layer draws must be in its looks (`looksOfFlows`, `looksOfBuildings` in `renderer.ts`), or a change of it stays unseen, and must stay within `REACH` of its hex.
- Hexes have a flat top (D57); only `layout.ts` in `packages/render` knows it, and side names come from `SIDE_NAMES`.
- Pictures are named only in `apps/web/src/art.ts` (D56). New art is SVG: only the machine, on a transparent background, without ground or arrows, with rails to the middle of every wall that has a port. A Junction has none, `drawRails` adds them. Tracks are the same belt as those rails, equally wide and with the same ribs (Marcin): change `RAIL`, the pictures of tracks and those of buildings together. All hulls have the same size (Marcin, D56): `RAIL.depth` and `CUE_BOX.depth` follow from it, and mites go in there. A null, or a file that does not load, falls back to the shape in `GLYPHS`. `sprites.ts` keeps each picture scaled to the zoom, so a paint only copies pixels. What moves by itself follows the game tick, and parts of buildings only while the building works (Marcin, `machines.ts`), has the `moving` layer, and stops below `MOTION_ZOOM` and while the map moves.
- Whatever moves with the mouse (hover, ghosts) is drawn on the overlay, never on the map. The renderer asks its port cache (`render/src/ports.ts`) for sides, not `portsOf`.
- Hover is looked up at most once per frame. Never read sizes from the page on a move of the mouse. `npm run dev`, or `?perf` on a build, shows frame and step times (F3 hides them).
- What holds a building up comes only from `blockersOf`, and totals from `goodsTotals`, both in `diagnostics.ts` (D49).
- Power comes only from sources on the map (D58): `sourceAt` says what lies on a hex, `taps` which building fits, `makesOf` what it gives. Never read `power.makes` of a building, and never put a generator that stands anywhere. Vents, seams and their power are in `DEPOSITS`, their places in `SOURCES`, counted from the edge of the first land. `START` in `world.ts` holds the size of that land and where its rift begins (D59, D69). `fumarole` is the Thermal Rift, and each of its hexes is a source of its own.
- A region is large and will grow much more (D68). Nothing that runs in every tick, frame or move of the mouse may go over all of it: use `claimedHexes` or `knownHexes` instead of `hexesOf`, and `cellsIn` or `openCells` of `region.ts` in `packages/render`. Chunks are found by `placeOf`. Places in a chunk beyond the edge hold `VOID`.
- Water comes only from `generateLakes` (D70), which keeps lakes from cutting land off. Put no water anywhere else.
- Tests that are not about making regions play on `small` or `opened` in `helpers.ts`, which are recorded. What has to hold in every region goes over `regions`.
- Only `loadGame` loads a game to play on. `deserialize` also reads games too old for that, for tests.
- Keys are in `keys.ts`, lenses and their legends in `lenses.ts`, tooltips in `hover.ts`, dragging corridors in `route.ts`, all in `apps/web/src`.
- Design for mouse, keyboard and a desktop screen. The next work is the PC vertical slice in `docs/PLAN.md`, one step per pull request.
- Anything outside the current phase goes in the Parking Lot in `docs/PLAN.md`, not into code.
