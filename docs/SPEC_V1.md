# Spec v1 (draft)

Working codename only. Anything marked **TBD** waits for Marcin.

## Fixed

- Grounded, near-present post-apocalyptic salvage. No combat.
- PC first: desktop, with Steam as the target (Marcin, 2026-12-30). It is played with mouse and keyboard. The browser version stays for development and playtests. Phones and tablets are in the Parking Lot.
- Low-burn 2D.
- Five channels: Solids, Liquids/Gases, Power, Waste, Ecology. Solids, liquids and waste travel through corridors, Power spreads through pylons (D25), and Ecology is a field on the map (D3).
- Builder: a non-human, six-legged salvage and construction bot, inspired by Rocky from *Project Hail Mary*. Its legs align with the six hex edges.

## Decided

Marcin decided D1 to D25 on 2026-12-29, the scope of D27, and D28 to D34. The present D33 and D35 to D52 followed on 2026-12-30, and D53 to D57 and D61 to D67 on 2026-12-31, and D68 to D83 on 2027-01-01, and D84 to D96 on 2027-01-02. D58 is a trial of the direction that Marcin gave on 2026-12-31, and D59 follows from playing it. D26 and the use of water in D27 follow Claude's Phase 2 plan and can still change. All are built except D19, which is configuration only, and the storage tiers above the Supply Depot (D32), which come later. D12 was replaced the same day: beacons are retired. D15 was replaced by Exploration Units.

### D1. Routing: nodes linked by corridors

- The player places nodes and links them with corridors. Each corridor has a capacity. A corridor that is longer than a touch is laid as pieces on the hex grid (D42).
- Corridors have upgrade tiers, for example haul, then belt, then trunk. Tiers are data.
- Flows can merge and split. A corridor joins exactly two nodes, so merging and splitting happen at nodes. D6 says how a split is shared out.
- Why: easy to use by touch, and cheap to simulate and draw on phones. Tiers and merge/split keep the optimization depth.

### D2. Waste with nowhere to go: the building stalls

- A building that cannot get rid of its waste stops until the waste is cleared.
- The sim may report an "overflow/venting" warning flag. The flag is information only: it removes no waste and harms nothing.
- No permanent tile destruction in v1.
- Why: deterministic, recoverable, and safe for capped offline catch-up.

### D3. Ecology: a field, not cargo

- Ecology is a value on the map that buildings raise or lower. It spreads to neighbours (diffusion).
- Scrubbers, wetlands and prevailing drift shift it.
- Buildings change it only while they work. Stored waste does not, so the venting flag stays information only (D2).
- It never travels through a corridor and is never held in an inventory. Code that moves cargo must select transported channels from channel data, not by checking for the id `ecology`.
- The value is stored per hex (D8), and drift is fixed per region (D9).
- Why: it is a condition of a place, and it keeps the other four channels clean.

### D4. Map: a finite region

- v1 plays on one fixed region, chosen at the start. No new chunks open during play.
- The size is data. Since D68 it is a hexagon with 60 hexes a side, and the real game will have a much larger one.
- Why: bounded saves, and predictable memory and frame rate on phones. It also leaves a clean hook for "Regional Charter" runs on a new seed, which are in the Parking Lot.

### D5. Corridor cargo: one channel per corridor

- Each corridor carries exactly one transported channel. Channels never share a corridor.
- Its capacity can be upgraded through tiers (D1).

### D6. Splitting flow at a node: even split first, ranking later

- At the start, outgoing corridors share the flow equally. A share that one cannot take overflows to the others.
- Research later unlocks ranked splits: the player ranks outgoing corridors, higher ranks fill first, and equal ranks split evenly.
- Valves and counters are in the Parking Lot.

### D7. Distance: flow rate only

- A corridor moves up to its capacity per second. Length affects only how long the robot builds it (D42), not delay.
- No per-item transit entities or arrays, ever. If a delay turns out to be needed, it is at most one number per corridor (a lag or fill level).

### D8. Ecology resolution: per hex

- Every hex on the finite map has its own ecology value.

### D9. Prevailing drift: fixed per region

- Each region has one drift direction and strength, set by its seed. It does not change during play.
- Seasonal shifts are in the Parking Lot. If they come, they must be safe for offline catch-up.

### D10. Avoiding a waste deadlock: two fallbacks

- A basic waste processor costs 5 Components (D46) and needs nothing but 0.5 Power per second (D40).
- The environment also absorbs a trickle of waste. D11 defines it.
- The trickle must stay too slow to live on. Since D60 one processor clears what 3 Grinders make. The Recycler is the way to get Scrap back out of waste, no longer the fastest way to be rid of it. The rates are data.

### D11. Environmental absorption: a trickle

- Waste held by a building shrinks at a slow rate. The rate is data and is never zero.
- Phase 1 had the same rate everywhere. Since Phase 2 it depends on ecology (D26). It has no effect on ecology.
- Why: it guarantees a way out of every waste deadlock.

### D12. Claiming: no beacon, only touching land

- A hex can be claimed if it is explored and touches the player's land. Claiming costs Exploration Units (D15) and bot time.
- What holds expansion back is the price (D15) and unreadable signals (D16), not a radius. There are no rules against long, thin claims.
- Claim Beacons were retired. An older save loses them and gets back what was paid for them.

### D13. Basic Waste Processor: in Phase 1

- It is the fifth Phase 1 structure, with a placeholder shape. Waste reaches it through its own corridor (D5).
- It only removes waste. The Recycler (D27) turns waste into something useful.

### D14. Removing a building that holds waste: blocked

- A building can only be removed once its waste is gone. The panel shows how much is left and about how long it will take.
- The player can unlink incoming corridors from the same panel, so that no new waste is made.
- Moving a building follows the same rule. The move cannot be ordered while the building holds waste.
- Once a move can start, the building stops working and takes no more deliveries, so it cannot fill up with waste again. While the move still waits for land, the building works on. A move that is only planned changes nothing, and a plan cannot start it while the building holds waste.
- A moved building keeps its goods. A move that would break a corridor is refused (D48). Moving is free (D41).
- Removing and unlinking are instant and need no bot, so a stuck factory can always be freed.
- A misplaced building can be undone for a full refund as long as it has made or received no waste.
- Why: waste stays a real constraint, and rebuilding does not dodge the stall (D2).

### D15. Expansion cost: a budget in Exploration Units

Every claim has a budget in Exploration Units (EU), paid from the EU bank that depots fill (D22). Goods that took more work are worth more EU. Three layers multiply:

| Layer | Effect |
|---|---|
| 1. Distance from the start | The main ramp |
| 2. Hexes claimed so far (D17) | Keeps rising, but ever more slowly, so a very large base never goes flat |
| 3. Land and deposit | A multiplier per terrain and deposit. A deposit can also need a technology (D16) |

- Nothing demands a certain good or technology. Far land simply has a large budget, which is easier to fill with better goods. The earlier technology gate by distance is gone.
- The budget is taken from the bank in one go when the claim is ordered. If the bank holds too little, the claim is refused and says how much is missing. Cancelling a claim puts its EU back.
- Only the bank pays. Goods in storage are never spent on land.
- The inspector shows the budget, what the bank gives and the EU that remain.
- Everything is data: `EXPANSION` in `expansion.ts`, `EU_VALUES` in `eu.ts`, `claimPercent` in `terrain.ts` and `deposits.ts`.

### D16. Deposits and "Unreadable Signal"

- Every deposit is placed when the region is made, from the seed alone, and saved with the map.
- Seen without its technology, a deposit hex shows only "Unreadable Signal". The game never says what it is or what would read it. It has no price and cannot be claimed.
- After the technology is unlocked, the signal turns white on the map and its panel offers "Re-scan the signal". This is a job (D18), and the slowest one. When it is done the hex becomes readable. The deposit is the one that was always there.
- `SIGNAL_TIER` in `recon.ts` can hide signals until the sensors reach a tier (D20). A hidden signal stays in the fog, and scouting it again later finds it. It is 0, so signals always show.
- Rules that keep a region readable: no deposit on the first land or beside it, none on a shore (D70), at most 10% of the hexes at any distance, and never two side by side. Gated land can therefore never wall off other land.
- Uranium, read with Electricity, is the first deposit. No building uses it yet.

### D17. Scouting is free: volume counts claimed hexes

- Exploring costs no EU and never changes a price.
- The volume factor grows only with the number of hexes claimed since the start. The save stores that count (`expansion.claims`). It goes up when a claim is done and never goes down, so nothing the player builds or removes changes a price.
- Claims that are ordered and not done count too, so ordering many at once costs the same as one after the other.

### D18. Bot jobs: a queue with timers

- Scouting, re-scanning a signal, claiming, building, moving, linking, upgrading and improving tools are jobs. The bot fetches what the job needs (D31), walks to the place, then works for a number of ticks.
- A job tick is 0.1 seconds of game time. Jobs run only on the game's own ticks, so they are deterministic and never use a clock.
- Ticks = base ticks x job type x tools, rounded up, at least 1.
- Rearranging is cheap and pushing outward is not: see the job table below.
- Better tools speed up all work and walking. Each tier costs materials, and the last one also needs a technology.
- The queue has no limit. Jobs can be ordered at once or staged as a plan, shown as ghosts on the map. A plan does nothing until it is started, and can build on itself: a planned corridor can join two planned buildings.
- "Copy this block" repeats a building, its neighbours and the corridors between them somewhere else, as a plan.
- The bot takes the first job that can start. A job that waits for land or a building is passed over and never holds up the others.
- **Paid on the click (P4).** Ordering a job checks its whole price and takes it in one step: buildings, tools and claims. Corridors, upgrades and moves have no price (D41). If anything is missing, the order is refused, the button names what is missing, and nothing changes. So two orders can never spend the same goods, and no order waits for its price. Scouting stays free.
- Cancelling a job refunds it in full, whether it waits or is under way.
- A plan is kept apart from orders. It costs nothing and reserves nothing. "Start the plan" pays its jobs in order. Those that cannot be paid stay in the plan, and the job list names what the first of them needs. A plan is a preview, also after a save is loaded: it never blocks an order, and an order never leans on it. A planned job gives way when the same place is used for real.
- A move, and jobs that count on where that building stands, stay in the order they were given in, because that is what they were checked for. Cancelling the move also cancels and refunds the later ones.
- Every waiting job says what it waits for: an earlier job, another bot, or waste to clear. Each one can be moved to the front or cancelled.
- An upgrade shows its state, progress and time left on the corridor and on its button, with Cancel beside it. The corridor keeps working until the upgrade is done.
- A job that can no longer happen is dropped and refunded.

### D19. More bots: one more job at a time, nothing else

- A game has one bot. Rules for more are configuration only (`FLEET` in `fleet.ts`): nothing in the game adds a bot yet.
- An extra bot only works on one more job at the same time. Production, corridors, tools and prices never depend on the number of bots.
- An extra slot is permanent, never rented or timed. The limit is the same whether a slot was earned or bought, and the save does not record which it was.
- Skins and other cosmetics never change the sim. Store and billing are in the Parking Lot.

### D20. Scouting range: counted from claimed land

- A bot can scout a hex if claimed land lies within the range: 2 hexes at first. Two technologies raise it to 3 and then 4 (`RECON_TIERS` in `recon.ts`). The sim enforces this, not only the UI.
- Structures never extend the range. A claim in the queue counts for planning, and the scout then waits for it.
- A claim shows its hex and the hexes next to it. A bot that scouts or re-scans sees one hex around it, but never beyond the range. No other trip lifts fog (D39).
- The walk of a scout has a longest time, so a trip across a large base never locks up the bot. It can be cancelled on the way.

### D21. Prices on the map, by zoom

- Only land that can be claimed next shows a price. Claimed land stays clear.
- Zoomed out, chevrons show a band: one is easy, two is a heavy drain on the bank, three is more than it holds. Colour says the same.
- Zoomed in, or in claim mode at any zoom, the exact EU show. Muted is easy, amber takes at least half of the bank, red is not affordable yet.
- Claim mode stays on until it is switched off. A tap on a priced hex claims it.
- Prices are worked out again when land or orders change, and at most once a second when only the bank changes. The map redraws only if a price or band changed.

### D22. Exploration Depot: goods become EU, in one shared bank

- Any good with an EU value can be sent to a depot through a corridor. It becomes EU in the same tick and goes to one bank for the whole base. A later product only needs its value in `EU_VALUES`, and every depot takes it.
- A depot holds nothing. It can be removed or moved at any time without losing EU, and the bank stays usable with no depot at all.
- Conversion is final. EU never turn back into goods.
- Waste has no EU value, so a depot is no way around the trickle (D10, D11) or the removal rule (D14).
- A new depot takes every good that has an EU value. The player can block and allow each good per depot. A corridor that brings a blocked good says so at both ends.
- A Storage Yard or Supply Depot never gives its last 30 Scrap to Exploration Depots, so there is always enough for a first building. The reserve applies to depots only: building, linking and other buildings may still use it, so it never holds up clearing waste or restarting a stalled base.
- Several depots work side by side. Only corridors limit how fast goods arrive.

### D23. Storage Yard: one kind of goods

- A Storage Yard stores one good. A new yard settles on the first good that arrives, from its oldest corridor. The first yard of a region stores Scrap.
- It keeps that choice when it runs empty. The player can set another good, or clear the choice, once the yard holds nothing else. So a yard never mixes goods by choice.
- A corridor that could carry nothing because of this is refused, with the reason. An existing one stops and says why.
- Refunds go to the yard for that good, then to a yard that is still free, then to the oldest yard. So a yard can hold a little of another good. It can be spent or sent on, and no corridor adds to it.
- The Supply Depot is the building for several goods (D32).
- Why: a route and its bottleneck can be read off the map.

### D24. No corridor runs through a building

D42 replaces how a corridor lies: one longer than a touch is a line of pieces, and each piece takes its hex. So the rule below now simply reads: a hex holds one building or one piece. The rest is kept for older saves.

- A corridor is a straight line. It crosses the hexes whose inside it runs through. A line that only follows an edge crosses neither hex.
- Nothing can be built on, or moved onto, a hex that a corridor crosses until the player unlinks that corridor. The button names the corridor. This holds for every building, also one that could pass the goods on.
- An earlier version joined such a building to the corridor. Marcin took that back on 2026-12-29. Corridors that it had already joined stay as they are.
- A new corridor, or one that a move would drag along, cannot be ordered across a building that is there or planned.
- An older save can still have a corridor that runs through a building. It is cut when the save loads, and both ends show a warning until they are linked again or the player hides it.

### D25. Power: local pylons with a ring

