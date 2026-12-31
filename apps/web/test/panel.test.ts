import { readdirSync, readFileSync } from 'node:fs';
import {
  applyCommand, buildingAt, claimHex, createInitialState, deserialize, depositAt, distance, hexesOf, newStructure, openJobs, reveal, tick, UNIT, type Command, type SimState, type StructureKind,
} from '@hex/sim';
import { expect, test } from 'vitest';
import { inFrom, lit, opened, outTo, seamed, withSource } from '../../../packages/sim/test/helpers.ts';
import { asPlanned, cargoCount, describePanel, discoveryNote, modeTargets, NO_FOCUS, openingHint, seeksPower, shownState, stockItems, tapCommand, tapMode, type Focus, type Mode } from '../src/panel.ts';

const SEED = 7;
const AUTO_LINE = 'Sides: 0 IN, 0 OUT. Those on Auto set themselves when you link.';
const at = (q: number, r: number): Focus => ({ ...NO_FOCUS, hex: { q, r } });
const labels = (state: SimState, focus: Focus) =>
  describePanel(state, focus).view!.actions.map((a) => [a.label, a.enabled]);

const press = (state: SimState, focus: Focus, label: string): SimState => {
  const { view, intents } = describePanel(state, focus);
  const intent = intents.get(view!.actions.find((a) => a.label === label)!.id)!;
  // A building opens the placing screen first. This confirms it as suggested.
  if (intent.type === 'mode' && intent.mode?.type === 'place') return press(state, { ...focus, mode: intent.mode }, 'Build');
  if (intent.type === 'mode' || intent.type === 'show-cargo' || intent.type === 'ask-restart' || intent.type === 'restart') return expect.unreachable();
  const result = applyCommand(state, intent);
  return result.ok ? result.state : expect.unreachable(result.reason);
};

test('own land offers every structure, with its price and time, or what is missing', () => {
  const panel = describePanel(opened(SEED), at(1, 0)).view!;
  expect(panel.title).toBe('Scrap Field (1,0)');
  expect(panel.actions).toMatchObject([
    { label: 'Gather 20 Scrap by hand', enabled: true, detail: '20.0 s' },
    { label: 'Grind 5 Components by hand', enabled: true, detail: '20 Scrap, 10.0 s. Takes 20 Scrap from Storage Yard (0,-1)' },
    { label: 'Salvage Extractor', enabled: true, detail: '20 Scrap, 2.0 s, stands idle until power reaches it' },
    { label: 'Grinder', enabled: true, detail: '30 Scrap, 4.0 s, stands idle until power reaches it' },
    { label: 'Storage Yard', enabled: true, detail: '20 Scrap, 3.0 s' },
    { label: 'Supply Depot', enabled: false, detail: 'Costs 25 Components. Missing: 25 Components' },
    { label: 'Basic Waste Processor', enabled: false, detail: 'Costs 5 Components. Missing: 5 Components' },
    { label: 'Exploration Depot', enabled: true, detail: '20 Scrap, 4.0 s' },
    { label: 'Vent Clamp', enabled: false, detail: 'Stands only on a heat vent' },
    { label: 'Power Pylon', enabled: false, detail: 'Needs Power Network: tap a heat vent first' },
    { label: 'Water Pump', enabled: false, detail: 'Must stand next to Water' },
    { label: 'Recycler', enabled: false },
    { label: 'Wetland', enabled: false },
    { label: 'Research Studio', enabled: false, detail: 'Costs 10 Components. Missing: 10 Components' },
    { label: 'Basalt Extractor', enabled: false, detail: 'Research Basalt Extractor first' },
    { label: 'Crystal Focus', enabled: false, detail: 'Research Crystal Harness first' },
    { label: 'Junction', enabled: false, detail: 'Research Logistic Channel first' },
    { label: 'Corridor piece', enabled: true, detail: '0.2 s' },
    { label: 'Send bot here' },
  ]);
});

test('neighbouring land offers a claim, and fog hides the terrain', () => {
  const state = opened(SEED);
  expect(labels(state, at(2, 0))).toEqual([['Claim', false], ['Send bot here', true]]);
  expect(describePanel(state, at(5, 0)).view!.title).toBe('Unexplored (5,0)');
  expect(describePanel(state, at(5, 0)).view!.actions).toMatchObject([
    { label: 'Send bot here', enabled: false, detail: 'Too far: bots scout up to 2 hexes from your land' },
  ]);
  expect(describePanel(state, at(99, 0)).view).toBeNull();
});

test('land behind claimed water says that no claimed path leads there', () => {
  const start = opened(SEED);
  // A ring of water around the start, and ash everywhere else.
  const chunks = start.map.chunks.map((c) => ({
    ...c, deposits: '.'.repeat(64),
    terrain: Array.from({ length: 64 }, (_, i) =>
      distance({ q: 0, r: 0 }, { q: c.cq * 8 + (i % 8), r: c.cr * 8 + Math.floor(i / 8) }) === 2 ? 'w' : 'a').join(''),
  }));
  const map = [2, 3].reduce<SimState['map']>((m, q) => claimHex(m, { q, r: 0 }, []), { ...start.map, chunks });
  const state = { ...start, map };
  const { actions } = describePanel(state, at(3, 0)).view!;
  expect(actions.find((a) => a.label === 'Basic Waste Processor')).toMatchObject({ enabled: false, detail: 'No claimed path' });
});

test('building from the panel, then linking', () => {
  let state = press(opened(SEED), at(1, 0), 'Salvage Extractor');
  expect(labels(state, at(1, 0))).toEqual([
    ['Cancel: Build Salvage Extractor (1,0)', true], ['Link to…', true], ['Gather 20 Scrap by hand', true],
    ['Grind 5 Components by hand', true], ['Send bot here', true],
  ]);
  for (let i = 0; i < 40; i++) state = tick(state, 100, SEED);
  const from = buildingAt(state, { q: 1, r: 0 })!.id;
  const mode = { type: 'link', from } as const;
  // Nothing stands beside it, so it was turned to give out to free land, where its corridor starts (D62).
  expect(modeTargets(state, mode)).toEqual([{ q: 2, r: -1 }]);
  expect(describePanel(state, { ...NO_FOCUS, mode }).view!.title).toBe('New corridor');
});

test('the job list shows work, tools and the plan', () => {
  let state = press(opened(SEED), at(1, 0), 'Salvage Extractor');
  state = tick(state, 100, SEED);
  const result = applyCommand(state, { type: 'claim', hex: { q: 2, r: 0 }, staged: true });
  state = result.ok ? result.state : expect.unreachable();
  const { lines, actions } = describePanel(state, { ...NO_FOCUS, jobs: true }).view!;
  expect(lines).toEqual([
    'Tools: Salvaged tools', 'Now: Build Salvage Extractor (1,0): fetching 20 Scrap at Storage Yard (0,-1), about 3.5 s left',
    'Waiting: 0. Planned: 1.', 'The plan cannot start yet. Costs 75 EU. Missing: 75 EU.',
    '1. Claim (2,0): planned, not started. Start the plan under Jobs',
  ]);
  expect(actions.map((a) => a.label)).toEqual([
    'Cancel: Build Salvage Extractor (1,0)', 'Start the plan', 'Discard the plan',
    'Reforged tools', 'Grind 5 Components by hand', 'Cancel: Claim (2,0)', 'Build pickup, Storage Yard: on', 'New game…',
  ]);
});

test('waiting jobs can be moved up or cancelled, with a refund', () => {
  const start = opened(SEED);
  let state: SimState = { ...start, expansion: { claims: 0, bankedEu: 200 * UNIT } };
  for (const [q, r] of [[2, 0], [1, 1]] as const) state = press(state, at(q, r), 'Claim');
  const jobs = { ...NO_FOCUS, jobs: true };
  expect(describePanel(state, jobs).view!.lines).toEqual([
    'Tools: Salvaged tools', 'The bot has nothing it can start.', 'Waiting: 2. Planned: 0.',
    '1. Claim (2,0): ready, waiting for the bot', '2. Claim (1,1): ready, waiting for the bot',
  ]);
  expect(describePanel(state, at(2, 0)).view!.lines).toContain('Paid: 75 EU. Remaining: 0 EU.');
  const moved = press(state, jobs, 'First: Claim (1,1)');
  expect(moved.jobs.map((j) => j.id)).toEqual([...state.jobs.map((j) => j.id)].reverse());
  const label = 'Cancel: Claim (1,1)';
  expect(describePanel(moved, jobs).view!.actions.find((a) => a.label === label)!.detail).toBe('Full refund');
  const left = press(moved, jobs, label);
  expect(left.jobs).toHaveLength(1);
  expect(left.expansion.bankedEu).toBe(125 * UNIT);
});

test('the power chain is offered: a clamp on a vent from the start, pylons once they are discovered (D58)', () => {
  const start = opened(SEED);
  const rich = withSource({ ...start, structures: start.structures.map((s) => ({ ...s, stock: { ...s.stock, metal: 60 * UNIT } })) }, { q: 0, r: 1 }, 'seep');
  const found: SimState = { ...rich, techs: ['power-network'], expansion: { claims: 5, bankedEu: 0 } };
  const chain = ['Power Pylon', 'Water Pump', 'Recycler', 'Wetland'];
  const offered = (state: SimState) =>
    describePanel(state, at(-1, 1)).view!.actions.filter((a) => chain.includes(a.label)).map((a) => [a.label, a.enabled, a.detail]);
  const locked = 'Needs Power Network: tap a heat vent first';
  const open = [
    ['Water Pump', true, '10 Components, 3.0 s, stands idle until power reaches it'], ['Recycler', true, '20 Components, 4.0 s, stands idle until power reaches it'], ['Wetland', true, '10 Components, 4.0 s'],
  ];
  // On a vent only its clamp is offered. Without a ghost first, the button itself says where the goods come from (D45).
  const vent = describePanel(rich, at(0, 1)).view!;
  expect([vent.title, vent.lines[1]]).toEqual(['Scrap Field, Hot Seep (0,1)', 'A Vent Clamp here gives up to 1.5 Power per s.']);
  expect(vent.actions.filter((a) => !/by hand$|^Send/.test(a.label)))
    .toMatchObject([{ label: 'Vent Clamp', enabled: true, detail: '40 Scrap, 4.0 s. Takes 40 Scrap from Storage Yard (0,-1)' }]);
  expect(offered(rich)).toEqual([['Power Pylon', false, locked], ...open]);
  expect(offered(found)).toEqual([
    ['Power Pylon', true, '5 Components, 2.0 s. Takes 5 Components from Storage Yard (0,-1)'], ...open,
  ]);
  expect(discoveryNote(rich, found)).toBe('Discovered: Power Network. You can now build: Power Pylon.');
  expect(discoveryNote(found, found)).toBeUndefined();
});

test('the start has no power of its own, and a site out of reach says that it has no power', () => {
  const start = opened(SEED);
  expect(describePanel(start, at(0, 0)).view!.lines).toEqual([
    'Your land', openingHint(start), expect.stringMatching(/^Ecology/),
  ]);
  const wide: SimState = {
    ...start,
    structures: start.structures.map((s) => ({ ...s, stock: { ...s.stock, metal: 60 * UNIT } })),
    map: { ...start.map, chunks: start.map.chunks.map((c) => ({ ...c, seen: '1'.repeat(64), claimed: '1'.repeat(64) })) },
  };
  expect(describePanel(wide, at(-2, 3)).view!.actions.find((a) => a.label === 'Water Pump')!.detail)
    .toBe('10 Components, 3.0 s, stands idle until power reaches it');
});

test('water says what it is for and offers no buildings, claimed or not', () => {
  const start = opened(SEED);
  const note = 'Nothing can stand here. A Water Pump goes on land next to it.';
  const { title, lines, actions } = describePanel(start, at(-2, 1)).view!;
  expect([title, lines[0]]).toEqual(['Water (-2,1)', note]);
  expect(actions.map((a) => a.label)).toEqual(['Claim', 'Send bot here']);
  const own: SimState = { ...start, map: claimHex(start.map, { q: -2, r: 1 }, []) };
  const owned = describePanel(own, at(-2, 1)).view!;
  expect(owned.lines).toContain(note);
  expect(owned.actions.map((a) => a.label)).not.toContain('Storage Yard');
});

test('while planning, everything can be ordered, and the plan says what it still needs', () => {
  const start = opened(SEED);
  const button = (state: SimState, focus: Focus, label: string, planning = false) =>
    describePanel(state, focus, planning).view!.actions.find((a) => a.label === label)!;
  expect(button(start, at(2, 0), 'Claim')).toMatchObject({ enabled: false });
  expect(button(start, at(2, 0), 'Claim', true)).toMatchObject({ enabled: true, detail: '75 EU, 3.0 s' });
  let state = start;
  const plan = [['smelter', -1, 0], ['yard', 0, 0], ['depot', 0, 1]] as const;
  for (const [kind, q, r] of plan) {
    const result = applyCommand(state, asPlanned({ type: 'build', kind, hex: { q, r } }, true));
    state = result.ok ? result.state : expect.unreachable();
  }
  const jobs = { ...NO_FOCUS, jobs: true };
  expect(button(state, jobs, 'Start the plan')).toMatchObject({ enabled: true, detail: 'Starts 2 of 3 jobs' });
  expect(describePanel(state, jobs).view!.lines)
    .toContain('Not enough for the whole plan. Costs 20 Scrap. Missing: 10 Scrap.');
  const started = press(state, jobs, 'Start the plan');
  expect(started.jobs.map((j) => j.staged)).toEqual([false, false, true]);
  expect(button(started, jobs, 'Start the plan')).toMatchObject({ enabled: false, detail: 'Costs 20 Scrap. Missing: 10 Scrap' });
});

test('a planned building or upgrade leaves the buttons for the real one on', () => {
  const start: SimState = { ...factory([['smelter', 0, 0]], [[1, 2]]), techs: ['logistic-channel'] };
  const rich: SimState = {
    ...start, structures: start.structures.map((x) => (x.id === 1 ? { ...x, stock: { scrap: 60 * UNIT, metal: 60 * UNIT } } : x)),
  };
  let state = rich;
  for (const command of [
    { type: 'build', kind: 'yard', hex: { q: 1, r: 0 } }, { type: 'upgrade', corridor: 50 }, { type: 'retool' },
  ] as const) {
    const result = applyCommand(state, asPlanned(command, true));
    state = result.ok ? result.state : expect.unreachable();
  }
  const spots = [[at(1, 0), 'Storage Yard'], [at(0, -1), 'Belt → Grinder (0,0)'], [{ ...NO_FOCUS, jobs: true }, 'Reforged tools']] as const;
  for (const [focus, label] of spots) {
    expect(labels(state, focus)).toContainEqual([label, true]);
    // The yard also gets a corridor from the building beside it.
    expect(press(state, focus, label).jobs.filter((j) => j.type !== 'link').map((j) => j.staged)).toEqual([false, true, true]);
  }
});

test('a new game is asked about first', () => {
  const state = opened(SEED);
  const jobs = { ...NO_FOCUS, jobs: true };
  const { view, intents } = describePanel(state, jobs);
  expect(intents.get(view!.actions.at(-1)!.id)).toEqual({ type: 'ask-restart' });
  const asked = describePanel(state, { ...jobs, restart: true });
  expect(asked.view!.title).toBe('New game');
  expect([...asked.intents.values()]).toEqual([{ type: 'restart' }]);
});

test('the hints for a new corridor and for a move name no price', () => {
  const state = factory([['extractor', 1, 0], ['smelter', -1, 0]], []);
  const hint = (from: number) =>
    describePanel(state, { ...NO_FOCUS, mode: { type: 'link', from } }).view!.lines[1];
  expect(hint(2)).toMatch(/^Buildings side by side link at once\. For a longer way, drag from the building to the other one, or click free hexes one by one/);
  expect(describePanel(state, { ...NO_FOCUS, mode: { type: 'relocate', structure: 3 } }).view!.lines[1])
    .toBe('It stops working until it stands again. A place where a corridor would break is refused: unlink it first.');
});

test('a building with waste shows what is left, for how long, and how to stop the supply', () => {
  const start = opened(SEED);
  const hex = { q: -1, r: 0 };
  const state: SimState = {
    ...start,
    nextId: 4,
    structures: [...start.structures, newStructure(2, 'smelter', hex, { slag: 9 })],
    corridors: [
      { id: 3, from: 1, to: 2, channel: 'solids', tier: 0, flow: 0, moved: {}, status: 'idle', pieces: [] },
    ],
  };
  const { lines, actions } = describePanel(state, at(-1, 0)).view!;
  expect(lines).toContain(
    'To remove it, empty it first: 9.0 Waste left, about 1:30 after you unlink what comes in (←).',
  );
  expect(actions).toContainEqual(
    expect.objectContaining({ label: 'Unlink ← Storage Yard (0,-1)', enabled: true }),
  );
  for (const label of ['Move Grinder', 'Remove Grinder']) {
    expect(actions).toContainEqual(
      expect.objectContaining({ label, enabled: false, detail: 'Must be empty of Waste first' }),
    );
  }
});

test('an unreadable signal shows its name and nothing that spoils it', () => {
  const start = opened(SEED);
  const hex = hexesOf(start.map).find((h) => depositAt(start.map, h))!;
  const state = { ...start, map: reveal(start.map, hex, 1, []) };
  const { view } = describePanel(state, { ...NO_FOCUS, hex });
  expect(view).toMatchObject({
    title: `Unreadable Signal (${hex.q},${hex.r})`, lines: ['It cannot be read yet.'],
    actions: [
      { label: 'Re-scan the signal', enabled: false, detail: 'Unreadable Signal' },
      { label: 'Send bot here' },
    ],
  });
  expect(JSON.stringify(view)).not.toMatch(/uranium|electricity|tech|metal|ash|scrap|rock/i);
});

test('a signal can be scanned again once it can be read, without saying how', () => {
  const start = opened(SEED);
  const hex = hexesOf(start.map).find((h) => depositAt(start.map, h))!;
  const map = reveal(start.map, hex, 1, []);
  const claimed = '1'.repeat(64);
  const state: SimState = {
    ...start, techs: ['electricity'],
    map: { ...map, chunks: map.chunks.map((c) => ({ ...c, claimed })) },
  };
  const { view } = describePanel(state, { ...NO_FOCUS, hex });
  expect(view!.lines).toEqual(['Your sensors can read this now. Scan it again.']);
  expect(view!.actions[0]).toMatchObject({ label: 'Re-scan the signal', enabled: true });
  expect(JSON.stringify(view)).not.toMatch(/uranium|electricity/i);
});