- A Power Pylon serves every building within 2 hexes. The map shows the ring.
- A Crystal Focus has a ring of 2 hexes too (D43).
- Pylons and Focuses whose rings can meet, up to 4 hexes apart, join by overhead wire without an order or a price. Wires are drawn, and an early tangle is accepted. They cross anything.
- Joined pylons form one grid. No hex is ever in two grids.
- Power is made and used in the same tick. It is never stored, carried by a corridor or turned into EU.
- In a shortage every user in the grid slows by the same share (D38). Nothing breaks. With more power than needed, every maker gives the same share.
- The Crystal Focus needs neither power nor fuel, and its price can be made by hand, so a base can always start again (D28, D48).
- For power this replaces D1, D3 and D5, which had it travel through corridors.
- Distributed grids and underground lines are later unlocks (Parking Lot).

### D26. Absorption follows ecology

- Waste held by a building shrinks at 50% of the normal rate on the worst land, 100% on neutral land and 150% on the best. The floor is never zero, so every waste deadlock still clears by itself.
- That is the only effect of ecology for now. It never damages a building or slows one directly.
- Land slowly returns to neutral. The drift carries dirt out of the region at its edge.

### D27. Water: minimal, for recycling and restoring land

- Water uses the corridors that already exist (D1, D5). There is no pipe system of its own.
- Its first uses are the Recycler, which turns waste, water and power into Scrap, and the Wetland, which raises ecology.
- A Recycler returns an eighth of the Scrap that a Grinder took to make the waste, so no loop makes Scrap from nothing. That Scrap is an ordinary good, and a depot takes it.
- A pipe network, bypasses, overpasses, freezing and mechanical transport are in the Parking Lot.

### D28. A base can always restart

- The robot can always gather Scrap by hand, which costs nothing but time (D45). That pays for a new Salvage Extractor, which is not free any more (D46). Grinding by hand gives the Components for a Crystal Focus, the first power (D48).
- Every corridor is free too (D41). So a base with no Scrap and no Components can always earn Scrap again.

### D29. Scrap ends at the Grinder

- The Grinder, called Basic Smelter before, breaks salvage into Components and Waste. Components were called Metal before. Both keep their old ids in the code and in saves (`smelter`, `metal`), so no save has to change.
- Scrap pays for Salvage Extractors (D46), Storage Yards, the Grinder and the Exploration Depot. Everything after that costs Components.
- A depot still turns Scrap into EU, and the Recycler still returns Scrap.

### D30. Crystal power

D58 replaces where power comes from and how the Power Network is found.

- The base core, which gave the first power, is gone. The first power comes from a Crystal Focus that the robot builds from Components made by hand (D48).
- The Crystal Focus, which bundles starlight, replaces the Scrap Burner. It needs no fuel and no corridors, makes no waste and leaves ecology alone, at half the output.
- The Power Network is the first discovery. It comes by itself with the fifth claimed hex (a placeholder) and unlocks the Power Pylon. Until then its button says how many claims are missing.
- Crystal Focus, Water Pump, Recycler and Wetland need no discovery (D48).
- A Scrap Burner in an older save becomes a Crystal Focus. Its fuel and what its corridors cost go back to storage. What was paid for the burner stays on the building and comes back if it is removed.
- A base that had a pylon or a burner, built, ordered or planned, or that has claimed 5 hexes, knows the Power Network already.

### D31. Robot backpack

- The robot carries the materials of its job: it walks to a yard, loads, brings them to the site, and works once everything is there.
- The backpack has 4 slots (D48). A job that needs more takes several trips, so a large job takes longer and is never impossible (P5).
- It loads where the goods were set aside when the job was ordered (D45), and can stop at several places on one trip.
- Paying does not change (D18): goods are set aside for the job on the click. So a source never runs short halfway, and cancelling at any moment gives back everything, also what is in the backpack or at the site.
- Scouting, claims, gathering and corridor pieces need no goods, so the robot goes straight there.
- The panel shows the stage, the goods and the trip, for example "fetching 20 Scrap", and the trip if there is more than one. The robot shows a crate while it carries something.
- The robot carries goods for one job at a time. There are no haul or dispatch queues (Parking Lot).

### D32. Storage tiers

- Basic Storage Yards hold one good each (D23). They are for restarting stalled lines and for simple raw materials.
- The Supply Depot is a hub for several goods. It costs 25 Components (a placeholder), and what it holds can be spent like the goods in a yard. Tiers above it come later. Yards stay as they are, also for Components.
- **Slots.** It has 6 slots. Each holds one stack of one good: 50 Scrap, 100 Components or 50 Waste, because bulky goods stack lower. All goods share the slots. If two goods want the last one in the same tick, the oldest corridor gets it. The numbers are placeholders.
- **Waste** can be stored. It does nothing there and does not shrink. It leaves only through a corridor to a building that takes it. While the depot is full, a Grinder that sends waste there stalls as usual (D2). Water stays out.
- **Sides** set themselves, unless the player forces them (D35).
- **Corridors stay one-way.** Two buildings share at most one corridor per channel. The exception (Marcin, 2026-12-29): a depot may have a second, separate one in the opposite direction if the two never carry the same good. So one depot can feed a Grinder and take its Components back. Goods never go in a circle between two depots, or a depot and a yard. A depot can take both goods and waste from a Grinder, so the player picks the channel when linking.
- **Moving** is refused unless the depot is completely empty. Once a move is ordered, nothing more goes in. **Removing** is refused only while waste is inside (D14); other goods go back to storage. One Storage Yard always has to stay.

### D33. Fixed sides and rotation

Marcin decided this on 2026-12-30. It replaces the earlier idea of sides that set themselves by the first corridor.

- A Grinder has three IN sides next to each other and three OUT sides across from them. A Recycler has fewer since D67. Every corridor obeys them, also one that the player links by hand.
- A corridor uses the side that faces the other building. A line that runs right between two sides may use either.
- Two corridors between the same two buildings, one each way, are the exception: the one back may use the side right next to the first one. So one depot can still serve a Grinder's whole loop (D32). That side must be free (D60).
- Turning a building is free and happens at once. Since D61 it sorts out the corridors, and since D62 only a laid corridor stops it. A move that would break a corridor is refused, too (D48).
- "Link to…" marks only what a right side faces. A refusal names the side and says to rotate.
- Wetlands only take, on any side, so they do not turn. Neither does storage (D35). A Salvage Extractor turns since D62, a Water Pump and a Waste Processor since D67, because each has a single port.
- A copied block keeps how its buildings are turned, but not the forced sides of storage.
- In an older save, each Grinder and Recycler turns to where most of its corridors fit. The rest are cut, and the building says so.

### D34. Water tiles

- Water is a terrain that shows on the map. Nothing can stand on it, and no deposit lies under it.
- A Water Pump stands on land next to water that the player has seen. This is checked when it is ordered, built, moved or copied. A refusal never gives away water in the fog.
- Every region opens with a lake beside the first land (D70). So a first pump always has a place. The first land is always dry.
- Water covers 8% of a region (a placeholder). It is walked and priced like Basalt Rock.
- **Only the shoreline is open (Marcin, 2026-12-29).** Water can be claimed only next to land the player has claimed. Water next to other water does not count, and a bot is not sent there. Until D70 what lay further out also stayed in the fog. Later research may open it (Parking Lot).
- Claiming water one tile wide shows the land behind it, and that land can be claimed. Lakes never cut land off (D70), so every hex of land stays within reach of claims.
- Corridors are physical, so none crosses water (Marcin, 2026-12-29). No piece can lie on it (D42).
- No piece can lie on unexplored land either, whatever is there. The refusal does not give water away.
- A corridor in an older save that crosses water is laid round it when the save loads, or cut if there is no way (D42).
- The robot crosses water only to scout, re-scan or claim, and to come back from that, at the pace of rock. It never hauls or builds across water, claimed or not (D39).
- Bridges and floating corridors are a later unlock (Parking Lot).
- An older save gets water only where the player has not looked yet. Pumps that already stand run on where they are. A pump that was ordered or planned in a place without water is dropped, and its price comes back.
- Drilling for water is in the Parking Lot.

### D35. Sides of storage

- Storage Yards and Supply Depots have the same six sides, and the map shows an arrow on each one in use. A yard still holds one good and switches only while empty (D23), and still moves with its goods.
- **Auto** is the default for every side. What comes in turns the side it arrives at to IN. What goes out takes the nearest side that is not IN. While something goes out, one side is kept for it. This follows from the corridors, so it is never saved.
- **Force IN and Force OUT** set one side for good. It never changes by itself. A corridor that would need it the other way is refused, with the reason. The sides on Auto arrange themselves around it.
- A side cannot be forced against a corridor that is there or ordered, until that one is unlinked or cancelled.
- Waste is a good like any other here: it does nothing by itself.

### D36. Corridors that come with a new building

- Picking a building shows it as a ghost, with its corridors to the six hexes around it. A suggested rotation gives it the most corridors. The player can turn it, move it, or switch auto-connect off.
- The panel lists each corridor, the price of the building, and each neighbour that gets none with the reason. Nothing is paid before "Build", which orders all of it or nothing. The corridors open when the building stands (D41).
- One corridor for each neighbour. It passes the same checks as one that the player orders: sides, forced sides and one good per yard. A line of pieces that already ends at the hex, on a side that fits, joins too (D42).
- Never by itself, though the player may link it: storage to storage, and waste into storage. Waste goes only to buildings that clear it.
- An Exploration Depot takes only from a Grinder by itself, because goods there turn into EU for good. Storage and Extractors do not feed it unless the player links them (Marcin, 2026-12-30).
- A Salvage Extractor gets one corridor out at most, to a building that uses Scrap before storage. One that already gives somewhere is left alone (D37).
- It happens only when a building is placed. Moving or unlinking never adds a corridor. Turning does since D61.

### D37. An Extractor gives to one building

- A Salvage Extractor has one corridor out, also when the player links by hand or plans (Marcin, 2026-12-30). A further one is refused, and the refusal names the building it gives to now. Unlink that one first to change it.
- To share its Scrap, link it to storage, which may give to several buildings.
- Extractors in older saves that already have several corridors keep them. They work and can be upgraded, but once unlinked they cannot be linked again. Copying such a block copies only the first.

### D38. A power shortage slows, it never stops

Marcin decided this on 2026-12-30. It locks in and sharpens what D25 says.

- Each grid balances by itself: **efficiency = supply / demand**, never above 100%. Every user on it runs at that share of what it could do. A shortage never reaches another grid.
- Demand counts only what could work in this tick. A Pump with a full tank or a Recycler without Water asks for nothing.
- Speed goes in whole percent and rounds down, so a grid never uses more than it makes. Without any supply it is 0%.
- A slower user takes in less and gives out less, at the same ratio. No goods are lost, and no slot goes below zero or over its limit.
- The stock bar shows supply and demand of the tightest grid, once anything makes or uses power. In a shortage it warns, with the percentage and how many grids are short.
- On the map a short grid has dashed orange wires, and an orange ring on the power lens. Each user it slows has a triangle, with the percentage close up (D62). The panel shows each full rate beside the rate now.
- A waste jam stays a state of its own, with its own badge. Since D40 a Grinder can have both troubles at once, and shows both. A slowed Recycler or Waste Processor clears less waste, which can still fill a Grinder later.
- D40 gives the numbers.

### D39. Hauling stays on claimed land

Marcin decided this on 2026-12-30.

- For building, moving, linking, upgrading and improving tools, the robot walks only over claimed land. It never crosses fog, land that is explored but not claimed, or water, even claimed water. It takes the shortest way round.
- These trips lift no fog, and neither does the walk to a claim. A finished claim still shows its border (D20).
- If no claimed land joins the site to storage, the order is refused with "No claimed path" and costs nothing. A job that is already in the queue shows the same words, or "Source unavailable" if it has goods set aside (D45). It stays paid, holds up nothing and starts by itself once claims make a way. It can be cancelled for a full refund.
- Scouting and re-scanning go straight there over any ground, as before. A claim goes over claimed hexes, water too, and then onto the new hex.
- Land that only a claimed strip of water joins to the rest can be claimed, but not built on until bridges are unlocked (Marcin, 2026-12-30). In 40 of 200 regions tested there is a little such land: at most 14 hexes, never within 6 hexes of the start.
- After such a trip the robot may stand outside. For its next job it first goes back to its land by the short way, without lifting fog. From there on it stays on claimed land.
- `JOB_TRAVEL` in `fleet.ts` says how each job travels, and `noHauling` in `terrain.ts` which ground is closed to hauling.

### D40. What buildings draw, and the starter base

Marcin decided the numbers on 2026-12-30. They are for a base of 2 to 3 Extractors, 1 Grinder and 1 Basic Waste Processor.

| Makes, per second | | Uses, per second | |
|---|---|---|---|
| Crystal Focus, with a ring of 2 hexes of its own (D43) | 2.0 | Salvage Extractor | 1.0 |
| | | Grinder | 1.5 |
| | | Basic Waste Processor | 0.5 |
| | | Storage Yard, Supply Depot, Exploration Depot | 0 |

- On one Focus, 2 Extractors, Grinder and Processor run at 50% (2.0 of 4.0), and with a third Extractor at 40%. A second Focus raises that to 100% and 80%.
- Range is local: a user that no ring reaches stands still, with "No power reaches it". Pylons and Focuses join by wire (D25, D43). There is no wiring along hex edges.
- The tighter limit names the state of a building. A Grinder held at 20% by its waste stays "Waste is full" in a shortage, and also carries the mark of the shortage. A jam lowers the demand, because demand counts only what could work (D38).
- A new region has 9 claimed hexes: the middle and the 6 around it, plus two dry hexes just outside for storage. At least three are Scrap Fields. A Focus in the middle reaches all 9.
- Placing a building that uses power shows all rings, and what the grid would have and need.
- Claude's readings, not confirmed by Marcin: Water Pump and Recycler stay at 1.0 and the Wetland at 0. Saves from before keep their land and buildings, and nothing is removed. A building of theirs that no ring reaches stands still until it is moved or a pylon reaches it.

### D41. Links are free, and touching bays join by themselves

Marcin decided this on 2026-12-30. It takes the price off every corridor, and replaces the free first corridor of D28.