test('a claim shows its budget, what the bank gives, and what remains', () => {
  const start = opened(SEED);
  const bank = (eu: number): SimState => ({ ...start, expansion: { claims: 0, bankedEu: eu * UNIT } });
  const lines = (state: SimState) => describePanel(state, at(2, 0)).view!.lines;
  expect(lines(bank(90))).toEqual(['Budget: 75 EU. Remaining: 0 EU.', 'From the bank: 75 of 90 EU.']);
  expect(lines(bank(30))).toEqual([
    'Budget: 75 EU. Remaining: 45 EU.', 'From the bank: 30 of 30 EU.',
    'Link goods to an Exploration Depot to bank EU.',
  ]);
  expect(describePanel(bank(30), at(2, 0)).view!.actions[0]).toMatchObject({
    label: 'Claim', enabled: false, detail: 'Costs 75 EU. Missing: 45 EU',
  });
  expect(describePanel(bank(90), at(2, 0)).view!.actions[0]).toMatchObject({ enabled: true, detail: '75 EU, 3.0 s' });
});

test('a depot shows the shared bank and a switch for each good', () => {
  const start = opened(SEED);
  const state: SimState = {
    ...start, nextId: 3, expansion: { claims: 0, bankedEu: 12.5 * UNIT },
    structures: [...start.structures, newStructure(2, 'depot', { q: 0, r: 0 })],
  };
  const { lines } = describePanel(state, at(0, 0)).view!;
  expect(lines).toEqual([
    'Turns goods into EU for good. All depots share one bank: 12 EU.',
    'Scrap: 1 EU each, allowed', 'Components: 10 EU each, allowed', 'Storage Yards and Supply Depots always keep 30 Scrap.',
  ]);
  const blocked = press(state, at(0, 0), 'Block Components');
  expect(describePanel(blocked, at(0, 0)).view!.lines).toContain('Components: 10 EU each, blocked');
  expect(press(blocked, at(0, 0), 'Allow Components')).toEqual(state);
});

/** Yard 1 with scrap, plus these. Everything is linked with haul corridors. */
const factory = (
  list: [Parameters<typeof newStructure>[1], number, number, Parameters<typeof newStructure>[4]?][],
  links: [number, number][],
): SimState => {
  const start = opened(SEED);
  return {
    ...start, nextId: 100,
    structures: [...start.structures, ...list.map(([kind, q, r, units], i) => ({
      // Grinders take in from the south-east to the north, and Extractors give out to the north-west.
      ...newStructure(i + 2, kind, { q, r }, units), facing: kind === 'smelter' ? inFrom(0) : kind === 'extractor' ? outTo(3) : 0,
    }))],
    corridors: links.map(([from, to], i) => (
      { id: 50 + i, from, to, channel: 'solids', tier: 0, flow: 0, moved: {}, status: 'idle', pieces: [] } as const
    )),
  };
};

test('a corridor says which good is refused, and why, at both of its ends', () => {
  let state = factory([['smelter', -1, 0, { metal: 20 }], ['depot', -1, 1]], [[2, 3], [2, 1]]);
  state = tick(press(state, at(-1, 1), 'Block Components'), 100, SEED);
  const smelter = describePanel(state, at(-1, 0)).view!.lines;
  expect(smelter).toContain('→ Exploration Depot (-1,1): Haul 0.0 / 1.5 per s, stopped, the depot blocks Components');
  expect(smelter).toContain('→ Storage Yard (0,-1): Haul 0.0 / 1.5 per s, stopped, this yard stores only Scrap, not Components');
  expect(describePanel(state, at(-1, 1)).view!.lines)
    .toContain('← Grinder (-1,0): Haul 0.0 / 1.5 per s, stopped, the depot blocks Components');
});

test('a yard shows the one good it stores, and can change once it is empty', () => {
  const state = factory([['yard', 0, 0]], []);
  expect(describePanel(state, at(0, -1)).view).toMatchObject({
    lines: ['Stores only Scrap.', 'Scrap: 60.0 / 200', AUTO_LINE],
    cells: [{ label: 'Scrap', value: '50/50' }, { label: 'Scrap', value: '10/50' }, { label: 'Empty' }, { label: 'Empty' }],
    actions: expect.arrayContaining([
      expect.objectContaining({ label: 'Store Components', enabled: false, detail: 'Still holds 60 Scrap' }),
    ]),
  });
  expect(describePanel(state, at(0, 0)).view!.lines).toEqual(['Stores one kind of goods: the first that arrives.', AUTO_LINE]);
  const metal = press(state, at(0, 0), 'Store Components');
  expect(describePanel(metal, at(0, 0)).view!.lines).toEqual(['Stores only Components.', 'Components: 0.0 / 400', AUTO_LINE]);
  expect(press(metal, at(0, 0), 'Clear the choice')).toEqual(state);
});

test('an upgrade shows only its time, then its progress, and can be cancelled', () => {
  const start: SimState = { ...factory([['smelter', 0, 0]], [[1, 2]]), techs: ['logistic-channel'] };
  const name = '→ Grinder (0,0)';
  const button = (s: SimState) => describePanel(s, at(0, -1)).view!.actions.find((a) => a.label === `Belt ${name}`)!;
  const lines = (s: SimState, q = 0, r = -1) => describePanel(s, at(q, r)).view!.lines;
  const cancel = `Cancel: Belt Storage Yard (0,-1) ${name}`;
  expect(button(start)).toMatchObject({ enabled: true, detail: '0.2 s' });
  expect(button({ ...start, techs: [] })).toMatchObject({ enabled: false, detail: 'Research Logistic Channel first' });

  const rich: SimState = {
    ...start, structures: start.structures.map((x) => (x.id === 1 ? { ...x, stock: { ...x.stock, metal: UNIT } } : x)),
  };
  let state = press(rich, at(0, -1), `Belt ${name}`);
  expect(state.structures).toEqual(rich.structures);
  expect(button(state)).toMatchObject({ enabled: false, detail: 'Upgrade ordered: ready, waiting for the bot' });
  for (const [q, r] of [[0, -1], [0, 0]] as const) {
    expect(lines(state, q, r)).toContain('Upgrade to Belt: ready, waiting for the bot');
    expect(press(state, at(q, r), cancel)).toMatchObject({ jobs: [], structures: rich.structures });
  }
  state = tick(state, 100, SEED);
  expect(state.jobs).toEqual([]);
  expect(button(state).detail).toMatch(/^Upgrade ordered: 0% done, bot on its way, about \d\.\d s left$/);
  // The corridor works on in the meantime.
  expect(state.corridors[0]!.flow).toBeGreaterThan(0);
  const cancelled = press(state, at(0, -1), cancel);
  expect(cancelled.bots[0]!.job).toBeNull();
  const seen = new Set<string>();
  while (state.bots[0]!.job) {
    seen.add(button(state).detail!);
    state = tick(state, 100, SEED);
  }
  expect([...seen].at(-1)).toBe('Upgrade ordered: 50% done, about 0.1 s left');
  expect(state.corridors[0]!.tier).toBe(1);
  expect(lines(state).join()).not.toContain('Upgrade to');
});

test('building on a corridor is off until its piece is removed', () => {
  const state = settle(order(factory([['extractor', 1, 0], ['smelter', -1, 0]], []), {
    type: 'line', from: 2, hexes: [{ q: 0, r: 0 }], end: { q: -1, r: 0 }, channel: 'solids',
  }));
  expect(state.corridors).toHaveLength(1);
  const hexNow = labels(state, at(0, 0)).map(([label]) => label);
  expect(hexNow).toContain('Remove this piece');
  expect(hexNow).not.toContain('Storage Yard');
  const lifted = press(state, at(0, 0), 'Remove this piece');
  expect(lifted.corridors).toEqual([]);
  expect(labels(lifted, at(0, 0))).toContainEqual(['Storage Yard', true]);
});

test('a cut is shown at both ends until it is dismissed', () => {
  const state = factory([['extractor', 1, 0]], []);
  const marked = { ...state, structures: state.structures.map((s) => ({ ...s, cutOff: s.id === 2 })) };
  expect(describePanel(marked, at(1, 0)).view!.lines.join()).toMatch(/was cut/);
  expect(press(marked, at(1, 0), 'Hide the warning')).toEqual(state);
});

test('the inspector names the missing input and shows the grid', () => {
  const power: Parameters<typeof factory>[0] = [
    ['pylon', 0, 0], ['focus', 1, 0], ['recycler', -1, 0, { slag: 10 }], ['pump', 0, 1], ['pump', 6, -1], ['focus', 6, 2],
  ];
  const lines = (state: SimState, q: number, r: number) => describePanel(state, at(q, r)).view!.lines;
  const base = factory(power, []);
  const state = tick({ ...base, map: { ...base.map, chunks: base.map.chunks.map((c) => ({ ...c, seen: '1'.repeat(64), claimed: '1'.repeat(64) })) } }, 100, SEED);
  expect(lines(state, -1, 0).slice(0, 4)).toEqual([
    'Short of Water (0% speed)', 'Needs 1 Water, 0.5 Waste, 1 Power per s.', 'Makes 0.25 Scrap per s.',
    'Grid power per s: supply 2.0, demand 1.0, up to 2.0 if everything runs.',
  ]);
  expect(lines(state, 1, 0)).toEqual(expect.arrayContaining([
    'Gives 1.0 of 2.0 Power per s, as much as its grid needs.', 'Makes 2 Power per s.',
  ]));
  // A Focus has a ring of its own, so it needs no other (D43).
  expect(lines(state, 6, 2)).toEqual(expect.arrayContaining([
    'Makes 2 Power per s.', 'Serves every building within 2 hexes, on land you have explored. Rings that can meet join by wire.',
  ]));
  const quiet = tick(factory([['focus', 1, 0]], []), 100, SEED);
  expect(lines(quiet, 1, 0)[0]).toBe('Ready: nothing on its grid needs its power right now.');
  for (const s of [lines(state, 6, 2), lines(quiet, 1, 0)]) expect(s.join(' ')).not.toMatch(/% speed|No power/);
  expect(lines(state, 0, 0)).toContain('Its grid: 1 Power Pylon, 1 Crystal Focus, 2 other buildings.');
  expect(lines(state, 6, -1)).toEqual(expect.arrayContaining([
    'No power reaches it (0% speed)', 'A Vent Clamp on a heat vent gives power to 2 hexes around it. A Power Pylon carries it on.',
  ]));
});

test('a shortage shows in the stock bar and beside the full rates, and is no waste jam', () => {
  const lines = (state: SimState, q: number, r: number) => describePanel(state, at(q, r)).view!.lines;
  const calm = tick(lit(factory([['pump', 0, 0]], [])), 100, SEED);
  expect(stockItems(calm).at(-1)).toEqual({ label: 'Power', value: '2.0 / 1.0 needed', wide: true });
  const state = tick(lit(factory([
    ['pump', 0, 0], ['recycler', -1, 0, { slag: 10, water: 10 }], ['pump', 1, 0], ['smelter', 0, 1, { scrap: 20, slag: 30 }],
  ], [])), 100, SEED);
  expect(stockItems(state).at(-1)).toEqual({ label: '⚠ Power', value: '2.0 / 3.3 needed: 60%', warns: true, wide: true });
  expect(lines(state, -1, 0).slice(0, 6)).toEqual([
    'Slowed by a power shortage (60% speed)', 'Full rate → rate now, per s:',
    'Needs 1 → 0.6 Water, 0.5 → 0.3 Waste, 1 → 0.6 Power.', 'Makes 0.25 → 0.15 Scrap.',
    'Grid power per s: supply 2.0, demand 3.3, up to 4.5 if everything runs.',
    '⚠ Power shortage: 1.3 missing, so every user on this grid runs at 60% of what it could.',
  ]);
  // The Grinder has both troubles, and says them apart: the jam is its state, the shortage a line of its own.
  expect(lines(state, 0, 1)[0]).toBe('Waste is full (12% speed)');
  expect(lines(state, 0, 1)).toContain('With enough power it would run at 20%, because its waste is jammed too.');
  expect(lines(state, 0, 1).join(' ')).toMatch(/Power shortage.*Venting/);
  // With power to spare only the jam is left.
  const jam = tick(lit(factory([['smelter', 0, 1, { scrap: 20, slag: 30 }]], [])), 100, SEED);
  expect(lines(jam, 0, 1)[0]).toBe('Waste is full (20% speed)');
  expect(lines(jam, 0, 1).join(' ')).not.toMatch(/shortage|→/);
  expect(lines(state, -1, 0).join(' ')).not.toMatch(/Venting/);
});

test('placing a power user says what the grid can give, before anything is paid', () => {
  const start = lit(opened(SEED));
  const placing = (kind: 'extractor' | 'smelter' | 'yard', q: number, r: number): Mode => ({ type: 'place', kind, hex: { q, r }, facing: 0, connect: true });
  const powerLines = (state: SimState, mode: Mode & { type: 'place' }) =>
    describePanel(state, { ...at(mode.hex.q, mode.hex.r), mode }).view!.lines.filter((l) => /[Pp]ower/.test(l));
  const lines = (state: SimState, mode: Mode) => (mode.type === 'place' ? powerLines(state, mode) : []);
  expect(lines(start, placing('extractor', 1, 0))).toEqual(['Uses 1.0 Power per s. This grid then has 2.0 for up to 1.0.']);
  // What is ordered counts, although it does not stand yet.
  const ordered = press(start, at(1, 0), 'Salvage Extractor');
  expect(lines(ordered, placing('smelter', 0, 0))).toEqual(['Uses 1.5 Power per s. This grid then has 2.0 for up to 2.5: 80% speed for all when busy.']);
  expect(lines(start, placing('smelter', -1, -1))).toEqual(['No power reaches this hex yet. You can build here anyway: it stands idle until power reaches it.']);
  expect(lines(start, placing('yard', -1, -1))).toEqual([]);
  // The rings show for what uses power only.
  expect([placing('smelter', 0, 0), placing('yard', 0, 0), null].map((m) => seeksPower(start, m))).toEqual([true, false, false]);
});

test('a building out of reach is a warning of its own in the stock bar', () => {
  const s = tick(lit(factory([['extractor', 1, 0], ['smelter', -1, -1, { scrap: 20 }]], [])), 100, SEED);
  expect(stockItems(s).at(-1)).toEqual({ label: '⚠ Power', value: '2.0 / 1.0 needed, 1 out of reach', warns: true, wide: true });
  expect(describePanel(s, at(-1, -1)).view!.lines[0]).toBe('No power reaches it (0% speed)');
});

test('a building that uses power before there is any grid is a warning, not an error (D48)', () => {
  const s = tick(factory([['extractor', 1, 0], ['smelter', -1, 0]], []), 100, SEED);
  expect(stockItems(s).at(-1)).toEqual({ label: '⚠ Power', value: 'none, 2 out of reach', warns: true, wide: true });
});

test('every older save shows its stock, Jobs and "New game…" from the first moment on', () => {
  const fixtures = new URL('../../../packages/sim/test/fixtures/', import.meta.url);
  const files = readdirSync(fixtures).filter((f) => /^save-v\d+\.json$/.test(f));
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) {
    let { state, seed } = deserialize(readFileSync(new URL(file, fixtures), 'utf8'));
    for (let i = 0; i < 50; i++) {
      expect(stockItems(state).length, file).toBeGreaterThan(0);
      const { actions } = describePanel(state, { ...NO_FOCUS, jobs: true }).view!;
      expect(actions.at(-1)!.label, file).toBe('New game…');
      state = tick(state, 100, seed);
    }
  }
});

test('the stock bar shows the tightest grid, and a grid without supply reads as stopped', () => {
  const s = tick(factory([['focus', 1, 0], ['pump', 0, 0], ['pylon', 8, 0], ['pump', 8, 1]], []), 100, SEED);
  expect(stockItems(s).at(-1)).toMatchObject({ value: '0.0 / 1.0 needed: 0%', warns: true });
  const pump = s.structures.find((x) => x.hex.q === 8 && x.kind === 'pump')!;
  expect(pump).toMatchObject({ status: 'short-power', speed: 0 });
});

test('claim mode offers the frontier, and a tap there claims', () => {
  const start = opened(SEED);
  const state: SimState = { ...start, expansion: { claims: 0, bankedEu: 100 * UNIT } };
  const mode = { type: 'claim' } as const;
  expect(modeTargets(state, mode)).toHaveLength(18);
  expect(modeTargets(start, mode)).toHaveLength(18); // the price in red says why a tap does nothing
  expect(describePanel(state, { ...NO_FOCUS, mode }).view!.title).toBe('Claim land');
  expect(applyCommand(state, tapCommand(state, mode, { q: 2, r: 0 })!).ok).toBe(true);
  expect(applyCommand(state, tapCommand(state, mode, { q: 5, r: 0 })!).ok).toBe(false);
});

test('the stock bar shows spendable goods and the EU bank in whole units', () => {
  expect(stockItems(opened(SEED))).toEqual([
    { label: 'Scrap', value: '60' },
    { label: 'Components', value: '0' },
    { label: 'EU', value: '0' },
  ]);
});

/** Runs until the robot has nothing left to do. */
const settle = (state: SimState): SimState => {
  for (let i = 0; i < 5000 && openJobs(state).length > 0; i++) state = tick(state, 100, SEED);
  return state;
};

const order = (state: SimState, command: Command): SimState => {
  const result = applyCommand(state, command);
  return result.ok ? result.state : expect.unreachable(result.reason);
};

// Corridor pieces (D42) and power that is never needed to build (D43)