- IN and OUT bays are a part of every building. Linking, upgrading a corridor and moving a building cost nothing, at any length. Nothing comes back for a corridor either, so Unlink only stops a flow.
- **Two buildings side by side** link at once and without the robot, as soon as both stand. A link to a building that is still on order opens in the tick that it is finished. One that counts on an earlier move waits for that.
- A link still exists only where auto-connect or the player makes it. Two buildings never start trading by themselves, and an unlinked pair stays unlinked, also when one of the two is turned (D61).
- **Longer corridors** are pieces that the robot lays (D42). Laying, upgrades and moves follow the rules for claimed land (D39). Buildings side by side need no way for the robot.
- Everything else about corridors stays: sides and rotation (D33), Auto, Force IN and Force OUT (D35), one good per yard (D23), empty-only moves of a depot (D32), one way, one OUT per Extractor (D37), nothing built on a corridor (D24), and water and unexplored land (D34).
- In an older save, what was paid for corridors, and for ordered links, upgrades and moves, goes back to storage once, when it is loaded. Those jobs stay in the queue.

### D42. Longer corridors are pieces on the hex grid

Marcin decided this on 2026-12-30: "longer corridors are placed on hex grid like buildings", with one IN and one OUT at first. It replaces the straight lines of D1 and D24.

- A **piece** takes one hex. It has one IN side, one OUT side and one channel. OUT lies straight across, or one side to the left or right of that. A sharper turn takes two hexes (D64). Nothing else can stand on its hex, and no two pieces share one.
- Pieces hand on to each other where OUT meets IN on the same channel. A **line** that starts at the OUT side of a building and ends at the IN side of another is a corridor, and goods flow. It joins by itself, without an order, as soon as the last part stands. Each end uses exactly the side that its piece touches.
- A line that is open carries nothing and holds nothing. The map rings its open ends, and the panel names the hex and the side. A line never splits or merges, except at a Junction (D63).
- A line has the tier of its slowest piece. An upgrade lifts every piece of the line that is behind, in one job.
- A piece is free. The robot lays it, over claimed land (D39), on claimed land that is not water. So each piece is a job, at the ticks of one hex.
- **Laying:** "Link to…" marks the hexes around the building. Tap a building side by side to link at once, or tap free hexes one by one, then a building to finish. Tapping a piece that is drawn takes it back, with all after it. A line can also stay open and go on later. A single piece is in the build list.
- Turning a piece, changing its shape or its cargo, and taking pieces away are free and happen at once. "Unlink" on a line takes its pieces away.
- Moving a building leaves pieces where they lie. A move that would break a line is refused (D48), and lines at the new place can join it.
- A copied block takes its pieces along.
- **Older saves:** each long corridor becomes a line of pieces on the shortest free way over claimed land, the oldest first. It keeps its tier. Where there is no way it is cut, and both buildings say so. A long link that was only ordered is dropped with the same warning.
- Later, from research (Parking Lot): bridges. Joining and splitting are the Junction (D63).
- `lines.ts` holds the shapes and follows lines. Corridors are worked out from where pieces lie (`joinUp` in `jobs.ts`), after every command and finished job.

### D43. Building needs no power, and a Crystal Focus needs no ring

Since D58 a Crystal Focus stands only on a Crystal Seam and needs research. The Vent Clamp has the same ring.

Marcin decided this on 2026-12-30. It changes D30 and D40.

- Power is only for running. Anything can be built where no ring reaches. It stands idle until power gets there, and the build button and the ghost say so.
- A Crystal Focus makes power, so it needs none in reach, neither to build nor to run. It has a ring of its own of 2 hexes, and serves every building there.
- The ring covers only hexes that are explored. More of it shows as the fog lifts. Nothing can stand in the fog, so this is only about what the map shows.
- Its ring joins those of pylons and other Focuses by wire where they can meet, as D25 says for pylons.
- It costs the same, and needs no discovery since D48.

### D44. Mouse and keyboard

Step 1 of the PC vertical slice (Marcin, 2026-12-30). It changes no game rule. The keys and the details are Claude's choice.