test('a longer corridor is drawn tap by tap, shows as a ghost, and ends at a building', () => {
  const start = factory([['extractor', 1, 0], ['smelter', -1, 0]], []);
  const state = { ...start, structures: start.structures.map((s) => (s.id === 2 ? { ...s, facing: outTo(4) } : s.id === 3 ? { ...s, facing: inFrom(5) } : s)) };
  let mode: Mode = { type: 'link', from: 2 };
  const tap = (q: number, r: number) => {
    const done = tapMode(state, mode, { q, r });
    if (done.type === 'mode') mode = done.mode;
    return done;
  };
  // Hexes that do not touch are refused, and the drawing stays.
  expect(tap(-2, 2)).toEqual({ type: 'refused', reason: 'Each piece must touch the one before it' });
  tap(0, 1);
  expect(modeTargets(state, mode)).toEqual(expect.arrayContaining([{ q: -1, r: 1 }]));
  // A sharp turn beside the building is neither offered nor taken (D64).
  expect(modeTargets(state, mode)).not.toContainEqual({ q: 0, r: 0 });
  expect(tap(0, 0)).toMatchObject({ type: 'refused' });
  tap(-1, 1);
  const focus = { ...at(1, 0), mode };
  expect(shownState(state, focus).jobs).toMatchObject([
    { type: 'lay', hex: { q: 0, r: 1 }, staged: true }, { type: 'lay', hex: { q: -1, r: 1 }, staged: true },
  ]);
  const { view } = describePanel(state, focus);
  expect(view!.lines[1]).toBe('2 pieces so far. Drag on from the last piece, or click a building to finish. A click on the last piece takes it back.');
  expect(view!.actions.map((a) => a.label)).toEqual(['Build as it is', 'Undo the last piece']);
  // The last piece again takes it back, and the start clears all.
  expect(tap(-1, 1)).toMatchObject({ mode: { hexes: [{ q: 0, r: 1 }] } });
  expect(tap(1, 0)).toMatchObject({ mode: { hexes: [] } });
  tap(0, 1);
  tap(-1, 1);
  const end = tap(-1, 0);
  const built = settle(order(state, end.type === 'command' ? end.command : expect.unreachable()));
  expect(built.corridors).toMatchObject([{ from: 2, to: 3, pieces: { length: 2 } }]);
  expect(describePanel(built, at(1, 0)).view!.actions.find((a) => a.label.startsWith('Unlink')))
    .toMatchObject({ label: 'Unlink → Grinder (-1,0)', detail: 'Stops this flow and takes away its 2 pieces' });
});

test('an unfinished corridor says where it is open, at the piece and at its building, and can go on', () => {
  const start = factory([['extractor', 1, 0], ['smelter', -1, 0]], []);
  const state = settle(order({ ...start, structures: start.structures.map((s) => (s.id === 2 ? { ...s, facing: outTo(4) } : s.id === 3 ? { ...s, facing: inFrom(5) } : s)) }, {
    type: 'line', from: 2, hexes: [{ q: 0, r: 1 }], end: null, channel: 'solids',
  }));
  const open = 'Open at (0,1): nothing fits its OUT side, South-west.';
  const { title, lines, actions } = describePanel(state, at(0, 1)).view!;
  expect(title).toBe('Corridor (0,1)');
  expect(lines).toEqual(['Straight. Takes in: North-east. Gives out: South-west.', 'Carries: Solids.', `⚠ It carries nothing yet. ${open}`]);
  expect(actions.slice(0, 5).map((a) => a.label)).toEqual(['Continue from here…', 'Rotate', 'Shape', 'Carries Solids', 'Junction here']);
  expect(describePanel(state, at(1, 0)).view!.lines).toContain(`→ Unfinished corridor, 1 piece. ${open}`);
  const { intents, view } = describePanel(state, at(0, 1));
  const go = intents.get(view!.actions[0]!.id)!;
  const mode = go.type === 'mode' ? go.mode : expect.unreachable();
  const next = tapMode(state, mode, { q: -1, r: 1 });
  const end = next.type === 'mode' ? tapMode(state, next.mode, { q: -1, r: 0 }) : expect.unreachable();
  const done = settle(order(state, end.type === 'command' ? end.command : expect.unreachable()));
  expect(done.corridors).toMatchObject([{ from: 2, to: 3, pieces: { length: 2 } }]);
  expect(describePanel(done, at(-1, 1)).view!.lines[2]).toBe('Piece 2 of 2, counted the way goods go.');
});

test('a single piece shows as a ghost that joins what is around it, and can be turned and bent', () => {
  const state = factory([['extractor', 1, 0], ['smelter', -1, 0]], []);
  const { view, intents } = describePanel(state, at(0, 0));
  const start = intents.get(view!.actions.find((a) => a.label === 'Corridor piece')!.id)!;
  const mode = start.type === 'mode' ? start.mode : expect.unreachable();
  const focus = { ...at(0, 0), mode };
  expect(describePanel(state, focus).view!.actions.map((a) => a.label)).toEqual(['Build', 'Rotate', 'Shape', 'Carries Solids']);
  expect(shownState(state, focus).jobs).toMatchObject([{ type: 'lay', staged: true }]);
  // It fits as suggested.
  expect(settle(press(state, focus, 'Build')).corridors).toHaveLength(1);
  expect(tapMode(state, mode, { q: 0, r: 1 })).toMatchObject({ type: 'mode', mode: { type: 'piece', hex: { q: 0, r: 1 } } });
});

test('building never needs power: the button says that it waits, and a clamp never waits', () => {
  const start = opened(SEED);
  const wide: SimState = {
    ...start, techs: ['power-network'], expansion: { claims: 5, bankedEu: 0 },
    structures: start.structures.map((s) => ({ ...s, stock: { scrap: 60 * UNIT, metal: 60 * UNIT } })),
    map: { ...start.map, chunks: start.map.chunks.map((c) => ({ ...c, seen: '1'.repeat(64), claimed: '1'.repeat(64) })) },
  };
  const button = (label: string, state = wide) => describePanel(state, at(-2, 3)).view!.actions.find((a) => a.label === label)!;
  expect(button('Grinder')).toMatchObject({ enabled: true, detail: expect.stringMatching(/stands idle until power reaches it$/) });
  expect(button('Vent Clamp', withSource(wide, { q: -2, r: 3 }, 'shelf'))).toMatchObject({ enabled: true, detail: expect.stringMatching(/^40 Scrap, 4.0 s. Takes/) });
  expect(button('Storage Yard').detail).not.toMatch(/power/);
});

test('a supply depot shows its slots as cells, its sides, and one link button per channel', () => {
  const start = opened(SEED);
  const hub = newStructure(50, 'hub', { q: 0, r: 0 }, { scrap: 70, slag: 10 });
  const state = { ...start, nextId: 60, structures: [...start.structures, hub] };
  const view = describePanel(state, at(0, 0)).view!;
  expect(view.title).toBe('Supply Depot');
  expect(view.cells).toEqual([
    { label: 'Scrap', value: '50/50', fill: 1 }, { label: 'Scrap', value: '20/50', fill: 0.4 },
    { label: 'Waste', value: '10/50', fill: 0.2 },
    ...Array(3).fill({ label: 'Empty', value: '', fill: 0 }),
  ]);
  expect(view.lines).toContain('Each slot holds one good: 50 Scrap, 100 Components or 50 Waste. 3 slots free.');
  expect(view.lines).toContain(AUTO_LINE);
  expect(view.lines).toContain('To remove it, empty it first: 10.0 Waste left.');
  expect(view.actions).toMatchObject([
    { label: 'Link goods to…', enabled: true }, { label: 'Link Waste to…', enabled: true },
    { label: 'Set sides…', enabled: true }, { label: 'Allow build pickup: on', enabled: true },
    { label: 'Load 70 Scrap', enabled: true, detail: 'The robot walks there' },
    { label: 'Move Supply Depot', enabled: false, detail: 'Must be empty first. Still holds 70 Scrap' },
    { label: 'Remove Supply Depot', enabled: false }, { label: 'Robot', detail: 'Cargo: 0/4 slots' }, { label: 'Copy this block' },
  ]);
  // Waste in it is not something to spend.
  expect(stockItems(state).map((i) => i.label)).toEqual(['Scrap', 'Components', 'EU']);
  // A yard shows its four slots the same way, and other buildings have none (D48).
  expect(describePanel(state, at(0, -1)).view!.cells!.map((c) => c.value)).toEqual(['50/50', '10/50', '', '']);
  expect(describePanel(factory([['smelter', 0, 0]], []), at(0, 0)).view!.cells).toEqual([]);
});

test('a link mode for one channel offers only buildings that take it, and orders that channel', () => {
  const start = opened(SEED);
  const add = (id: number, kind: 'hub' | 'smelter' | 'processor', q: number, r: number) => newStructure(id, kind, { q, r });
  const state = { ...start, nextId: 60, structures: [...start.structures, { ...add(50, 'smelter', -1, 0), facing: inFrom(2) }, add(51, 'hub', 0, 0), add(52, 'processor', -1, 1)] };
  expect(labels(state, at(-1, 0)).slice(0, 2)).toEqual([['Link Components to…', true], ['Link Waste to…', true]]);
  const waste = { type: 'link', from: 50, channel: 'waste' } as const;
  expect(modeTargets(state, waste)).toEqual(expect.arrayContaining([{ q: 0, r: 0 }, { q: -1, r: 1 }]));
  expect(modeTargets(state, waste)).toHaveLength(2);
  expect(tapCommand(state, waste, { q: 0, r: 0 })).toEqual({ type: 'link', from: 50, to: 51, channel: 'waste' });
});

test('beside a supply depot, the corridor for waste is told apart from the one for goods', () => {
  const start = opened(SEED);
  const corridor = { from: 50, to: 51, tier: 0, flow: 0, moved: {}, status: 'idle', pieces: [] } as const;
  const state: SimState = {
    ...start, nextId: 60,
    structures: [...start.structures, newStructure(50, 'smelter', { q: -1, r: 0 }), newStructure(51, 'hub', { q: 0, r: 0 })],
    corridors: [{ ...corridor, id: 52, channel: 'solids' }, { ...corridor, id: 53, channel: 'waste' }],
  };
  const unlinks = (focus: Focus) => labels(state, focus).map(([label]) => label).filter((l) => String(l).startsWith('Unlink'));
  expect(unlinks(at(0, 0))).toEqual(['Unlink ← Grinder (-1,0)', 'Unlink ← Grinder (-1,0), Waste']);
  expect(unlinks(at(-1, 0))).toEqual(['Unlink → Supply Depot (0,0)', 'Unlink → Supply Depot (0,0), Waste']);
});

test('a supply depot offers a corridor for waste only while it holds some', () => {
  const start = opened(SEED);
  const button = (state: SimState) =>
    describePanel(state, at(0, 0)).view!.actions.find((a) => a.label === 'Link Waste to…');
  const holding = (units: { slag?: number; scrap?: number }): SimState =>
    ({ ...start, nextId: 60, structures: [...start.structures, newStructure(50, 'hub', { q: 0, r: 0 }, units)] });
  expect(button(holding({ scrap: 10 }))).toMatchObject({ enabled: false, detail: 'Holds no Waste' });
  expect(button(holding({ slag: 1 }))).toMatchObject({ enabled: true, detail: 'Or drag from the building' });
  // A Grinder makes waste, so it can be linked before there is any.
  const grinder = { ...start, nextId: 60, structures: [...start.structures, newStructure(50, 'smelter', { q: 0, r: 0 })] };
  expect(button(grinder)).toMatchObject({ enabled: true });
});

// Placing a building with its corridors (D36), rotation (D33) and sides (D35)

/** The mode that a button opens. */
const open = (state: SimState, focus: Focus, label: string): Focus => {
  const { view, intents } = describePanel(state, focus);
  const intent = intents.get(view!.actions.find((a) => a.label.startsWith(label))!.id)!;
  return intent.type === 'mode' ? { ...focus, mode: intent.mode } : expect.unreachable();
};

test('placing shows the ghost, its corridors and only its own price, and nothing is paid before Build', () => {
  const start = opened(SEED);
  let focus = open(start, at(0, 0), 'Grinder');
  const view = describePanel(start, focus).view!;
  expect(view.title).toBe('Place Grinder');
  expect(view.lines[0]).toBe('Takes 30 Scrap from Storage Yard (0,-1).');
  expect(view.lines[1]).toMatch(/^← Storage Yard .*: Scrap$/);
  expect(view.actions.map((a) => [a.label, a.detail])).toEqual([
    ['Build', '30 Scrap'], ['Rotate', 'Turns by one side'], ['Auto-connect: on', 'Click to switch off'],
  ]);
  const ghost = shownState(start, focus);
  expect(ghost.jobs.map((j) => [j.type, j.staged])).toEqual([['build', true], ['link', true]]);
  expect(start.jobs).toEqual([]);
  expect(press(start, focus, 'Build').jobs.map((j) => j.type)).toEqual(['build', 'link']);

  // Turned until its OUT sides face the yard: skipped, with the reason and without a charge.
  for (let i = 0; i < 3; i++) focus = open(start, focus, 'Rotate');
  const turned = describePanel(start, focus).view!;
  expect(turned.lines[1]).toMatch(/^Not connected: Storage Yard .* side of Grinder \(0,0\) is OUT\. Rotate it first\.$/);
  expect(turned.actions[0]!.detail).toBe('30 Scrap');
  expect(shownState(start, focus).jobs).toHaveLength(1);

  // Without corridors the way it stands does not matter.
  for (let i = 0; i < 3; i++) focus = open(start, focus, 'Rotate');
  focus = open(start, focus, 'Auto-connect');
  expect(describePanel(start, focus).view!.actions[0]!.detail).toBe('30 Scrap');
  expect(press(start, focus, 'Build').jobs).toHaveLength(1);
});

test('a ghost on a hex where it cannot stand says why and cannot be ordered', () => {
  const state = opened(SEED);
  const mode: Mode = { type: 'place', kind: 'smelter', hex: { q: 0, r: -1 }, facing: 0, connect: true };
  const { view } = describePanel(state, { ...at(0, -1), mode });
  expect(view!.actions[0]).toMatchObject({ label: 'Build', enabled: false });
  expect(view!.lines[0]).toBe(`${view!.actions[0]!.detail}.`);
  expect(shownState(state, { ...at(0, -1), mode })).toBe(state);
});

test('Rotate shows a turn first, with what stays, joins and drops, and only a click on the building turns it (D61)', () => {
  const linked = factory([['yard', 0, 0, { scrap: 50 }], ['smelter', -1, 0]], []);
  const [yard, smelter] = [buildingAt(linked, { q: 0, r: 0 })!.id, buildingAt(linked, { q: -1, r: 0 })!.id];
  const corridor = { id: 90, from: yard, to: smelter, tier: 0, flow: 0, moved: {}, status: 'idle', channel: 'solids', pieces: [] } as const;
  const state: SimState = {
    ...linked, nextId: 100, corridors: [corridor],
    structures: linked.structures.map((s) => (s.id === yard ? { ...s, stores: 'scrap' as const } : s)),
  };
  const view = (focus: Focus) => describePanel(state, focus).view!;
  expect(view(at(-1, 0)).lines).toContain('Takes in: South-east, North-east, North.');
  expect(view(at(-1, 0)).actions.find((a) => a.label === 'Rotate')).toMatchObject({ enabled: true, detail: 'Shows it first. 1 stays, 1 joins' });

  const once = open(state, at(-1, 0), 'Rotate');
  expect(once.mode).toEqual({ type: 'turn', structure: smelter, facing: inFrom(5) });
  expect(view(once).title).toBe('Turn Grinder');
  expect(view(once).lines).toContain('Stays ← Storage Yard (0,0), Solids');
  // The other yard of the base lies on a side that takes in now.
  expect(view(once).lines).toContain('+ Joins ← Storage Yard (0,-1), Solids');
  expect(shownState(state, once).corridors).toMatchObject([{ to: smelter, from: yard }, { to: smelter, from: 1 }]);
  expect(modeTargets(state, once.mode!)).toEqual([]);
  // A click elsewhere leaves it as it is, and one on the building turns it.
  expect(tapMode(state, once.mode!, { q: 0, r: 0 })).toEqual({ type: 'none' });
  expect(tapMode(state, once.mode!, { q: -1, r: 0 })).toEqual({ type: 'command', command: { type: 'rotate', structure: smelter, facing: inFrom(5) } });

  // All the way round nothing changes, and there is nothing to confirm.
  let focus = once;
  for (let i = 0; i < 2; i++) focus = open(state, focus, 'Rotate');
  expect(view(focus).lines).toContain('✕ Detaches ← Storage Yard (0,0), Solids');
  for (let i = 0; i < 3; i++) focus = open(state, focus, 'Rotate');
  expect(view(focus).actions[0]).toMatchObject({ label: 'Turn it', enabled: false, detail: 'It stands that way already' });
  expect(tapMode(state, focus.mode!, { q: -1, r: 0 })).toEqual({ type: 'none' });
});

test('a laid corridor stops a turn until the player agrees to disconnect it (Q2-B, D62)', () => {
  const start = factory([['extractor', 1, 0], ['smelter', -1, 0]], []);
  const state = settle(order(start, { type: 'line', from: 2, hexes: [{ q: 0, r: 0 }], end: { q: -1, r: 0 }, channel: 'solids' }));
  const turn = open(state, at(1, 0), 'Rotate');
  const { view } = describePanel(state, turn);
  expect(view!.lines[0]).toMatch(/^Blocked by a laid corridor\./);
  expect(view!.lines).toContain('⚠ Blocked by → Grinder (-1,0), Solids, 1 piece');
  // The map shows what would come of it, and a click there is refused with the reason of the sim.
  expect(shownState(state, turn).corridors).toEqual([]);
  const tap = tapMode(state, turn.mode!, { q: 1, r: 0 });
  expect(applyCommand(state, tap.type === 'command' ? tap.command : expect.unreachable())).toMatchObject({ ok: false, reason: expect.stringMatching(/^It would break/) });
  const cut = press(state, turn, 'Disconnect and turn');
  expect([cut.corridors, cut.pieces.length]).toEqual([[], 1]);
  // Back on its side, the line joins again.
  expect(order(cut, { type: 'rotate', structure: 2, facing: outTo(3) }).corridors).toHaveLength(1);
});

test('each side of storage steps through Auto, IN and OUT, and passes over what a corridor rules out', () => {
  const linked = factory([['yard', 0, 0], ['extractor', 1, 0]], []);
  const [yard, extractor] = [buildingAt(linked, { q: 0, r: 0 })!.id, buildingAt(linked, { q: 1, r: 0 })!.id];
  const corridor = { id: 90, from: extractor, to: yard, tier: 0, flow: 0, moved: {}, status: 'idle', channel: 'solids', pieces: [] } as const;
  let state: SimState = { ...linked, nextId: 100, corridors: [corridor] };
  const focus = open(state, at(0, 0), 'Set sides');
  expect(describePanel(state, focus).view!.title).toBe('Sides of Storage Yard');
  expect(labels(state, focus)).toEqual([
    ['South-east: Auto, now IN', true], ['North-east: Auto', true], ['North: Auto', true],
    ['North-west: Auto', true], ['South-west: Auto', true], ['South: Auto', true],
  ]);
  state = press(press(state, focus, 'South-east: Auto, now IN'), focus, 'North-west: Auto');
  state = press(state, focus, 'North-west: Forced IN');
  expect(describePanel(state, focus).view!.actions).toMatchObject([
    { label: 'South-east: Forced IN', detail: expect.stringMatching(/^Click for Auto\. Not OUT: .* would not fit its sides\. Unlink it first$/) },
    {}, {}, { label: 'North-west: Forced OUT', detail: 'Click for Auto' }, {}, {},
  ]);
  expect(describePanel(state, at(0, 0)).view!.lines).toContain('Forced: South-east IN. North-west OUT.');
});