- **Hover** shows a tooltip: what stands on a hex and how it runs, what land costs, or why a click there would be refused. All of it comes from the sim, by a dry run where needed.
- **The build bar** lists every building with its key and price. A building picked there follows the mouse as a ghost and turns by itself to get the most corridors, until the player turns it. A click builds it, and the ghost stays for the next one.
- A building opened from a hex works as before: its ghost stays put. A click on the ghost builds it, one elsewhere takes it there.
- Keys: 1 to 9, 0, -, = and [ pick a building, T opens research (D53), R and Shift+R rotate, Esc goes back, right click leaves what is being placed or else moves the robot (D65), C claims, I opens the robot (D50), WASD or arrows move the map, Q and E zoom. The middle button drags the map too.
- R turns the ghost, or else the piece under the mouse. For a building it shows the turn first (D61).
- Hover and ghosts of buildings are drawn on a canvas above the map, so moving them never redraws it.

### D45. Where construction gets its goods, and gathering by hand

Marcin decided this on 2026-12-30. It sharpens D18, D31 and D39. Points marked (Claude) are Claude's readings.

- **Sources.** An order sets its goods aside at certain buildings, on the click. Only buildings count that claimed land joins to the site. Storage comes first, then machines, the nearest first. What is already in the backpack goes before both (Claude).
- `pickup` in `structures.ts` gives each type its role: `storage` (Storage Yard, Supply Depot) or `buffer` (Salvage Extractor, Grinder, Recycler). A machine gives only what it has made, never its input or its waste (Claude).
- **Allow Build Pickup** is one switch for each type of building, on at first. Switched off, robots take nothing for construction there. Corridors are not affected. Goods that are already set aside are still fetched (Claude). The switch is in the panel of such a building and in the job list.
- **Preview.** Before an order, the panel names every source with its amount, and what a switch or a missing path leaves out. It comes from the same `quoteJob` that the order uses. A refusal says the same.
- **Cancelling.** What was not picked up goes back to its source. What is at the site already goes to storage at once. What the robot carries stays on it, and the next order can use it (D50).
- **A source that breaks.** If the building goes, or no claimed path leads there any more, the job gets other goods at once, as long as they cover all that is missing. If not, it says "Source unavailable", holds up nothing, and starts again by itself once there are enough (Claude). What was brought already stays at the site.
- Goods set aside still lie in their building. So a Supply Depot cannot move while it holds some (D32), and a yard cannot switch to another good (D23).
- **Gathering by hand** is a job on any claimed Scrap Field: 20 Scrap in 200 base ticks (placeholders). It is slower than an Extractor and keeps the robot busy. A field never runs out. The amount is `byHand` in `terrain.ts`.
- **A new game starts with nothing** (Marcin): no yard and no Scrap. The robot gathers 20 Scrap, keeps them in its backpack, and builds the first yard from them. The last Storage Yard still cannot be removed.
- Later (Phase B, Parking Lot): buildings that offer or ask for goods, and logistics networks. `PICKUP_ROLES` and `PICKUP_MODES` are where such roles and modes would be added.

### D46. No building is free

Marcin decided this on 2026-12-30. It replaces the free Extractor of D28 and the free processor of D10. The numbers and the points marked (Claude) are Claude's.

- A Salvage Extractor costs 20 Scrap: one trip of gathering by hand, the same as a Storage Yard. It costs no Components, because they only come from a Grinder, which needs Scrap first (Claude).
- A Basic Waste Processor costs 5 Components, because nothing beyond the Grinder costs Scrap (D29). A Grinder always makes that many before its waste can stop it, and a jam also clears slowly by itself (D11) (Claude).
- So every building has a price, set aside at its sources on the click and subject to Allow Build Pickup (D45). Corridors and moves stay free (D41).
- **Always a way back.** Every region starts with at least three claimed Scrap Fields that the robot reaches over its own land. Fields never run out, and the robot can gather on one even if a building stands on it.
- Buildings in older saves stay. An Extractor that was built or ordered for free gives nothing back.

### D47. Drag to route

Step 2 of the PC vertical slice (Marcin, 2026-12-30). It changes no game rule: a drag gives the same order as clicking hex after hex (D42). The details are Claude's choice.

- A drag with the left button that starts on a building that gives something, or on the last piece of an open corridor, draws a corridor. The cursor shows a cross there. Any other drag moves the map, and so do the middle button and the keys.
- The corridor follows the mouse. Where the mouse skips hexes or passes something in the way, it takes the shortest free way over claimed land. Going back over it takes it back.
- Letting go at a building or another corridor orders it. Letting go on a free hex keeps it drawn, to go on by another drag or by clicks, or to build as it is. Esc or a right click drops it.
- Where it cannot go, the tooltip says why, and the corridor stays as it was.
- A building that gives several kinds of goods uses the first kind that fits at the end. "Link Waste to…" picks one beforehand.
- `pieceWay` in the sim finds the way. `route.ts` in the web app turns the drag into the drawing.

### D48. Slots, grinding by hand, and power from nothing

Marcin decided this on 2026-12-30. It replaces the base core of D30 and D40, the 20 units of D31 and the free moves of D42. All numbers here and the points marked (Claude) are Claude's.

- **The robot has 4 slots.** A slot holds one stack of one good: 50 Scrap, 100 Components or 50 Waste, the same as in a Supply Depot (Claude). A job that needs more takes several trips.
- Whatever is in the backpack takes slots: goods for the job, goods left over, and goods in it that are set aside for an order. So what an order set aside in the backpack always fits back after a cancel.
- If the backpack has no slot for what a job needs, the robot unloads first (D50). If no storage takes what is in it either, the job waits and says "The backpack is full and no storage has room". It keeps what was paid, and other jobs go on.
- **A Storage Yard has 4 slots too**, and still keeps one good, which can only be switched while it is empty (D23). So it holds 200 Scrap or 400 Components. The panel draws the slots.
- **Grinding by hand** is a job on any claimed land (Claude): 20 Scrap into 5 Components in 100 base ticks. The Scrap is a price like any other: set aside on the click, from allowed sources, and given back on a cancel. A Grinder is twice as fast and gets twice as much out of the same Scrap. By hand there is no Waste (Claude). The name is a placeholder. The numbers are `HAND_GRIND` in `fleet.ts`.
- Better tools do not speed up gathering or grinding by hand, so a machine always wins (Claude).
- **No power at the start.** (D58 replaces the rest of this point: the first power comes from a heat vent.) The base core is gone. A Crystal Focus still costs 15 Components, needs no power and now needs no discovery either. By hand that is 60 Scrap, so 3 trips of gathering and 3 of grinding. Power Pylons still come with the Power Network (Claude).
- **Older saves:** a base with any building that uses power gets the 15 Components for a Crystal Focus once, in storage or in the backpack (Claude). What only the core reached stands still until the Focus is built.
- **A move that would break a corridor is refused (Q2-B).** That covers lines of pieces, touching bays, and links that are only ordered or planned. The refusal names the corridor and says to unlink it first. A move after which every corridor still fits is allowed.

### D49. Lenses for how the base runs

Step 3 of the PC vertical slice (Marcin, 2026-12-30). It changes no game rule. The layout and the keys are Claude's choice.

- Every lens has a button of its own at the top. Pressing it again goes back to the normal map. A legend below the bar gives totals over the whole base.
- **Power** (Z): what each grid makes and needs, the shortest first, its share in a shortage, and how many buildings no grid reaches. The map shows rings and wires as before.
- **Throughput** (X): each building shows its share of full speed, each corridor its flow against its capacity. The legend adds up what is made and used of each good per second, what reaches Exploration Depots, and how many corridors are at their limit or blocked.
- **Blockers** (V): only what is held up stays bright. Each cause has a mark of its own: a bolt where no power reaches it, a triangle for a shortage, `…` missing input, `■` output full, `W` waste full (D62). The legend explains and counts them. A building can have several, such as a waste jam in a shortage.
- The lenses for solids, water, waste and ecology stay. Claim prices are hidden on Ecology, Throughput and Blockers, except in claim mode.
- `diagnostics.ts` in the sim works out blockers and totals, for the map and the legend.

### D50. Goods stay on the robot, and the robot shows its cargo

Marcin decided this on 2026-12-30. It changes D45, where the robot put leftover goods into storage by itself. Points marked (Claude) are Claude's readings.

- What the robot grinds stays in its 4 slots. The same goes for everything else it holds without a job: gathered Scrap, but no longer goods it carried for a job that was cancelled (D55).
- Goods leave the robot in three ways: an order uses them, the player unloads them, or a job needs the room.
- **Unload** is an order for one good and one storage building. The robot walks there and puts down all it holds of that good. What does not fit, or is set aside for an order, stays with it. The buttons are in the panel of the robot and of each storage building. D55 adds every other building that takes the good.
- **Room for a job.** The robot unloads by itself only if a job could not start otherwise. It puts down one good at a time, Scrap first, until there is room (Claude).
- An order uses what the robot holds before anything in storage (D45). A robot that a trip left outside its land walks back with its goods, so orders count them too (Claude).
- **Cargo** in the bar at the top, or the key I, opens the robot: its 4 slots with good and amount, how much of each is reserved, and which order it is for. Goods that wait in storage for an order are listed there too. The hex under the robot has a button for the same panel.

### D51. The pace of the slice: steep claims, and research against waste

Step 4 of the PC vertical slice. Marcin asked for the plateau and for the waste research on 2026-12-30. The numbers are Claude's, and that EU pay for research is a working assumption that Marcin has not confirmed.

- **Claims get steep.** The price by distance is 50 + 86x² EU, x being the distance beyond 2. The other layers of D15 stay. Land close to the start stays cheap, so the 5 claims for the Power Network come quickly to a player who takes that first.
- **Components are worth 10 EU instead of 5.** Before, Scrap sent straight to a depot earned more than a Grinder with one Waste Processor.
- **Three unlocks ease waste** (replaced by D53): Better Processing, Better Venting and High-flow Recycling. Each is bought once, at once and for good, from the EU bank, in any order. So a player who is stuck chooses between more land and better waste handling.
- Under Jobs all of them are offered, and in a building's panel those that change it.
- Even with the first two, one Waste Processor does not quite keep up with a Grinder, so the Recycler keeps its place (D10).
- Older saves keep their land, EU and claims. Only what comes next costs more.
- What research changes is data: `IMPROVEMENTS` in `structures.ts`. Rates come from `workDef`, never from `structureDef`.

Measured with scripted players from a new game, regions 1 to 3, 60 minutes. A script never hesitates, so a person takes longer:

| Player | Distance 6 | Distance 9 |
|---|---|---|
| Scrap straight into a depot | 17 to 19 min | Not within the hour, 8 after about 51 min |
| Four Grinder lines, no research | 14 to 23 min | 32 to 39 min |
| Four Grinder lines, both waste unlocks | 14 to 20 min | 25 to 29 min |

With the old numbers, the same player with both unlocks got to distance 9 after 16 to 24 minutes, at most 2.3 minutes after distance 5.

### D52. Smooth panning and hover

Marcin asked for this on 2026-12-30. It changes no game rule and no picture. How it works is Claude's choice.

- **Layers.** Land, flows (rings, prices, corridors, wires), buildings and the overlay are canvases 192 pixels larger than the screen on each side. Panning moves them. Only the strips that come into sight are painted, and at most one layer gets a large painting per frame, unless a part of the screen would stay empty.
- **Changes.** After a game step, only the places that look different are painted again. The robot is a small picture of its own, so its walk repaints nothing.
- **Zoom.** While zooming, the layers are scaled. They are painted sharp 120 ms after the last turn of the wheel.
- **Supply rings** are worked out again only when buildings or explored land change.
- **Hover** is looked up at most once per frame. A tooltip is worked out once per hex and game step, and moving it never makes the browser lay out the page.
- **Timing readout** for development: frames per second, late frames, and milliseconds for the sim, the panel, the map and the overlay over the last two seconds. It shows in `npm run dev`, and in a build only with `?perf` in the address. F3 hides it. Its times are script only: what the graphics card does shows as late frames.

### D53. The Research Studio and its three technologies

Marcin asked for it on 2026-12-31 and chose the four options below. The numbers are Claude's placeholders. It replaces the three waste unlocks of D51.

- **The Research Studio is a building** for 10 Components. Research opens once one stands, in any order, and each technology works for good. How it is paid is in D54. Moving or removing the Studio keeps everything that is known.
- **Waste Relief** is Better Processing and Better Venting in one: Basic Waste Processors clear twice as much Waste (four times before D60), and every building loses its Waste 50% faster by itself. High-flow Recycling is parked.
- **Logistic Channel** unlocks the upgrades to Belt and Trunk. Until then every corridor is a Haul (1.5 per second), less than one Extractor makes. The lock is data on the tier (`CORRIDOR_TIERS`). Laying, turning, unlinking and moving corridors stay as they were, and what was upgraded before keeps its speed.
- **Basalt Extractor** unlocked a building of that name, on Basalt Rock only. Since D67 it is called Basalt Digging and lets the Salvage Extractor stand there. It gives Scrap, so Grinders, yards, corridors, pickup switches and lenses treat it like any other machine.
- The Research button at the top, or the key T, opens the panel. The Studio shows the same. The research buttons are gone from Jobs and from other buildings.
- Older saves: Better Processing or Better Venting becomes Waste Relief, even if only one was known. High-flow Recycling is paid back with 1,200 EU. A save with a faster corridor, or an upgrade ordered or planned, gets the Logistic Channel for free. No save gets a Studio.

Measured like in D51, with at most four Grinder lines:

| Player | Distance 6 | Distance 9 |
|---|---|---|
| Scrap straight into a depot | 17 to 19 min | Not within the hour, 8 after about 51 min |
| No research | 14 to 23 min | 32 to 39 min |
| Waste Relief only | 15 to 20 min | 23 to 28 min |
| All three technologies | 17 to 20 min | 23 to 27 min |

The first two were measured before D54, which does not touch them. The scripted player found Scrap Fields for all its lines and built no Basalt Extractor, so its worth is not measured yet.

### D54. Research uses up Components in the Studio

Marcin decided this on 2026-12-31, after trying D53. Research no longer takes EU. Points marked (Claude) are Claude's readings, and the numbers are placeholders.

- **The Studio needs power and Components**: 1 Power per second, and 1 Component per second while it researches. In a shortage it slows like any other user, and without either it stands still.
- **Components have to be brought to it**, like to an Exploration Depot. It holds 20. A Grinder beside it joins by itself. A Storage Yard or Supply Depot feeds it only if the player links it, so research never draws on storage by itself.
- **Prices**: Logistic Channel 40 Components, Waste Relief 60, Basalt Digging 80. That is what the old EU prices were worth.
- The player picks one technology at a time (Claude). Without one the Studio uses nothing. Pausing, or picking another, keeps what was used so far (Claude).
- Several Studios work on the same technology, and together never use more than its price (Claude).
- Components become EU only in an Exploration Depot. Depots and claim prices stay as they were.
- The refund of 1,200 EU for High-flow Recycling in older saves stays, because it was bought with EU. What was bought in version 21 stays known.

### D55. Load and unload at any building

Marcin asked for it on 2026-12-31 and approved the plan. Points marked (Claude) are Claude's readings.

- **Load** takes one good from a Storage Yard, a Supply Depot, or what a Salvage Extractor, Basalt Extractor, Grinder or Recycler has made. It takes as much as fits into the robot. The click sets the goods aside like the price of a building (D45), so no other order, corridor or depot takes them, and goods set aside for a building cannot be loaded.
- **Unload** works at every building that takes the good: storage, a Grinder, a Research Studio, an Exploration Depot. What does not fit stays on the robot. An Exploration Depot turns all of it into EU at once, and still refuses a good that is blocked there.
- The robot carries only Scrap and Components for this. Waste and Water go through corridors.
- The switch "Allow Build Pickup" does not stop a load, because it is the player's own click. It is about goods for construction only.
- Queued jobs count for the room on the robot: what it will gather or load takes room, what it will unload makes some (Claude). If less fits in the end, the rest goes back to where it was (Claude).
- **Room for a job** still comes only from storage. The robot never puts goods into a machine or a depot by itself.
- **After a cancel** the robot brings back what it carried for that job, to storage in reach that has room. This is an unload order in the queue, so the player can cancel it to keep the goods, and any new order may use them first (Claude). Without room they stay on the robot. This changes D50.
- Refusals: "No claimed path", "The robot has no room for Scrap", "All Scrap here is set aside for orders", "No Scrap here", "Grinder has no Scrap to give", "It blocks Scrap. Allow it there first", "It takes nothing until it is moved". A load goes away with its building, and its goods go back to storage.

### D56. Concept art on the map

Marcin asked for this on 2026-12-31. It changes no game rule. Points marked (Claude) are Claude's readings.

- **The manifest** (`apps/web/src/art.ts`) names a picture for each building by tier and state, each shape of a channel by corridor tier, and each robot tier. What has no picture, or one that does not load, is drawn as a shape like before. Tiers of buildings, junctions and larger robots have places there, but do not exist in the game.
- **States**: working, throttled, no power, waste jammed and paused. Until a state has a picture of its own, the base is toned: grey and dark without power, a little green with full waste. "Paused" is any machine that stands still for another reason, such as missing input or a full output (Claude).
- **The first pictures brought their own hex**, vector ones do not. The sheets drew the machine on a hex with a flat top, and the map has the same hexes (D57).
- **Channels** run through the middles of the sides. One picture for each shape is enough: the map turns it in steps of 60 degrees and draws the direction and the status on it.
- **Motion**: the arm of the Extractor, the rollers of the Grinder, the glow of the Vent Clamp, and a light that steps along corridors where goods flow. It shows from zoom 1 on, only on the screen, and stops while the map moves or if the system asks for less motion. Only buildings that work move (Marcin, 2027-01-01): see the next point. Since D64 mites take the place of the light, except on corridors for Water.
- **What stands still** (Marcin, 2027-01-01): a building that is starved, backed up, jammed with waste, without power, packed or without work stops where it is. A base in balance always has buildings that wait a little for the next one, so one that still gets about half of its work done keeps moving, and parts move at the speed that the building works, at least a third (Claude). A shortage of power slows parts down and does not stop them (Claude). A source of power moves while any of its power is used.
- **Overview**: below zoom 0.7 buildings stay simple shapes (Claude).
- **Closest zoom**: the edge of a hex is 200 pixels long there, as Marcin asked on 2026-12-31. Pictures are 1024 pixels wide, enough for screens with double density. Names, numbers and badges stop growing at zoom 3, so that they do not cover the art (Claude).
- **States stay shared**: one picture for each building, with the same tints, badges and lenses over all of them. No state needs a picture of its own.
- **Vector art** (Marcin, 2026-12-31): all pictures become SVG for now, for exact geometry and tiles that link. The Vent Clamp and the Exploration Depot are Marcin's drawings. Claude drew everything else in their style, and Marcin reviewed it on 2026-12-31: a new Extractor (also used on Basalt Rock) and Grinder, an atom under a magnifying glass for the Research Studio, one container in the Storage Yard and three in the Supply Depot. Still drawn by code are the ground, water, vents, seams and marks of states. Buildings and tracks have no ground of their own, so that the machine can stand on any tile (Marcin). Rails end at the middle of the walls, only where a building has a way in or out. Import takes off the ground and the drawn arrows, fits the ways in and out to the sides of an unturned building, and puts moving parts in files of their own (Claude). An SVG is drawn once for each size and look and then kept, like any picture.
- **Scale** (Marcin, 2026-12-31): the hull of a building reaches 76% of the way to the walls of its hex instead of 59%, and Cargo Mites are a fifth smaller than at first. The belts of buildings kept their width and their ends, so they got shorter. Marcin's own drawings were enlarged, not redrawn. The numbers are Claude's. The robot kept its size. Names of buildings stand lower, on the wall of the hull (Claude).
- **The robot walks** (Marcin, 2026-12-31): one walk, always head first, and it turns on the spot where its way turns. It starts to walk once most of the turn is done, and catches up after it. Three legs push while the other three are lifted. All of this is only a picture: in the sim the robot is as fast as before, and the picture goes about a third of a second behind it. If the system asks for less motion, its legs stand still (Claude).
- **A source under its tap is not drawn**, because the picture of the tap shows it (Claude). A building without a recipe, such as a depot, never counts as paused (Claude).
- **Lenses** mute every picture alike, so that their colours and the badges stand out. Badges, numbers and names are always above the art. The robot is above buildings, because pictures fill their hex (Claude).

### D57. Hexes with a flat top

Marcin decided this on 2026-12-31, after the concept art. It replaces the hexes with a corner at the top and changes no game rule.

- The grid is the same, only drawn turned by 30 degrees. Hex coordinates, distances, sides and saves stay as they are.
- The six sides are now called South-east, North-east, North, North-west, South-west and South. A Grinder that nobody turned takes in from the north and gives to the south, like its picture.
- A flow rate between two buildings one above the other stands beside the arrow (Claude).

### D58. Heat vents and crystal seams (trial)

Marcin decided the direction on 2026-12-31: power comes from places on the map that the player scouts and taps, not from generators that can stand anywhere. Heat vents come early, crystal seams late. This is a trial to play and to tune. The points marked (open) are Claude's working assumptions, and Marcin has not decided them. All numbers and the points marked (Claude) are Claude's.

- **A source lies on one hex**, in the deposit layer, and a Thermal Rift on 3 or 4 (D69). It never runs dry (Claude). Only its own tap can stand there: a Vent Clamp on a vent, a Crystal Focus on a seam. A tap can stand nowhere else.
- **What a tap makes comes from its source**, not from the building: Thermal Rift 2.0 on each hex (the Fumarole until D69), Hot Seep 1.5, Warm Basalt Shelf 1.0, Crystal Seam 2.0 Power per second. The numbers are `makes` in `DEPOSITS`. A change counts at once, in running games too.
- **The Vent Clamp** costs 40 Scrap, which can be gathered by hand, and needs no Components and no discovery. It gives power to 2 hexes around it, like a pylon.
- **Power goes on by Power Pylons.** Channels carry goods, water and waste only (open).
- **A new game starts with no EU and no goods** (Marcin, D59). The trial first gave 300 EU for the claims up to the first vent.
- **The first finished tap discovers the Power Network**, which unlocks the Power Pylon (open). It stays known if the tap goes. This replaces the 5 claims.
- **Where sources lie** (`SOURCES` in `deposits.ts`): counted in hexes beyond the first land. A rift on it and another 2 beyond it (D69), 1 more vent at 3 to 5, and from 6 on one for every 110 hexes of land, each at least 4 hexes from the next. Seams have 3 hexes each: one with its middle at 5 to 6, and from 7 on one for every 200 hexes. The seed picks the places.
- **Vents hide in the fog**, except the first one (D59). **Seams glow through the fog** from the first minute, but the terrain under them stays hidden (open).
- **A Crystal Focus** needs the technology Crystal Harness (100 Components in the Studio). One stands on each hex of a seam (open). The bonus for a seam that is tapped as a whole, Resonance, is not built.
- Copying a block leaves taps out (Claude).
- **Old games end.** A save from before version 24 has no sources. It is refused with a reason, an auto-save is kept as a copy, and a new game starts. Marcin wants no migrations for now.

### D59. The first land holds the first vent

D69 made the first land larger and turned both Fumaroles into rifts. What is below is how it was before.
Marcin asked for this on 2026-12-31, after playing the trial of D58: the first land was too tight, and the first Fumarole lay outside it. Points marked (Claude) are Claude's readings.

- **The first land has 15 hexes** instead of 9. All of it can be built on, and at least 3 hexes are Scrap Fields. The first loop fits without a claim: Vent Clamp, two Extractors, Grinder, Storage Yard, Basic Waste Processor and Exploration Depot, with 8 hexes left for corridors.
- **A Fumarole lies on it**, one hex north of the robot, so that the robot does not cover it (Claude). It is the same place in every region. Everything on the first land is within 2 hexes of it, so one Vent Clamp reaches all of it without a pylon (Claude).
- **A second Fumarole lies just out of sight**, 3 hexes from the start and always with a dry way to it. It is the first thing to scout and claim. The first Fumarole alone runs a full loop at about half speed or a bit more, so the second one is wanted soon.
- **A new game starts with 0 EU** (Marcin). The first vent needs no claim any more, and the first depot earns what the way to the second one costs, 300 EU at most. The number is `START.eu` in `world.ts`.
- Marcin leaves the power numbers as they are for now, and tunes the balance after more playing.
- The places are `START.land` and `START.vent` in `world.ts`. Games that have begun keep their land, so this shows only in a new game.

### D60. One processor for several Grinders, and one side for each neighbour

Marcin asked for it on 2026-12-31: players should route several machines into fewer processors, not stack one beside each Grinder. Points marked (Claude) are Claude's readings, and the numbers are placeholders.

- **A Basic Waste Processor clears 1.5 Waste per second**, what 3 Grinders make, instead of 0.05. It holds 60 instead of 30, which is 40 seconds of 3 Grinders (Claude). Price and power stay.
- With 4 Grinders on it, each runs at about 89%, and the first jam comes after about 11 minutes. With 6 they run at about 62%, and it comes after 3 to 4 minutes.
- **Waste Relief doubles that**, instead of four times: 6 Grinders (Claude). The faster trickle stays.
- **It takes Waste on one side only** since D67 (before, on all six), so Junctions have to join the corridors. Its panel says how many Grinders it keeps up with, and how much comes in.
- With less Waste than it could clear, it counts as running, not as short of input, so the Blockers lens leaves it alone (Claude).
- Buildings side by side still join by themselves. Nothing forbids a processor beside each Grinder. It is only not worth its Power any more.
- **A side of a Grinder or Recycler serves one neighbour.** Before, a corridor that leaned on the side next to its own (D33) could end up on the same side as the corridor to another neighbour. Such an order is refused now, and a turn drops the newer of the two (D61). The refusal names the corridor that has the side. Goods and Waste to the same neighbour may share one. What older games have stays.
- Storage picks free sides first, so corridors share a side there only if none beside it is left (Claude).
- The times in D51 and D53 were measured before this and before D58. They have to be measured again.

### D61. Turning a building sorts out its corridors

Marcin asked for it on 2026-12-31. It replaces the refusal of D33 for turning only. Moving a building and forcing a side of storage are still refused (D48, D35). Points marked (Claude) are Claude's readings.

- **A turn is never refused because buildings side by side let go.** What still fits stays as it is, with its tier. What does not fit is dropped, also a link that is only ordered. Of two corridors that would share a side, the older one stays (Claude).
- **Then each neighbour without a corridor gets one if it fits**, by the rules for a new building (D36). So storage and Exploration Depots keep their limits, and an Extractor still gives to one building. A corridor that comes back is new and starts at the basic tier.
- **A pair that the player unlinked stays apart** until the player links it again (D41). The game remembers these pairs (`unlinked`, save version 25) (Claude).
- A line of pieces comes apart when the building at its end is turned away, once the player agrees to it (D62). The pieces stay where they are, and the line joins again when a side fits.
- **The turn shows first** (Claude): R or the button Rotate shows the building turned, with a sign at each wall (D62). The panel names them. R goes on, a click on the building does it, Esc or a click elsewhere leaves it. The tooltip says what the next turn would do.
- **Pictures turn with the building**, moving parts too, and so do shapes. The light and shadows of the picture turn along (Claude).
- Turned pictures are kept by file, size, rotation and tone, so moving the map only copies them.

### D62. Hulls without ports, and ports on the walls

Marcin's prompt of 2026-12-31, with two hulls and a sheet of ports. It goes further than D61. Points marked (Claude) are Claude's readings.

- **Fixed ports.** Unturned, a Salvage Extractor gives out at the bottom only (south). A Grinder takes in at the top and the two walls beside it, and gives out at the bottom and the two beside that. All six are there from the start, dim until a corridor uses them (Marcin, 2026-12-31). Research does not open ports. The Recycler, the Waste Processor and the Water Pump follow in D67.
- An Extractor is suggested with its way out toward a building that uses the goods, then toward storage, then toward free land (Claude).
- **R turns clockwise**, as in the prompt. In the code `facing` still counts the other way, like `DIRECTIONS`.
- **What a turn does shows at each wall:**
  - green: a link stays or joins
  - dashed and faded, with a cross: a link between buildings side by side detaches
  - a red wall with a warning sign: a laid corridor is in the way (Q2-B). A click is refused, and the panel offers "Disconnect and turn". The pieces stay, and join again when a side fits.
- **Layers.** The hull is turned and cached. Over it lies what a turn does at its walls, drawn and not part of any picture. The marks of states are on a layer above.
- **Collars** with chevrons marked every port until D66. Now a port is the rail that leads out of the building.
- **Gates that lit up for every transfer** were Marcin's rule until D66. What is left of it: a flow is 0 only if nothing at all moved, and the map writes `<0.1` for one too small to show. In the overview below zoom 0.7, a side in use is an arrow.
- **Marks of states** stand near the top of the middle and never cover a wall: a green check while it works, an orange triangle with the share of speed in a shortage, a blue bolt without power, an olive square with a W for a waste jam, two bars while it is packed. The sheet has the orange triangle for a jam, too, but a shortage and a jam must be told apart (D38), so the jam has its own (Claude). Missing input and full output keep `…` and `■`.
- A hull is painted again only when its key changes: the kind and the rotation.
- What lies on the walls of a building is drawn once for each combination of its six walls, and copied from then on.
- **A laid corridor takes the cargo that both ends handle** (Claude). If it was laid for a kind that its two buildings do not share, and they share just one other, it switches to that. So a corridor from a Grinder that was laid open, as Goods, carries Waste once a Waste Processor stands at its end. Where both kinds fit, as at a Supply Depot, it keeps what it was laid for.
- A building with a waste jam says whether nothing takes its waste away or its corridor is too slow, and names a corridor that is not finished.
- An older save turns each Grinder and Extractor so that its corridors keep their sides.

### D63. Junctions join and split corridors

Marcin, 2026-12-31: corridors that join and split are "a feature that will be enabled by a research". It answers TBD 1. Marcin did not name the research or the rule for splitting, so the points marked (Claude) are Claude's choices.

- The **Junction** takes one hex. Any of its six sides takes in or gives out, as the corridors on it ask, so one building joins or splits, up to 2 corridors since D67. Pieces keep one IN and one OUT (D42).
- It needs the **Logistic Channel** research, costs 2 Components and needs no power (Claude).
- **Even shares** (Claude): what comes in is split evenly over the corridors that lead on. What one cannot take goes to the others. Corridors that come in share an exit that is too small evenly, too. That is the rule of D6 for buildings.
- It has no speed of its own. The tiers of its corridors are the limit. It holds up to 20 of a good on its way, enough for three full Trunks.
- **One kind of cargo**: its first corridor decides between Solids, Water and Waste. A line laid for another kind takes that when it joins, if its building gives it. Else it is refused, with the reason (Claude).
- **It goes on a laid piece** and takes its place, and nothing else does (Q2-B). The corridor runs until the Junction stands, then goes to it and on from it. If a building stands right beside, the bays touch. A move onto a piece is still refused.
- An Extractor still gives to one corridor only (D37), and that one can split at a Junction.
- Storage keeps its reserve from an Exploration Depot behind a Junction, too.
- Beside storage or another Junction it joins nothing by itself, because goods could go either way.
- Waste in it has to leave before it can be removed (D14). Without a corridor out it fills up and holds back what comes in, and the panel says so.
- Saves do not change shape.

### D64. Cargo Mites on tracks

Marcin's prompt of 2026-12-31, with a sheet of tracks and a sheet of mites. It replaces the old guardrail 2, "no per-item moving sprites": goods on their way are drawn now, but still never simulated. Points marked (Claude) are Claude's readings.

- **A corridor turns by 60 degrees at most on one hex** (Marcin). A turn by 120 degrees takes two bends on two hexes. So a piece is straight, or bends to the left or right. Orders, "Shape", single pieces, copied blocks and dragging all follow it (`bendReason` in `lines.ts`). Where the mouse turns too sharply, the corridor cuts the corner by up to two hexes, and otherwise the tooltip says why it stops (Claude). Sharp bends in games that have begun go on working, drawn as a line without a track (Claude).
- **Mites are a picture and nothing else.** Goods arrive in the sim at once, as before (D7). A corridor notes in `moved` how much of each good it moved in the last tick, and the renderer makes mites of that (`mites.ts`). They are not saved, so a loaded game starts with empty tracks.
- **One mite sets out for each unit that was accepted**, with a picture of its good, once the whole unit has moved. It comes out of the hull of a building, walks along the middle of the belt, and goes in at the hull of the next one.
- **A mite for several units** (Claude): a full Haul (1.5 per second) has room for a mite for each unit. On a full Belt or Trunk the mites would step on each other, so each takes all that came together since the last one: about 2 to 3 units on a Belt and 5 to 6 on a Trunk.
- **Pace** (Claude): 1.85 seconds for each hex on a Haul, 1.7 on a Belt, 1.5 on a Trunk.
- **Drought**: no mite sets out, and those on the way walk on until the track is empty.
- **Jam**: if the far end takes nothing for a second, the last two mites wait at the dock and the others go in. If it still takes a little, mites keep coming, one for each unit.
- **Legs** go by the distance walked, so slow mites do not slide. A mite that waits stands on all legs. Three legs step while the other three push (Claude).
- **Zoom**: mites from zoom 1 on, dots in the colour of the good from 0.7, and only lines in the overview. Mites off the screen are not drawn, and none are if the system asks for less motion.
- **Tracks are the same belt that buildings have** (Marcin, 2026-12-31): dark and ribbed, equally wide, without sleepers, and one line across the walls of hexes. A short bit of belt closes the gap between buildings side by side (Claude). The ground shows beside it (D56). A small grey mark shows which way a belt runs. The line in the colour of the status is drawn only under a lens; close up, the number beside the belt keeps that colour (Claude). All tiers share one picture (Claude).
- **Water** has no carrier on the sheet, so its corridors have the belt with the line and the light on it. **Buildings side by side** have no track between them, so goods that pass between them are not shown (D66). Mites do not walk back empty (Claude).
- Saves have version 26, for `moved`. No other result of the sim changes.

### D65. Right click moves the robot

Marcin asked for it on 2026-12-31: a right click on a tile moves the robot there. Points marked (Claude) are Claude's readings.

- While something is placed, drawn or turned, a right click still leaves that. Panels close with Esc or their button (Claude).
- The walk goes before every other job. A robot that is only on its way turns around at once. Work that has begun is finished first, because it would start over (Claude).
- Nothing is lost: the job it was on comes right after the walk, and what it carries for it stays set aside on the robot (Claude). With nothing else to do, the robot stays where it was sent.
- It walks over claimed land and buildings, never over water or unclaimed land, as D39 says for all but exploring (Claude). Else the click is refused with the reason.
- A new right click takes the place of the last one. The walk is a job in the list, so it can be cancelled. It is free, and never part of a plan (Claude).
- Saves have version 27, for the new job. No other result of the sim changes.

### D66. Rails instead of icons on the gates

Marcin, 2026-12-31, after the first vector pictures: the icons that marked active and idle gates are not needed. It replaces the collars of D62. Points marked (Claude) are Claude's readings.

- **No icons on gates**, in use or not (Marcin). The rails and gates of the pictures show where goods go in and out.
- **Active gates do not light up** (Marcin, later the same day): the tint and the light broke the immersion, so both are gone, on all buildings and Junctions. It replaces the rule that every transfer moves the bays. How a building performs will show in an info window on a click, which is in the Parking Lot.
- **Buildings without a picture** get rails of the same kind, with a blue gate in and a brown one out, wherever they had a collar (Claude). A Junction gets rails of this kind too, one for each corridor, because its ways depend on what is joined to it (Claude).
- What a turn does still shows at each wall: green rails, a dashed box with a cross, a red wall. A side that the player forced keeps its bar, and in the overview a used side stays an arrow (Claude).

### D67. Fewer ports, small Junctions, and no Basalt Extractor

Marcin asked for it on 2026-12-31. Points marked (Claude) are Claude's readings.

- **A Junction joins 2 corridors into 1, or splits 1 into 2**, and never both. A further corridor is refused, and the refusal says what the Junction does already. Orders that are not done yet count. Two in a row join three. Larger ones may come later. The number is `relay.branches` in `structures.ts`.
- **One research for joining and splitting**: the Logistic Channel, as in D63. Plain corridors and mites need none (Claude).
- **A Basic Waste Processor takes in on one side** (north, unturned). It still clears what 3 Grinders make, and a plain Haul carries just that much. So until Junctions are known, a processor serves one Grinder. A further Grinder can have a processor of its own, or give its Waste to a Supply Depot that a processor empties.
- **A Water Pump gives out on one side** (south), to one building. A Junction shares its water.
- **A Recycler takes in on two sides across from each other** (north and south). Either takes Waste or water. It gives out on one side, south-east (Claude).
- **All three turn** like an Extractor. A building with a single port is suggested with it toward free land if nothing beside it fits (Claude).
- **The Basalt Extractor is gone.** The Salvage Extractor stands on Basalt Rock too, once Basalt Digging is researched (80 Components, as before). It costs and uses there what it does on a Scrap Field: 20 Scrap and 1 Power per second, where the old building took 15 Components and 1.5 (Claude).
- **Research always ends**: a Studio in a power shortage used to stop just before the end, because the last bit of work was rounded down to nothing. With one vent that stopped the first research, and with it Junctions.
- A scripted new game with one vent, one Extractor and one Grinder knows Junctions after about 4 minutes.
- **Games from before end** (save version 28), because their corridors end at walls that have no port now. An auto-save is kept as a copy, as in D58. Marcin wants no migrations for now.

### D68. A large hexagonal region

Marcin asked for it on 2027-01-01, and ultimately wants a much larger map in the real game. Points marked (Claude) are Claude's readings.

- **A region is a hexagon with 60 hexes along each side**, 10,621 in all, where it was a rhombus of 24 by 24. The start lies in the middle. The size is `DEFAULT_MAP.side` in `world.ts`, and everything else follows from it.
- Chunks stay parallelograms. Where the edge cuts through one, the places beyond it hold `VOID` instead of a terrain.
- **Sources keep their density**, so a larger region has more of them. Close to the start the amounts stay fixed (Claude).
- **You can zoom out until the whole region shows**, and further out than that is never possible (Claude).
- **Work per tick and per frame follows from the base and the screen, not from the region.** Ecology works only on chunks that something disturbed, and those around them. Land is drawn and compared chunk by chunk. Claims look only at land beside what is claimed.
- A region with 180 hexes a side, 96,661 in all, was measured too. A tick takes as long as in the normal one. Making it takes most of a second, and a save is 1.1 MB instead of 0.14 MB. So before the region grows that much, saves should leave out what follows from the seed (Parking Lot).
- **Games from before end** (save version 29). An auto-save is kept as a copy, as in D58.

### D69. A larger first land, and thermal rifts

Marcin asked for it on 2027-01-01. Points marked (Claude) are Claude's readings, and the numbers are placeholders.

- **The first land is a hexagon with 6 hexes along each side**, 91 in all instead of 15. The number is `START.side` in `world.ts`.
- **A thermal rift is a crack with glowing lava**, 3 or 4 hexes in a row that bend by 60 degrees at most. A Vent Clamp fits on each of them. It takes the place of the Fumarole everywhere, and each clamp still gives 2.0 Power. Hot Seeps and Warm Basalt Shelves stay as small vents on one hex (Claude).
- **One always lies on the first land.** It begins beside the robot and heads north or north-east, so nothing covers it (Claude).
- **A second one begins 2 hexes beyond the first land**, just out of sight, with a dry way to it.
- There are half as many vents per area as before, because a rift gives up to four times as much. So the power per area stays about the same (Claude).
- **The price of land counts from the edge of the first land.** The first ring costs 50 EU, as before. Otherwise the cheapest claim would have cost 1,426 EU (Claude).
- A rift shows only where the player has explored. Its lava is painted with the land, so it costs nothing per frame.
- The first rift gives 6.0 to 8.0 Power. A full first loop with two Extractors, a Grinder and a Waste Processor uses 4.0, so Power is short only once a second loop stands. Before, one Fumarole gave 2.0, and the first loop was short at once.

### D70. Water lies in lakes

Marcin asked for it on 2027-01-01. Points marked (Claude) are Claude's readings, and the numbers are `LAKES` in `lakes.ts`.

- **All water lies in lakes of 20 to 80 hexes.** There are no small ponds any more. The share of water in a region stays 8%.
- **One lake always touches the first land**, with 24 hexes or more, at least 3 of them along its edge. No other lies within 6 hexes of it.
- Lakes have no islands, keep 2 hexes apart and never reach the edge of the region, and no gated deposit lies on a shore. So no water cuts land off (Claude).
- **From its shore the whole lake shows** (Claude). Until then only the water next to explored land did (D34), so a lake would have been a blue ring around a dark hole. Claims stay limited to the shoreline.

### D71. Real mites (first test)

Marcin decided on 2027-01-01 to replace the whole economy with that of a wasteland: finds such as basalt, quartz and peat, no money, no electric power in the first hour, and mites that are bred, harnessed and put to work. The design is in the document [Wasteland: the first hour](https://claude.ai/artifact/PzLf4H8LzA9MMrzXjQFdVH). This first step proves the mites alone. It changes neither the game nor its saves: `mites.ts` in `packages/sim` is used only by a test page, `mites.html`. Points marked (Claude) are Claude's readings.

- **A mite is a real unit on one track.** It has a place and a load. A track is a fixed route of tiles between two hoppers, and no mite ever looks for a way.
- **A hopper serves one mite per second.** Mites pass each other freely, so this is the limit of a track: 120 items a minute with a Fiber Saddlebag (2), 300 with a Ceramic Pannier (5). On 6 tiles one mite brings 10 a minute and five bring 50.
- **Food sets the pace**: paste 100%, raw peat 50% (Claude), nothing 25%. Mites never die. The test page switches food by hand; nothing is eaten yet.
- A mite takes what the hopper has, even if it could carry more, and waits at an empty one. It unloads only if there is room for all it carries (Claude).
- Those that wait are drawn in a queue along the track. In the sim they all stand at the hopper. Each way keeps to its right (Claude).
- All mites of a track walk equally fast, so the two lists `out` and `back` stay in order and only the first of each can be served. Breeds with other speeds will need more than that.
- Places are whole millionths of a tile, so a save goes on exactly as it was.
- **Mites are drawn with WebGL** (Claude), on a canvas of their own, and the rest stays Canvas 2D. Drawing 5,000 one by one took 12 to 20 ms of script in every frame, and now takes about 1.6 ms. Without WebGL they are drawn one by one.

### D72. The wasteland, first step: by hand to the first kiln

The start of the new game, on a page of its own, `wasteland.html`, beside the old game until it can replace it (Claude). It goes from empty hands to the first bricks. Marcin locked the order of discoveries, their prices and the build times. Points marked (Claude) are Claude's readings, and so are all recipes and building costs, which are drafts.

- **The first land has 91 tiles** and always holds basalt, quartz, a grove, a burrow, a rift and the shore of a brine pool, each in a direction of its own. It follows from the seed alone. Burrow and rift can be seen but not used yet. The Spire stands outside at `{q: 8, r: -4}`.
- **Gathering** takes 25 seconds for 20, on the find itself, and never runs out. Clay comes from bare ground beside brine.
- **Rocky carries 6 slots of 20** (Claude). What is in the way can be thrown away, because finds never run out (Claude).
- **By hand** Rocky makes Basalt Blocks, Fiber Cord and Quartz Grit, anywhere, from what is in the pack or in Stockpiles.
- **Orders can be planned ahead** (Claude): a new order may count on what earlier ones bring (`forecast`). It is refused if that is not enough. If a good is missing in the end, Rocky leaves the order out and says so. Nothing is paid when it is ordered; a job uses its goods when its work is done.
- Rocky fetches what an order lacks from Stockpiles and from finished goods in machines, and puts something away first if the pack is full.
- **The Kiln** makes 2 Ceramic Bricks from 2 Clay and 1 Peat in 6 seconds, or 1 Resin Sealant from 2 Resin in 4. Sealant needs fuel too, but much less than bricks (Marcin): 1 Peat lasts for 10, as in a Rig (Claude). Rocky fills it by hand, 10 rounds at most, and it stops at 40 finished things (Claude). The Grinder needs no fuel (Claude).
- **Research** takes 1 minute after Rocky brought the price to the Lab (Claude).
- Rifts and brine cannot be walked on. Buildings can (Claude: as before). Taking one down gives all goods back (Claude).
- Mite Husbandry & Extraction shows as the next goal, with its price. It cannot be researched yet.

### D73. The wasteland, second step: machines, tracks and working mites

Discovery 2 of the locked table: 15 Ceramic Bricks and 10 Fiber Cord unlock the Rig, the Harvester, the Loom and track. Marcin confirmed the readings of D72 after playing it. Points marked (Claude) are Claude's readings, and recipes and costs are still drafts.

- **The Thumper-Chisel Rig** stands on basalt, quartz, a grove or the clay shore and digs 20 a minute. One Peat lasts for 10 (Claude). On a grove it digs Peat and feeds itself. Rocky can no longer gather on the tile of a Rig.
- **The Bio-Harvester** stands beside a burrow, for 4 wild mites or 20 Mite Silk a minute, or beside a grove, for 20 Resin or Peat (the last two rates are Claude's). The player picks one at a time (Claude). It needs no fuel (Claude).
- **The Harness Loom** sews a Fiber Saddlebag from 3 Fiber Cord, and makes a Worker Mite from a saddlebag and a wild mite, one or the other. It also makes Fiber Cord (Marcin, 22:24): 2 Mite Silk or 2 Peat give 2 in 4 seconds, twice the yield by hand and as much as one sewing Loom uses (Claude). Both recipes by hand stay, because the first Loom costs cord.
- **The Grinder also makes Basalt Blocks** (Marcin, 23:22): 2 from 1 Basalt in 3 seconds, like its grit (Claude). So a new one waits for a recipe (D79), and those in saved games keep their grit. Making blocks by hand stays, because the Lab and the Grinder cost blocks.
- **Hoppers are in the walls** (D74), not on tiles of their own.
- **Stone Track** costs 1 Basalt Block and 2 seconds for each tile. It turns by 60 degrees at most, needs bare ground, and finds its own way between two buildings. The player can add points that it has to pass.
- **Mites** carry 2, and walk and queue as in D71. A mite takes only what the far end has room for, with all that is on its way there. Of several goods it takes the one that the far end needs for the most rounds, so one track can bring a Kiln both Clay and Peat (Claude).
- **Food**: a track has a larder of 20 Peat. One Peat feeds one mite for 2 minutes (Claude). Mites take it from what lies ready at either end when the larder is empty, or Rocky brings it. Fed with Peat they walk at 50%, and hungry at 25%.
- **Three badges** block nothing: the first Clay that mites bring to a Kiln, 4 mites on tracks, and 50 bricks in Stockpiles.
- A game from D72 goes on.

### D74. Tracks end at the walls of buildings, and have a direction

Marcin, after seeing the hoppers of D73: a hopper takes a whole tile, which is too much, and loading should happen at the wall. Then, on both ends wanting to load: a track should be explicitly directional. Points marked (Claude) are Claude's readings.

- **A track goes from the wall of one building to the wall of another.** Each has a hopper in the wall where a track ends, and every track has its own. So a building can have as many tracks as it has free walls, and each of them serves one mite per second.
- **Price**: 1 Basalt Block for each tile, and 4 Ceramic Bricks for the two hoppers, which is what two Track Hoppers cost before (Claude). All of it is lost when the track is taken up (D94).
- **Direction**: mites load at the building that was clicked first, and unload at the one clicked last. Arrows on the track show it.
- **It turns by itself** if goods can only go the other way, for example from a Kiln to a clay Rig. A pair between which nothing could ever be carried is refused. What counts is all that a machine could make or use on its tile, not what it is set to just now.
- **Reverse** turns a track at once where both ways carry something. Mites turn on the spot, and what they carried goes back to where it came from (Claude).
- **Which goods**: of all that the first building has ready and the last has room for, a mite takes what is there for the fewest rounds (Claude).
- **Peat** to eat comes from what lies ready at either end, such as a Stockpile of Peat, or Rocky brings it. Mites never take what a machine needs to go on, and eat nothing while they wait (Claude, after Marcin's mites had stopped without a reason in sight). The Peat for a Kiln comes on a second track or by hand.
- **What waits says why** (Claude): a stopped machine shows the good that it needs, with a red ring, or that it is full of, with an orange one. The panel of a track says what its mites wait for.
- Games saved with hoppers go on: where a hopper stood is track now, up to a building beside it. A track without one goes back into the pack.

### D75. The wasteland, third step: brine, paste and breeding

Discovery 3 of the locked table: 20 Ceramic Bricks and 10 Resin Sealant unlock the Brine Scoop-Wheel, the Brine Aqueduct, the Fungal Vat, the Mite Nursery and Nutrient Paste. Points marked (Claude) are Claude's readings, and recipes and costs are still drafts. Each building takes 25 seconds.

- **The Brine Scoop-Wheel** stands on the shore and lifts 1 Brine in 3 seconds, which is enough for two Vats. It needs no fuel (Claude).
- **Brine only flows.** Neither Rocky nor mites can carry it, until there are Glass Ampoules. It is lost when a building that holds it is taken down (Claude).
- **A Brine Aqueduct** goes from a Scoop-Wheel to a Fungal Vat, for 1 Ceramic Brick and 2 seconds a tile. It is laid like a track: 60 degrees at most, bare ground, and it turns round by itself if it was drawn from the Vat. Brine arrives at once, and of several Vats the one with the least gets it first. Side by side, the two need no aqueduct. Tracks and aqueducts cross only underground (D77).
- **The Fungal Vat** makes 2 Nutrient Paste from 1 Peat and 1 Brine in 6 seconds.
- **The Mite Nursery** makes 3 Tamed Mites from 1 Wild Mite and 3 Nutrient Paste in 15 seconds. The Loom has a recipe of its own for tamed ones (Claude).
- **Paste feeds mites** at full speed, Peat at half. One paste feeds one mite for 4 minutes, twice as long as Peat (Claude). A track holds 20 of each. Paste comes first, and mites switch to it at once. They take it from a Vat or a Stockpile at either end, or Rocky brings it.
- **Discoveries come in order** (Claude). Before, the third could be made without the second.
- **Three more badges** (Claude): feed a track with paste, breed tamed mites, put 12 mites to work on tracks or in crews, which count together. Goals that count show how far they are.
- A scripted run on 20 seeds takes about 10.6 minutes from the first track to paste and the first tamed mites, without pauses. The plan said 10.8 for this step.

### D76. The wasteland: machines that need a worker

A trial that Marcin asked for on 2027-01-01 (21:13 to 21:25): mites do not only carry, they also work in machines. It covers the Kiln and the Harness Loom, and since 23:30 the Rig and the Bio-Harvester. All others work as before until Marcin has played it; later, every machine can have a crew.

- **Two tiles, in at one end and out at the other** (Marcin). Tracks unload at the first and load at the last, on any free wall of that tile. R turns such a building while it is placed, and Swap ends turns it later, as long as no track ends at it.
- **Nobody there, nothing happens** (Marcin). Both have 2 places for Worker Mites (`places`). One mite gives half speed, two give all of it.
- **Rocky can work either of them** (Marcin), for 1, 5 or 10 rounds at full speed, and stays until the batch is done. Rocky first brings what is missing. This needs no mites, because the Loom makes the first ones. A walk in between only interrupts the work.
- **A crew eats like carriers** (Marcin): Peat leaves half the speed, hunger a quarter, paste all of it. So two mites on Peat make a Kiln half as fast as Rocky does (Claude). Its larder holds 20 of each. Rocky fills it, or a track does, after the machine has all the Peat that it burns itself (Claude).
- **Turning what stands** (Marcin, 21:53): R over it, the menu of a right click, or its panel. It turns round the end where goods go in, to the next free direction, at once and for free. Tracks that unload at it stay; one that begins at it has to be taken up first. Buildings of one tile have no direction, because tracks can use any wall (Claude).
- **The Rig and the Bio-Harvester have one place** (Marcin, 23:29 and 23:30) and stay on one tile. One mite gives full speed, half on Peat. Rocky works them for a batch too, which is how the first wild mites are caught. A crew whose machine gives Peat eats from that. In saved games those that stand already get a mite (Claude).
- **A Stockpile beside one of them** trades with it on any wall, because a machine of one tile has no ends (D79). One with Peat brings fuel and food (Claude).
- **The start has 7 tiles a side**, 127 in all. That is the most that fits: the Spire stands right outside.
- **Seen on the map**: the crew walks round inside, empty places are dashed rings, and a machine that has goods but no worker shows a mark (Claude).
- **Saved games** of the wasteland start over, because the land and the machines changed (Claude).
- A scripted run on 20 seeds takes about 10.4 minutes for the second step and 11.2 for the third (9 and 10.8 before Rigs and Harvesters needed a worker), without pauses, with Rocky firing all bricks.

### D77. The wasteland: underpasses

Marcin asked for a way over or under tracks on 2027-01-01 (21:32): straight only, of limited length and on one level. Marcin accepted the rest as a start to tune later (21:34). The numbers are `TUNNEL_TILES`, `TUNNEL_COST` and `TUNNEL_DETOUR` in `waste-data.ts`.

- **Straight**: an entrance tile, 1 to 3 tiles underground, and an exit tile. The track may still bend by 60 degrees on the entrance or the exit, before it goes down or after it came up (Claude).
- **Under what**: tracks, aqueducts, buildings and finds, but not brine or a rift (Claude).
- **One level**: a tile holds one thing above the ground and one tunnel below, whichever line that belongs to. Something can be built on a tunnel later.
- **Several on one line**, as long as a tile is not the exit of one and the entrance of the next (Claude).
- **Price**: 6 Ceramic Bricks for each, and nothing for the tiles underground (Claude). It comes with the Stone Track, and with the Brine Aqueduct in discovery 3.
- **Laid by itself** (Claude): a line goes underground where something is in its way and the way around would be more than 4 tiles longer. A click on something in the way takes the line under it.
- **Mites keep their speed** and are out of sight. A dashed line joins the two mouths, and the one where they went in shows how many of them stand in a queue below.

### D78. The wasteland: left click moves, right click opens a menu

Marcin asked for it on 2027-01-01 (21:48), in short words. It is for the wasteland only; the old game keeps D65.

- **A left click on open ground** sends Rocky there. On a building, a track, a resource or the shore it opens the panel, as before (Claude).
- **A right click** opens a menu with what Rocky can do there: gather, work every recipe of a Kiln or a Loom, research, fill, take, store, add and feed mites, and Walk here. What is refused is dimmed and says why. Removing things stays in the panel (Claude).
- **Work for any recipe can be ordered ahead.** The machine changes to it when Rocky begins, and keeps it (Claude).
- A press elsewhere, Esc or the wheel closes the menu and does nothing else on the map. A right click still leaves what is being placed (Claude).

### D79. The wasteland: Stockpiles beside machines, recipes and copied settings

Marcin decided it on 2027-01-01 (22:31 to 22:35). It is for every machine with places for a crew: the Kiln, the Harness Loom, the Rig and the Bio-Harvester (D76).

- **A Stockpile that touches an end of the machine trades with it without a track.** One at the entry supplies it, one at the exit takes what it makes. Several can supply one machine, each with its own good.
- **The worker hands the goods over**, a crew or Rocky, at once. Without a worker nothing moves. Machines never pass goods to each other like this, so tracks keep their purpose.
- **Where goods go**: first to a Stockpile that holds the good, then to an empty one at the exit alone, and last to an empty one that touches both ends. An empty one that a track fills waits for its track (Claude).
- Food at the entry fills the larder of the crew, after what the machine itself burns. Rocky brings only what the Stockpiles at the entry lack. What a later order of Rocky needs stays in the machine (Claude).
- Stockpiles at the exit come before tracks that begin there, which load what does not fit (Claude).
- A chute in the shared wall shows that the two are joined. Its arrow shows the way, and without one they have nothing for each other now (Claude).
- **A new machine waits for a recipe** if it has a choice, and sets itself if not. An order to Rocky to work a recipe sets it too (Claude). Machines in running games keep theirs.
- **When the recipe changes**, what is left goes back to a Stockpile at the entry that holds that good. Otherwise it lies ready (Claude).
- **Settings can be copied** to machines of the same kind, from the menu or with Ctrl+C and Ctrl+V. Today that is the recipe alone; goods, mites and direction are no settings (Claude).

### D80. The wasteland: prices and routes of lines

Marcin asked on 2027-01-01 (22:58) that each segment of a track has its own cost, and for a way to change the route by hand. It covers tracks and aqueducts.

- **The prices stay** (Claude): a tile of track takes 1 Basalt Block, both ends together 4 bricks, an underpass 6, and a tile of aqueduct 1 brick. The build bar now names each part, and the running total stands at the mouse, with what is missing in red.
- **Drawing by hand**: a click on open ground pins the route there. Holding the button and dragging lays it tile by tile, without looking for a way: going back takes tiles away, a sharp corner is cut, and what is in the way is passed underground. Backspace takes back the last point (Claude).
- **Change route** (Claude), in the panel and the menu of a finished line: drag any tile elsewhere, as often as needed, and agree with Enter. The rest of the line stays where that makes sense.
- Only new tiles are paid, and the price of tiles that are given up is lost (D94). Rocky lays the new tiles, and the line runs on its old way until all of them are there. Mites, food and direction stay, and mites keep their share of the way (Claude).

### D81. The wasteland, fourth step: the second Rocky

Discovery 4 of the locked table, Carapace Revival, costs 25 Ceramic Bricks, 15 Quartz Grit and 10 Nutrient Paste. Points marked (Claude) are readings, open to change.

- **Revival Solvent** is made once, in a Fungal Vat: 5 Nutrient Paste and 4 Resin Sealant in 10 seconds. The Vat takes goods for one round only, and goes back to paste when the second Rocky is free. Then it is no choice any more (Claude).
- **The second Rocky lies in its shell** from the start, on bare ground near the edge, away from finds. Nothing can be built there. Rocky pours the solvent over it in 5 seconds (Claude). Saved games get a shell where nothing stands.
- **Each Rocky has its own pack and its own orders** (Claude). Q, a click on the other one, or the two buttons above the orders choose which one takes orders. They share goods through Stockpiles and machines. Goods that one has been promised from a building are not promised to the other.
- **Two build twice as fast** (locked): a Rocky without orders, within 2 tiles of where the other one builds, helps by itself. That goes for building, taking down, and laying or taking up lines, not for gathering or making things (Claude).
- They can work two machines at once, but never one together (Claude).
- Two small goals: free the second Rocky, and build something with both (Claude).

### D82. The wasteland: where the panels are

Marcin asked for it on 2027-01-01 (23:45). Only places and grouping change, no rules and no steps. Points marked (Claude) are readings.

- **Rocky at the bottom**: the pack on the left, Make by hand in the middle, orders on the right (Claude).
- **The build menu on the left**, as a list with prices and keys. New game stands in the corner below it (Claude).
- **The panel of a machine** has two visible parts. Crew holds the mites, what they eat, and Rocky. Production holds materials, recipes and output, in this order. Name and state stand above both, and no part goes away when it is empty (Claude).
- A Stockpile beside the machine is named at the good that it brings or takes (Claude).

### D83. The wasteland: the panel of the chosen tile is a popup

Marcin, 2027-01-01 (23:52), after D82: the panel has to leave the corner, into Rocky's bar or into a popup where the click was. It is a popup (Claude picked it of the two).

- It opens beside the tile, on the side with more room, and never covers that tile while the screen has room elsewhere. It keeps clear of the build menu and Rocky's bar, and passes below the goal if it fits there (Claude).
- It stays with its tile while the map moves or zooms. When the tile leaves the screen it waits at the edge (Claude).
- Esc, its × and a click on open ground close it. It is closed while the menu of a right click is open, and hidden while something is placed or drawn (Claude).
- It closes once an order is given there (Marcin, 2027-01-02, 14:31): gather, pick up, free the second Rocky, take down and take up. A refused order leaves it open. All other orders to buildings leave it open too, because several often follow each other (Claude).
- A machine with a crew shows Crew and Production side by side where there is room, and one above the other where there is not (Claude).

### D84. The wasteland: production starts by itself

Marcin, 2027-01-02 (00:10): as soon as the recipe is chosen and the materials are there, production starts. A machine still needs a worker (D76), so points marked (Claude) say who that is.

- With a crew it starts at once, as before. In a half-filled crew the mites do it too.
- **Without a crew, Rocky stays after filling a machine and works it**, without another order (Claude): whole rounds of what is in it, as many as there is room for, and 10 at most, like a batch that is ordered. Then the next order goes on.
- It shows in Orders and can be cancelled, and walking away interrupts it. If a work order for that machine waits already, only that one counts (Claude).
- The button says Fill and work where that happens (Claude).

### D85. The wasteland: one research for the whole base

Marcin, 2027-01-02 (00:14 and 00:16), asked for a view of the research without choosing the Lab, and took the first of two proposals: one discovery is chosen for the whole base, not one for each Lab.

- The view opens with T or its button, also without a Lab. Each discovery shows its price, what it unlocks and what it needs first.
- Once the goods of the chosen discovery are in, it starts by itself. Its time is counted from then on.
- Goods count as they arrive, in one total for all Labs. They come with Rocky, over tracks and out of Stockpiles that touch a Lab. Who changes to another discovery loses nothing.
- Several can be lined up, also those that need an earlier one of the line. Taking one out takes out what needs it (Claude).
- Every Lab adds its time, so two take half as long. Without a Lab it stands still.
- **Rocky brings what there is**, also if it is not all of the price (Claude). What is no longer needed when it arrives stays in the pack.
- A mite unloads all of its load at a Lab that needs some of it, or it would wait for ever. The rest lies ready there, for the next discovery or to be taken (Claude).
- Labs have no crew. That is not decided.

### D86. The wasteland: two branches in the first hour

Marcin, 2027-01-02 (00:18), agreed to branches instead of a straight line. After Mite Husbandry the player chooses:

| Discovery | Needs |
|---|---|
| 1 Kiln Firing | nothing |
| 2 Mite Husbandry & Extraction | 1 |
| Life: 3 Fluid Trenching & Breeding, 4 Carapace Revival | 2, then 3 |
| Heat: 5 Rift Capping, 6 Crude Glassblowing | 2, then 5 |
| 7 Acoustic Routing | 4 and 6 |
| Optional: Deep Stockpile | 1 |
| Optional: Ceramic Pannier | 2 |

- Neither branch may need the other one. A test checks that for every price with today's recipes.
- Nothing ever needs an optional discovery.
- The goal follows the chosen discovery. With none chosen after 2 it asks the player to choose, with one line on what each branch gives.
- Small goals belong to their discovery. What to try next of it stands at the side, under the research (Claude).
- 7 shows in the tree, but cannot be researched yet.

### D87. The wasteland: steam and glass

Discoveries 5 and 6, the Heat branch of D86. What they are is in the locked plan for the first hour; all numbers and the points marked (Claude) are Claude's.

| Building | Price | Time | Does |
|---|---|---|---|
| Geo-Rift Cap | 12 bricks, 6 sealant | 60 s | 1 Steam in 1.5 s, without fuel or crew |
| Steam Conduit | 1 brick a tile | 2 s a tile | brings steam to machines |
| Glass Furnace | 15 bricks, 5 sealant | 40 s | 2 Quartz Grit give 1 Glass Ampoule in 6 s, one place |
| Fluid Cistern | 8 bricks, 4 sealant | 20 s | 1 ampoule and 4 Brine give 1 Brine Ampoule in 2 s, or the other way round, without crew |

- **The cap stands on the rift**, one of its tiles. Nobody can walk there, so Rocky builds it from beside.
- **Steam takes the place of Peat as heat** in the Kiln, Rig, Bio-Harvester and Furnace, one for each round, so a cap is enough for four Kilns. Peat that mites eat or that a recipe is made of stays needed.
- A machine joined to a cap burns no Peat and waits for steam instead (Claude). Peat that is in it stays there.
- Steam only flows, like brine: through a conduit or side by side with the cap. Conduits follow the rules of aqueducts, underpasses and new routes too (D75, D77, D80).
- **Ampoules let mites carry brine**: a Cistern at the pool fills them, one at the Vat empties them, and the empty ones can go back on a track of their own.
- The branch needs nothing of the Life branch. Only filling ampoules does, because brine comes with discovery 3.

### D88. The wasteland: the two optional discoveries

- **Deep Stockpile** (15 bricks): Rocky makes a finished Stockpile deeper for 5 bricks in 10 s, and it holds 400 instead of 200. Its goods stay in it, and the bricks are lost with it when it is taken down (D94).
- **Ceramic Pannier** (25 bricks, 10 cord): the Loom sews one from 2 bricks and 2 cord in 6 s. Rocky brings them to a track, one for each mite, and such a mite carries 5 instead of 2. Mites without one go on as before, on the same track.
- Panniers come back with mites that are called back, and lie on the ground with the mites when the track is taken up (D94). They do nothing for a crew (Claude).

### D89. The wasteland: more space at the start

Marcin, 2027-01-02 (08:54): the finds lie so close together that there is hardly room for tracks. Replaces the size in D76.

- **The first land has 10 tiles a side**, 271 in all.
- **At least 4 bare tiles lie between two groups of finds**, so two or three tracks fit side by side. Three tiles around the start stay bare.
- Basalt, the grove and quartz begin about 4 tiles from the start, as they are needed first. The rift begins at 5, the burrow at 7 and the pool at 8 (Claude). Near and far ones take turns around the start, which keeps them apart.
- The Spire moves out with the border and still stands right outside.
- Games from before end, because nothing in them would stand where it was. The page keeps a copy of the last one (Claude).

### D90. The wasteland: the base is the signal, and the land has no edge

Marcin, 2027-01-02 (08:46 to 08:59), wants to expand freely, without beacons in the way, and agreed to try these rules. They replace the border of the first land, the Survey Cairn and the larger map of discovery 7. The numbers are in `SIGNAL` and `FURTHER`.

- **The signal reaches 10 tiles** from where Rocky woke, from every finished building and from every tile of a track, aqueduct or conduit.
- **It has to link back to the start.** A source counts only within range of another one that is joined, so nobody walks off for ever by taking the last Stockpile along.
- **Rocky can go 5 tiles beyond**, and no further. The first step there takes 40% longer, the fifth three times as long. Rocky picks the quickest way, not the shortest.
- Building and laying lines needs signal on every tile. Gathering works wherever Rocky can go.
- **A part that is cut off goes on**: its machines and mites need no signal. Rocky cannot be sent there. One that is there already can always walk back, at the slowest pace. Goods there do not count for orders (Claude).
- **Soft fog**: land with signal is clear. Another 10 tiles show dimly with their finds, and darker with each tile. The rest is dark (Claude: 10, so that one sees further than Rocky can go).
- **The land goes on without an edge** and is the same for the same seed. Further out lie the same kinds of finds, in groups with at least 4 bare tiles between them, larger but rarer with distance. The first ones begin 19 tiles from the start (Claude).
- Discovery 7, now Acoustic Routing, keeps the Chime Splitter and the first stage of the Spire.
- Games from D89 on go on.
- Deep Stockpile, planned: 15 Ceramic Bricks. Rocky deepens a Stockpile for 5 bricks, and it holds 400. Ceramic Pannier, planned: 25 Ceramic Bricks and 10 Fiber Cord. The Loom makes one from 2 of each in 6 seconds, and a mite with it carries 5 (Claude).

### D91. The wasteland: making by hand, by the recipe

Marcin, 2027-01-02 (12:11 and 12:13). It replaces the buttons for 1, 5 and 10.

- The player gathers first, then clicks a recipe. Rocky makes as many as the goods in the pack are enough for, and the recipe is let go by itself when they are used up or the pack is full.
- It is one ordinary order. What there is to work with counts when Rocky begins with it, so gathering can be ordered before it. A second click on the recipe, or the × of the order, ends it. What was made stays.
- A walk that the player orders ends it too, and the recipe is let go (Marcin, 14:07). Recipes that wait in the line of that Rocky go with it, other orders stay, and the piece that was not finished costs nothing (Claude).
- Making by hand is 20% faster than before (Marcin, 14:13): 1.6 seconds for a Basalt Block or a Fiber Cord, 2.4 for Quartz Grit. The bar fills anew for every piece. The scripted times in D75 and D76 are from before.
- Without goods in the pack, and none on the way, the recipe is grey and says why. Rocky never takes goods out of buildings for it (Claude).

### D92. The wasteland: tracks that fork

Marcin, 2027-01-02 (12:11): one extractor should supply several places. From discovery 2 on.

- **A track can begin at a tile of another track.** One fork lies on a tile, and a branch can fork again. It costs a Basalt Block for each tile and 2 bricks for the hopper at its end (Claude).
- All mites live on the track where the branches begin and share their food. They take goods in turns to the ends that have room, and none waits for an end that is full while another one takes something (Claude).
- Taking up one branch leaves the others running. A track with branches cannot be turned round, and tracks do not join into one yet (Claude). Choosing by hand which goods go which way comes with the Chime Splitter of discovery 7.

### D93. The wasteland: open-ended lines

Marcin, 2027-01-02 (12:19 to 12:21): no button to move a building, but lines that can be left open and continued, for planning layouts on a large scale.

- **A track, an aqueduct or a conduit can begin and end on open ground.** While it is drawn, a double click or Enter ends it there. It is the normal state of something planned, so there is only a small ring at the end and a quiet line in the panel.
- **A loose end goes on** when it is dragged, clicked with the same tool, or by Continue in the panel. Only new tiles are paid. Dragging back makes the line shorter.
- **A building beside a loose end is joined to it**, and the ghost shows that before the click. The line takes the direction in which goods can go.
- **A building can be taken down, turned or swapped while lines end at it.** Those keep their tiles, mites and food and get a loose end. Mites wait there. What they carry that the new building does not take goes back to where they load.

### D94. The wasteland: nothing comes back

Marcin, 2027-01-02 (12:27): no refund for buildings, what is inside drops on the ground, and the price of tracks is lost as well.

- Taking down a building, or taking up a track, aqueduct or conduit, gives nothing of its price back. Giving up an order that is not done yet still costs nothing.
- **What is inside lies in a heap** on a tile of the building: goods, materials, food and the mites of its crew. Mites of a track, their food and loads lie on its first tile. Brine and steam are lost (Claude).
- A heap keeps for ever, and does not stop anybody from walking. Nothing can be built on its tile, and nothing is delivered there. Rocky picks up as much as fits, and the rest stays (Claude).
- Another route for a line costs the new tiles. Tiles that are given up are lost (Claude).
- The reason stands under grey buttons for turning, swapping and taking down.

### D95. The wasteland: the plan

Marcin, 2027-01-02 (12:22 and 12:23): draw first, and let Rocky build it.

- **The Plan switch (P)**: while it is on, tools draw ghosts. They are free, saved, and can be drawn further or deleted at once. Any land that is seen will do, also beyond the signal. Only what is discovered can be planned.
- Ghosts follow the same rules as what is real and join each other and real buildings and loose ends. They stop nobody from walking and carry no signal.
- **Something real over a plan is refused once.** The same order again replaces the plan. What was planned just like it is simply built (Claude).
- **Picking**: a click on a ghost, a box dragged around several, or all of them. The panel shows the price against the pack.
- **Build**: Rocky takes the part that is nearest and can be paid out of the pack, one after the other, and never fetches goods. A line is laid tile by tile from its nearer end and stays open where the goods end. A building needs its whole price and is left out without it. What is not built stays planned. Two Rockies can each build a part.
- An order for a part that is given up is a plan again.
- A branch waits for the track that it leaves (Claude). Recipes cannot be planned yet.
- Save version 13 adds heaps and the plan. Games from version 12 go on, without orders to change a route.

## Rules and numbers

All numbers are placeholders for balancing. They live in `structures.ts`, `ecology.ts`, `corridors.ts`, `fleet.ts`, `recon.ts`, `expansion.ts`, `terrain.ts` and `deposits.ts` in `packages/sim/src`.

| Structure | Cost | Does |
|---|---|---|
| Salvage Extractor | 20 Scrap | 1 Power into 2 Scrap per second, on Scrap Fields, and on Basalt Rock after its research (D67) |
| Grinder | 30 Scrap | 2 Scrap into 1 Component and 0.5 Waste per second |
| Storage Yard | 20 Scrap | 4 slots for one good: 200 Scrap or 400 Components (D48); what it holds pays for everything but land |
| Supply Depot | 25 Components | 6 slots for Scrap, Components and Waste (D32) |
| Basic Waste Processor | 5 Components | Removes 1.5 Waste per second, 3 with Waste Relief (D60) |
| Exploration Depot | 20 Scrap | Turns goods into EU as fast as corridors bring them |
| Vent Clamp | 40 Scrap | The Power of its heat vent, 1 to 2 per second, within 2 hexes (D58) |
| Crystal Focus | 15 Components, and Crystal Harness | 2 Power per second within 2 hexes, on a Crystal Seam only (D58) |
| Power Pylon | 5 Components, and the Power Network: the first tapped vent | Shares power within 2 hexes |
| Water Pump | 10 Components | 1 Power into 2 Water per second, on land next to water |
| Recycler | 20 Components | 0.5 Waste, 1 Water and 1 Power into 0.25 Scrap per second. |
| Wetland | 10 Components | Uses 1 Water per second |
| Research Studio | 10 Components | 1 Component and 1 Power per second into research (D54) |

| Ecology | Value |
|---|---|
| Scale | 0 to 100 points per hex, 50 at the start |
| Grinder and Wetland at full speed | -0.6 and +1.5 points per second on their own hex |
| Spreading | 1% of the difference to each neighbour per second |
| Drift | 0.5% to 1.5% per second to one neighbour, set by the seed |
| Recovery | 0.2% of the way back to 50 per second |

| Corridor tier, all free (D41) | Per second |
|---|---|
| Haul | 1.5 |
| Belt | 4 |
| Trunk | 10 |

| Job | Base ticks | Job type |
|---|---|---|
| Lay a piece, or upgrade a corridor. A link between buildings side by side takes no time | 4 per piece | 50% |
| Move a building | Its build time | 50% |
| Build | Extractor 20, Grinder 40, yard 30, processor 30, depot 40, focus 40, pylon 20, pump 30, recycler 40, wetland 40, junction 10 | 100% |
| Scout | 5 | 100% |
| Gather by hand: 20 Scrap | 200, whatever the tools | 100% |
| Grind by hand: 20 Scrap into 5 Components (D48) | 100, whatever the tools | 100% |
| Unload one good into storage (D50) | 1 | 100% |
| Walk to a hex (D65) | 1 | 100% |
| Improve tools | 30 | 100% |
| Claim | 20 | 150% |
| Re-scan a signal | 40 | 200% |

| Tools | Ticks | Cost |
|---|---|---|
| Salvaged | 100% | Start with these |
| Reforged | 50% | 40 Components |
| Powered | 10%, so 10 ticks become 1 | 120 Components, and Electricity |

- The backpack has 4 slots of 50 Scrap, 100 Components or 50 Waste.
- The walk to a scout or re-scan job takes at most 60 ticks in total.
- Walking one hex takes 4 ticks on Ash Flat, 6 on Scrap Field and 9 on Basalt Rock and Water. Tools shorten this too.

- The trickle (D11) removes 0.1 Waste per second on neutral land from every building that holds waste. A full Grinder there runs at 20% speed. One processor keeps 3 of them at full speed (D60).
- Terrain sets the walking time and scales the claim price: Ash Flat 100%, Scrap Field 150%, Basalt Rock and Water 80%.
- EU of one unit: Scrap 1, Components 10.
- Distance curve, where x is the number of rings beyond the first one around the first land (D69): 50 + 86x² EU. That is 50 at distance 6, 136 at 7, 394 at 8, 824 at 9, 1,426 at 10, 2,200 at 11, 3,146 at 12 and 4,264 at 13. Times and distances in D51 and D53 count from the old, smaller land: add 4.
- Research (D54): Logistic Channel 40 Components, Waste Relief 60 (the trickle removes 0.15 instead of 0.1), Basalt Digging 80.
- Volume factor: +300% x claims / (claims + 200). That is +33% after 25 claims, +100% after 100 and +214% after 500.
- A Uranium deposit doubles the price of its hex. It covers up to 4% of the region.
- Every region starts the same way: 91 claimed hexes with a thermal rift (D69), no buildings and no goods (D45), at least three Scrap Fields, and a lake beside the land (D70).
- The bot walks a shortest path over the ground its job allows (D39), and the seeded generator picks between equal ones.
- Removing a structure or cancelling a job refunds everything that was paid (D14 can delay a removal). Scrap can always be gathered by hand (D45, D46), and corridors are free (D41). Together these mean that a player cannot run out of moves.

## Open decisions

New ones go here, marked TBD, with two options and a recommendation. The option that is built stays until Marcin decides.

None at the moment.

## Parked for v2 and Phase 3

Marcin's direction from 2026-12-29. None of it is built, and none of it changes a Phase 1 rule. Where it differs from D1, D5 or D7, those stay in force until Marcin replaces them.

- **Hex belts and ports**: pieces with one way in and one way out are built (D42).
  - Routing parts from research: sorters, later logic gates.
  - Easy rotation, and blueprints to copy and paste.
- **Grinders with several inputs**: ore plus coal or another fuel.
- **Connector tiers** told apart by silhouette and colour: Gray, Green, Blue, Purple. Late in the game, shuttles flown by logistics bots.
- **Separate research branches** for machine speed and efficiency, and for logistic throughput.
- **Buildings on several hexes**, in the distant future: placed by an anchor hex, with a ghost preview.
- **Power**: distributed grids and underground lines (D25).
- **Water**: a pipe network with its own routing, bypasses and overpasses, freezing, mechanical transport (D27).
- Storage tiers above the Supply Depot (D32), and the **research tree**.

## Technical defaults (easy to change, no decision needed now)

| Choice | Value | Where |
|---|---|---|
| Hex orientation | Flat top (D57), so bot legs point up, down and along the diagonals | `render/src/layout.ts` |
| Map size | Hexagon with 60 hexes a side (D68), in chunks of 8 x 8 | `sim/src/world.ts` |
| Tick rate | 10 per second, placeholder | `sim/src/tick.ts` |
| Renderer | Canvas 2D, no PixiJS yet; enough for placeholder shapes and adds no dependency | `render/src/renderer.ts` |
| Amounts | Whole micro-units, so sums are exact on every device | `sim/src/resources.ts` |
| Detail level | Structure names and flow rates show from zoom 0.7 | `render/src/renderer.ts` |

## Saving

- The game saves itself on the device every 30 seconds, and whenever the page is hidden or closed. It goes on from there at the next start.
- Auto-save has a place of its own. It never overwrites what the Save button stored, and Load brings that back.
- If an auto-save cannot be read, a copy of it is kept, the game goes on from the Save button's save or from a new game, and says so.
- If the game is open twice, the tab opened last saves. The other one stops saving itself and says so.
- "New game" is at the end of the job list and asks first.
- Nothing leaves the device. Cloud backup is in the Parking Lot.

## Save format

JSON: `{ format, version, seed, state }`. Loading parses, migrates one version at a time, then validates. Saves from a newer build are refused. Version 2 is the first Phase 1 build. Version 3 adds deposits, technologies and purchase prices; a version 2 save gets deposits only under land it has not seen. Version 4 adds the job queue, bots, tools, expansion counts and corridor purchase prices; tasks that were already paid for are refunded and wait in the queue. Version 5 removes beacons, with a refund, and the beacon count. Version 6 adds the scouting range; scout jobs in older saves are dropped, which costs nothing. Version 7 adds the EU bank, which starts empty, and depot filters. Version 8 adds what a yard stores and the warning for a cut corridor. An old yard that holds Scrap stores Scrap from then on, and keeps its Metal to be spent. Version 9 adds ecology, which starts at 50 everywhere. Version 10 pays for jobs when they are ordered: jobs in an older save that waited for their price become a plan, and what the bot was working on stays paid. Version 11 adds what the robot carries: a job under way in an older save has its materials at the site already. Version 12 turns the Scrap Burner into the Crystal Focus (D30). Version 13 adds water tiles, only to land that has not been seen (D34). Version 14 adds rotation and forced sides (D33, D35): every side of storage starts on Auto. Version 15 adds the speed a building wants, from which demand for power follows (D38). Version 16 takes the price off corridors, and what they cost goes back to storage (D41). Version 17 turns long corridors into pieces (D42). Version 18 notes where goods for a job are set aside, what a backpack holds without a job, and the pickup switches (D45). Goods of a job in an older save that were not brought yet wait in the oldest storage for them. Version 19 takes the base core away and gives a base that used power the price of a Crystal Focus (D48). Version 20 adds the order to unload the robot (D50), and changes nothing in older saves. Version 21 turns the first research into the technologies of D53. Version 22 adds what the Studio works on and the Components used so far (D54). Version 23 adds the order to load, and an amount to the order to unload (D55); goods, orders and what they set aside stay as they are. Version 24 adds the source that a building taps (D58); older games are still read by tests, but cannot be played on. Version 25 adds the pairs that the player unlinked (D61), and turns Grinders and Extractors to fit their new sides (D62). Version 26 notes what each corridor moved in the last tick (D64). Version 27 adds the order to walk (D65), and changes nothing in older saves. Version 28 is the first with the ports of D67; older games are still read by tests, but cannot be played on. Version 29 is the first with the regions of D68; older games are still read by tests, but cannot be played on. Lines are not saved apart from the pieces of each corridor. Power grids are not saved, because they follow from where pylons and Focuses stand. A Phase 0 save keeps its clock and gets a new region from its seed.

### D96. The wasteland: pictures from 3D models (a trial)

Marcin, 2027-01-02, wants to know whether the game can have good graphics without a human artist, and asked for a Stockpile and a Kiln in the game as the proof. Nothing is decided beyond that trial.

- Scripts in `tools/look3d` build the models in Blender and render them from straight above, with one sun for all. The ground and the brine are seamless tiles.
- Light falls from the top left, so a picture is never turned on the map. A building of two tiles has one for each of its six directions (`turned`), and its glow too.
- Trial set: ground, brine, basalt, quartz, groves, burrows, clay, Stockpile, Kiln, and six goods as they lie in a Stockpile. All else keeps its drawing.
- L changes between this look and the drawn one. Rules and saves know nothing of it.
- Marcin, after the first try: the quality is adequate and the ground is fine, but a building has to look like what it is made from, and like a building, chunky and solid, never like loose bricks. So the Stockpile and the Kiln are large fitted blocks of basalt, as in their price, and only the fire box and the chimneys of the Kiln are fired clay.