test('an Extractor that gives somewhere offers no second link, and says where it gives', () => {
  const state = factory([['extractor', 1, 0], ['yard', 0, 0]], [[2, 3]]);
  const link = (s: SimState) => describePanel(s, at(1, 0)).view!.actions.find((a) => a.label === 'Link to…');
  expect(link(state)).toMatchObject({ enabled: false, detail: 'Salvage Extractor (1,0) gives to one building only, now Storage Yard (0,0)' });
  expect(link({ ...state, corridors: [] })).toMatchObject({ enabled: true, detail: 'Or drag from the building' });
  // One that is only planned can be opened outside planning too.
  const start = opened(SEED);
  const planned = applyCommand(start, { type: 'build', kind: 'extractor', hex: { q: 1, r: 0 }, staged: true });
  expect(link(planned.ok ? planned.state : expect.unreachable())).toMatchObject({ enabled: true });
});

test('before an order the panel names each source, and what a switch leaves out', () => {
  const start = opened(SEED);
  const state = {
    ...start, nextId: 3,
    structures: [
      { ...start.structures[0]!, stock: { scrap: 12 * UNIT, metal: 0 } }, newStructure(2, 'extractor', { q: 1, r: 0 }, { scrap: 9 }),
    ],
  };
  const placing = (s: SimState) => describePanel(s, open(s, at(0, 0), 'Storage Yard')).view!;
  expect(placing(state).lines[0]).toBe('Takes 12 Scrap from Storage Yard (0,-1), 8 Scrap from Salvage Extractor (1,0).');
  // The switch is on the building and in the job list, and counts for the whole type.
  const off = press(state, at(1, 0), 'Allow build pickup: on');
  expect(off.pickup).toEqual({ extractor: 'block' });
  const mode = open(state, at(0, 0), 'Storage Yard').mode;
  const refused = describePanel(off, { ...at(0, 0), mode }).view!;
  expect(refused.lines.slice(0, 2)).toEqual([
    'Takes 12 Scrap from Storage Yard (0,-1).', 'Not used: 9 Scrap in Salvage Extractor (build pickup is off).',
  ]);
  expect(refused.actions[0]).toMatchObject({
    enabled: false, detail: 'Costs 20 Scrap. Missing: 8 Scrap. Not used: 9 Scrap in Salvage Extractor (build pickup is off)',
  });
  expect(press(off, { ...NO_FOCUS, jobs: true }, 'Build pickup, Salvage Extractor: off').pickup).toEqual({ extractor: 'allow' });
});

test('starting a plan names the sources of all it starts, added up', () => {
  let state = opened(SEED);
  for (const r of [0, 1]) {
    const result = applyCommand(state, { type: 'build', kind: 'yard', hex: { q: -1, r }, staged: true });
    state = result.ok ? result.state : expect.unreachable();
  }
  expect(describePanel(state, { ...NO_FOCUS, jobs: true }).view!.lines).toContain('The plan takes 40 Scrap from Storage Yard (0,-1).');
});

test('the robot shows its slots, what is reserved for which order, and a button to unload each good (D50)', () => {
  const start = opened(SEED);
  const yard = newStructure(2, 'yard', { q: -1, r: 0 });
  let state: SimState = {
    ...start, nextId: 3, structures: [...start.structures, yard],
    bots: [{ ...start.bots[0]!, cargo: { scrap: 60 * UNIT, metal: 15 * UNIT } }],
  };
  const robot = { ...NO_FOCUS, cargo: true };
  expect(cargoCount(state)).toBe('3/4');
  expect(describePanel(state, robot).view).toMatchObject({
    title: 'Robot',
    cells: [{ label: 'Scrap', value: '50/50' }, { label: 'Scrap', value: '10/50' }, { label: 'Components', value: '15/100' }, { label: 'Empty' }],
    actions: [
      { label: 'Unload 60 Scrap into Storage Yard (0,-1)', enabled: true },
      { label: 'Unload 15 Components into Storage Yard (-1,0)', enabled: true },
      { label: 'Grind 5 Components by hand', enabled: true },
    ],
  });
  // The robot itself opens it, and storage has the same buttons.
  const hex = state.bots[0]!.hex;
  const there = describePanel(state, at(hex.q, hex.r));
  expect(there.intents.get(there.view!.actions[0]!.id)).toEqual({ type: 'show-cargo' });
  expect(labels(state, at(0, -1))).toEqual(expect.arrayContaining([['Unload 60 Scrap here', true], ['Unload 15 Components here', false]]));

  const ordered = applyCommand(state, { type: 'build', kind: 'processor', hex: { q: 0, r: 1 } });
  state = ordered.ok ? ordered.state : expect.unreachable();
  const shows = describePanel(state, robot).view!;
  expect(shows.cells[2]).toMatchObject({ label: 'Components', value: '15/100', note: '5 reserved' });
  expect(shows.lines).toContain('Reserved on the robot: 5 Components for Build Basic Waste Processor (0,1)');
  expect(shows.actions.map((a) => a.label)).toContain('Unload 10 Components into Storage Yard (-1,0)');
  // It is still shown while the robot carries it there.
  state = tick(state, 100, SEED);
  expect(state.bots[0]!.job).not.toBeNull();
  expect(describePanel(state, robot).view!.cells[2]).toMatchObject({ note: '5 reserved' });
  // Goods that wait elsewhere for an order are named, too.
  const far = applyCommand({ ...start, nextId: 3 }, { type: 'build', kind: 'yard', hex: { q: 0, r: 0 } });
  expect(describePanel(far.ok ? far.state : start, robot).view!.lines)
    .toContain('Reserved in storage: 20 Scrap from Storage Yard (0,-1) for Build Storage Yard (0,0)');
});

test('each building offers to load what it gives and to unload what it takes (D55)', () => {
  const start = opened(SEED);
  const add = (id: number, kind: StructureKind, q: number, r: number, stock = {}) => newStructure(id, kind, { q, r }, stock);
  const state: SimState = {
    ...start, nextId: 9, bots: [{ ...start.bots[0]!, cargo: { scrap: 30 * UNIT } }],
    structures: [...start.structures, add(2, 'smelter', -1, 0, { metal: 5 }), add(3, 'depot', 0, 0), add(4, 'extractor', 1, 0)],
  };
  const cargoButtons = (q: number, r: number, s = state) => describePanel(s, at(q, r)).view!.actions
    .filter((a) => /^(Load|Unload)/.test(a.label)).map((a) => [a.label, a.enabled, a.detail]);
  expect(cargoButtons(0, -1)).toEqual([
    ['Load 60 Scrap', true, 'The robot walks there'], ['Unload 30 Scrap here', true, 'The robot walks there'],
  ]);
  expect(cargoButtons(-1, 0)).toEqual([
    ['Load 5 Components', true, 'The robot walks there'],
    ['Unload 30 Scrap here', true, 'The robot walks there. What does not fit stays on the robot'],
  ]);
  expect(cargoButtons(0, 0)).toEqual([['Unload 30 Scrap here', true, 'The robot walks there. It becomes EU at once']]);
  expect(cargoButtons(1, 0)).toEqual([['Load Scrap', false, 'No Scrap here']]);
  const tight = { ...state, bots: [{ ...state.bots[0]!, cargo: { scrap: 180 * UNIT } }] };
  expect(cargoButtons(0, -1, tight)[0]).toEqual(['Load 20 Scrap', true, 'The robot walks there. No room for more']);
  const ordered = applyCommand(state, { type: 'load', structure: 1, resource: 'scrap' });
  const next = ordered.ok ? ordered.state : expect.unreachable();
  expect(cargoButtons(0, -1, next)[0]).toEqual(['Load Scrap', false, 'All Scrap here is set aside for orders']);
  expect(describePanel(next, { ...NO_FOCUS, cargo: true }).view!.lines)
    .toContain('Reserved in storage: 60 Scrap from Storage Yard (0,-1) for Load 60 Scrap from Storage Yard (0,-1)');
});

test('without storage the unload buttons say why, each with an id of its own', () => {
  const start = createInitialState(SEED);
  const state: SimState = { ...start, bots: [{ ...start.bots[0]!, cargo: { scrap: 20 * UNIT, metal: 5 * UNIT } }] };
  const { actions } = describePanel(state, { ...NO_FOCUS, cargo: true }).view!;
  expect(actions[1]).toMatchObject({ label: 'Unload 5 Components into storage', enabled: false, detail: 'No storage in reach has room for Components' });
  expect(new Set(actions.map((a) => a.id)).size).toBe(actions.length);
});

test('a job whose source is gone says "Source unavailable" and what it needs', () => {
  const start = opened(SEED);
  const ordered = press({ ...start, structures: [...start.structures, newStructure(2, 'yard', { q: -1, r: 0 })], nextId: 3 }, at(0, 0), 'Storage Yard');
  const blocked = applyCommand(ordered, { type: 'pickup', kind: 'yard', mode: 'block' });
  const gone = applyCommand(blocked.ok ? blocked.state : ordered, { type: 'remove', structure: 1 });
  const lines = describePanel(gone.ok ? gone.state : ordered, { ...NO_FOCUS, jobs: true }).view!.lines;
  expect(lines).toContain('1. Build Storage Yard (0,0): Source unavailable. Needs 20 Scrap that it can fetch');
});

test('a new game leads to the first power, then to storage, one step at a time', () => {
  let state = createInitialState(SEED);
  const wait = (s: SimState, ticks: number) => {
    for (let i = 0; i < ticks; i++) s = tick(s, 100, SEED);
    return s;
  };
  const jobs = { ...NO_FOCUS, jobs: true };
  expect(stockItems(state)).toContainEqual({ label: 'EU', value: '0' });
  // The first vent lies on the player's own land (D59).
  const vent = { q: 0, r: -1 };
  const spot = at(vent.q, vent.r);
  const name = 'Fumarole at (0,-1)';
  expect(openingHint(state)).toBe(`Gather 40 Scrap by hand on a Scrap Field, then build a Vent Clamp on the ${name}: it gives the first power.`);
  expect(describePanel(state, spot).view!.lines).toContain(openingHint(state));
  for (let i = 0; i < 2; i++) state = wait(press(state, at(1, 0), 'Gather 20 Scrap by hand'), 300);
  expect(describePanel(state, jobs).view!.lines).toContain(
    'The robot holds 40 Scrap, in 1 of 4 slots. Orders can use it. See Cargo.');
  expect(openingHint(state)).toBe(`There is enough for a Vent Clamp. Build it on the ${name}: it gives the first power.`);
  const tapped = settle(press(state, spot, 'Vent Clamp'));
  expect(discoveryNote(state, tapped)).toBe('Discovered: Power Network. You can now build: Power Pylon.');
  expect(describePanel(tapped, spot).view!.lines).toEqual(expect.arrayContaining(['Makes 2 Power per s.']));
  state = tapped;
  // Its ring reaches all of the first land, so storage is next.
  expect(openingHint(state)).toBe('No storage yet. Gather 20 Scrap by hand on a Scrap Field, then build a Storage Yard.');
  state = wait(press(state, at(1, 0), 'Gather 20 Scrap by hand'), 300);
  state = press(state, at(0, 0), 'Storage Yard');
  expect(openingHint(state)).toBeUndefined();
});

test('without a vent on the land, the hint leads to the next one', () => {
  const start = opened(SEED);
  expect(openingHint(start)).toMatch(/^Nothing runs without power, and power comes from heat vents/);
  const seen = withSource(start, { q: 2, r: 0 }, 'seep');
  expect(openingHint(seen)).toBe('The robot found a Hot Seep at (2,0). Claim the land up to it, then build a Vent Clamp on it for the first power.');
});

test('a tap that reaches no Scrap Field leads to a pylon first', () => {
  const start = createInitialState(SEED);
  const holding = (metal: number): SimState => ({
    ...start, techs: ['power-network'], bots: [{ ...start.bots[0]!, cargo: { metal: metal * UNIT } }],
    structures: [{ ...newStructure(1, 'clamp', { q: 5, r: 0 }), source: 'seep' }],
  });
  expect(openingHint(holding(0))).toBe('No power reaches your Scrap Fields yet. A Power Pylon carries it on. Grind 5 Components from Scrap by hand for one.');
  expect(openingHint(holding(5))).toBe('No power reaches your Scrap Fields yet. A Power Pylon carries it on, and there is enough to build one.');
});

test('a seam glows through the fog and says what it gives, and nothing else about its hex (D58)', () => {
  const state = seamed({ ...opened(SEED), techs: [] }, { q: 5, r: 0 });
  const view = (s: SimState) => describePanel(s, at(5, 0)).view!;
  expect(view(state)).toMatchObject({ title: 'Crystal Seam, unexplored (5,0)', lines: ['Its glow shows through the fog.', 'A Crystal Focus here gives up to 2.0 Power per s.'] });
  expect(view({ ...state, techs: [] }).lines[1]).toBe('A Crystal Focus here gives up to 2.0 Power per s. Research Crystal Harness first.');
  // A vent there stays a secret.
  expect(view(withSource(state, { q: 5, r: 0 }, 'fumarole')).title).toBe('Unexplored (5,0)');
});

const wait = (s: SimState, ticks: number) => {
  for (let i = 0; i < ticks; i++) s = tick(s, 100, SEED);
  return s;
};

test('research has a panel of its own, needs a Studio, and shows how far it is (D53, D54)', () => {
  const start = opened(SEED);
  const before: SimState = {
    ...start, nextId: 3, structures: [...start.structures, newStructure(2, 'processor', { q: 0, r: 0 })],
  };
  const open = { ...NO_FOCUS, research: true };
  const lines = (s: SimState, focus: Focus = open) => describePanel(s, focus).view!.lines;
  const offers = (s: SimState, focus: Focus = open) =>
    describePanel(s, focus).view!.actions.filter((a) => /^(Research|Pause) /.test(a.label)).map((a) => [a.label, a.enabled]);
  const [channel, waste, basalt, crystal] = ['Research Logistic Channel: 40 Components', 'Research Waste Relief: 60 Components', 'Research Basalt Extractor: 80 Components', 'Research Crystal Harness: 100 Components'];
  expect(offers(before)).toEqual([[channel, false], [waste, false], [basalt, false], [crystal, false]]);
  expect(lines(before)).toEqual(['Research opens once a Research Studio stands. It uses up Components from a corridor, and needs power.']);
  expect(describePanel(before, open).view!.actions[0]!.detail).toBe('Unlocks the Junction, which joins and splits corridors. Corridors can be upgraded to Belt, then to Trunk. Build a Research Studio first');

  const state: SimState = {
    ...before, nextId: 5,
    structures: [...before.structures, newStructure(3, 'studio', { q: -1, r: 0 }, { metal: 20 }), newStructure(4, 'focus', { q: -1, r: 1 })],
  };
  for (const focus of [open, at(-1, 0)]) {
    expect(offers(state, focus)).toEqual([[channel, true], [waste, true], [basalt, true], [crystal, true]]);
    expect(lines(state, focus)).toContain('Pick what the Research Studio should work on.');
  }
  for (const focus of [at(0, 0), at(0, -1), { ...NO_FOCUS, jobs: true }]) expect(offers(state, focus)).toEqual([]);

  const some = wait(press(state, open, waste!), 50);
  expect(lines(some)).toEqual(['Researching Waste Relief: 5.0 of 60 Components used.', 'Research Studio (-1,0): Running (100% speed)']);
  expect(lines(some, at(-1, 0))).toEqual(expect.arrayContaining(['Needs 1 Components, 1 Power per s.', 'Components: 15.0 / 20']));
  expect(offers(some)).toEqual([[channel, true], ['Pause Waste Relief', true], [basalt, true], [crystal, true]]);
  const paused = wait(press(some, open, 'Pause Waste Relief'), 10);
  expect(offers(paused)).toEqual([[channel, true], [waste, true], [basalt, true], [crystal, true]]);
  expect(describePanel(paused, open).view!.actions[1]!.detail).toMatch(/^5\.0 used so far\. Basic Waste/);
  expect(lines(paused, at(-1, 0))[0]).toBe('Waits for a technology to research (0% speed)');
  // What it holds runs out, and nothing brings more.
  expect(lines(wait(some, 300))[1]).toBe('Research Studio (-1,0): Short of Components (0% speed)');

  const fed = { ...some, research: { active: 'waste-relief' as const, progress: { 'waste-relief': 59_900_000 } } };
  const done = wait(fed, 1);
  expect(discoveryNote(fed, done)).toMatch(/^Researched: Waste Relief\. Basic Waste Processors clear twice/);
  expect(offers(done)).toEqual([[channel, true], [basalt, true], [crystal, true]]);
  expect(lines(done)[1]).toMatch(/^Researched: Waste Relief\./);
  expect(lines(state, at(0, 0))).toContain('Needs 1.5 Waste, 0.5 Power per s.');
  expect(lines(done, at(0, 0))).toContain('Needs 3 Waste, 0.5 Power per s.');
});

test('a piece offers a Junction, which then says what goes through it and gives only that on (D63)', () => {
  const start = factory([['yard', -2, 0], ['yard', 2, 0], ['hub', 0, -2]], []);
  const state = settle(order({
    ...start, techs: ['power-network', 'logistic-channel'],
    structures: start.structures.map((s) => (s.id === 2 ? { ...s, stock: { ...s.stock, scrap: 100_000_000 }, stores: 'scrap' as const }
      : s.id === 4 ? { ...s, stock: { ...s.stock, metal: 9_000_000 } } : s)),
  }, { type: 'line', from: 2, hexes: [{ q: -1, r: 0 }, { q: 0, r: 0 }, { q: 1, r: 0 }], end: { q: 2, r: 0 }, channel: 'solids' }));
  expect(describePanel({ ...state, techs: [] }, at(0, 0)).view!.actions.find((a) => a.label === 'Junction here'))
    .toMatchObject({ enabled: false, detail: 'Research Logistic Channel first' });
  const built = wait(settle(press(state, at(0, 0), 'Junction here')), 50);
  const { title, lines, actions } = describePanel(built, at(0, 0)).view!;
  expect(title).toBe('Junction');
  expect(lines).toContain('Carries: Solids. In: 1 corridor, 1.5 per s. Out: 1 corridor, 1.5 per s.');
  expect(lines.join()).not.toContain('stores only');
  expect(actions.filter((a) => a.label.startsWith('Link ')).map((a) => a.label)).toEqual(['Link to…']);
});
