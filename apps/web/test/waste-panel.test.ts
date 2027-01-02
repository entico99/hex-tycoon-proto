import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { progressOf } from '@hex/render';
import { distance, TILE, wasteland as w } from '@hex/sim';
import { describe, expect, test } from 'vitest';
import { LINE_ICONS, WASTE_ART } from '../src/waste-art.ts';
import { buildPanel, closesPanel, costPanel, dragTo, goalOf, goalPanel, gripOf, isOpenGround, jobText, menuPanel, pasteOrder, pinsOf, placeInTree, researchPanel, rockyPanel, slotsOf, stepOf, stepPanel, tilePanel, toolsOf, treePanel, turnOf, waitText, type View } from '../src/waste-panel.ts';

const view: View = { chosen: null, picked: null, placing: null, points: [], grip: null, isPlan: false, marked: [], facing: 0, menu: null, route: null, copied: null, isRestarting: false, isTree: false };
const start = w.newGame(1);
const find = (kind: w.FindKind) => w.landOf(1).finds.find((f) => f.kind === kind && w.isOnLand(f.hex))!.hex;
const kiln: w.Building = { id: 1, kind: 'kiln', hex: { q: 0, r: 1 }, stock: {}, recipe: 'brick', workedMs: 0, heat: 0 };

test('every picture is there', () => {
  const files = [...Object.values(LINE_ICONS), WASTE_ART.clay, WASTE_ART.spire, WASTE_ART.shell, ...WASTE_ART.robots.flatMap(({ sprite, walk }) => [sprite.src, walk!.src]), ...Object.values(WASTE_ART.finds).flat(), ...Object.values(WASTE_ART.goods),
    ...Object.values(WASTE_ART.buildings).flatMap(({ src, glow, part }) => [src, glow, part].filter((f) => f !== undefined))];
  expect(files.filter((f) => !existsSync(join(import.meta.dirname, '../public', f)))).toEqual([]);
});

test('the goals follow the game', () => {
  const discovered: w.State = { ...start, discoveries: ['kiln'] };
  const paid: w.State = { ...discovered, buildings: [{ ...kiln, stock: { brick: 15 } }], rocky: { ...start.rocky, pack: { cord: 10 } } };
  expect([start, { ...start, buildings: [{ ...kiln, kind: 'lab' as const, recipe: null }] }, { ...start, buildings: [{ ...kiln, kind: 'lab' as const, recipe: null }], research: ['kiln'] as const, studies: { kiln: { paid: w.discoveryDef('kiln').price, ms: 30_000 } } }, discovered, { ...discovered, buildings: [kiln] }, paid]
    .map((s) => goalOf(s).title)).toEqual(['Build a Research Lab', 'Discover Kiln Firing', 'Discovering Kiln Firing', 'Build a Kiln', 'Discover Mite Husbandry & Extraction', 'Discover Mite Husbandry & Extraction']);
  const mites: w.State = { ...discovered, discoveries: ['kiln', 'mites'] };
  // After the mites the player chooses, and the steps go on below.
  expect(goalOf({ ...mites, buildings: [kiln] })).toMatchObject({ title: 'Choose what to research next', ways: [{ id: 'fluids' }, { id: 'capping' }] });
  expect(stepOf({ ...mites, buildings: [kiln] })).toMatchObject({ title: 'Build a Bio-Harvester', build: 'harvester', of: 'mites' });
  expect(goalPanel({ ...mites, buildings: [kiln] })).toMatch(/Life: .*Heat: .*Steam/s);
  expect(stepPanel({ ...mites, buildings: [kiln] })).toMatch(/Build a Bio-Harvester.*Automate Clay/s);
  expect(goalOf({ ...mites, buildings: [kiln], research: ['fluids'] }).title).toBe('Discover Fluid Trenching & Breeding');
  const fluids: w.State = { ...mites, discoveries: ['kiln', 'mites', 'fluids'] };
  expect(stepOf({ ...fluids, buildings: [kiln] })).toMatchObject({ build: 'wheel' });
  expect(stepOf({ ...fluids, buildings: [kiln, { ...kiln, id: 2, kind: 'wheel', recipe: 'scoop', hex: w.LAND.find((h) => w.recipesAt(1, 'wheel', h).length > 0)! }] })).toMatchObject({ build: 'vat' });
});

test('the pack shows stacks', () => {
  expect(slotsOf({ basalt: 45, peat: 3 })).toEqual([{ good: 'basalt', count: 20 }, { good: 'basalt', count: 20 }, { good: 'basalt', count: 5 }, { good: 'peat', count: 3 }]);
});

test('the build bar grows with what is discovered', () => {
  expect(toolsOf(start)).toEqual(['lab', 'stockpile', 'kiln', 'grinder']);
  expect(toolsOf({ ...start, discoveries: ['kiln', 'mites'] }).slice(4)).toEqual(['rig', 'harvester', 'loom', 'track']);
  expect(toolsOf({ ...start, discoveries: ['kiln', 'mites', 'fluids'] }).slice(8)).toEqual(['wheel', 'vat', 'nursery', 'aqueduct']);
  expect(buildPanel(start, view)).toContain('class="next"');
});

describe('panels', () => {
  test('a find offers what it gives, and a find for later offers nothing', () => {
    const grove = tilePanel(start, { ...view, chosen: find('grove') });
    expect(grove.match(/Gather 20/g)).toHaveLength(2);
    expect(tilePanel(start, { ...view, chosen: find('burrow') })).not.toContain('gather');
    expect(tilePanel(start, { ...view, chosen: w.SPIRE })).toContain('Resonance Spire');
    // Beyond the signal the panel says so, and what is dark it does not tell.
    const dim = (far: number) => w.signalOf(start).seen.find((h) => distance(h, { q: 0, r: 0 }) === far && !w.landOf(1).findAt(h))!;
    expect(tilePanel(start, { ...view, chosen: dim(12) })).toContain('Rocky walks slowly');
    expect(tilePanel(start, { ...view, chosen: dim(18) })).toContain('Too far from the signal');
    expect(tilePanel(start, { ...view, chosen: { q: 30, r: 0 } })).toBe('');
    expect([isOpenGround(start, { q: 30, r: 0 }), menuPanel(start, { ...view, menu: { q: 30, r: 0 } })]).toEqual([true, '']);
  });

  test('what is refused says why', () => {
    expect(buildPanel(start, view)).toContain('title="Needs 10 Basalt Block more"');
    expect(buildPanel(start, view)).toContain('title="Needs the discovery Kiln Firing"');
    expect(rockyPanel(start, view)).toContain('title="Needs 1 Basalt in the pack"');
    expect(tilePanel({ ...start, buildings: [kiln] }, { ...view, chosen: kiln.hex })).toContain('Stopped: it needs Clay and Peat');
  });

  test('a track names its two ends, and turns only where that makes sense', () => {
    const pile: w.Building = { ...kiln, id: 2, kind: 'stockpile', recipe: null, hex: { q: 0, r: -2 } };
    const grinder: w.Building = { ...kiln, id: 2, kind: 'grinder', recipe: 'grind', hex: { q: 0, r: -2 } };
    const end = (building: number) => ({ building, waitMs: 0, served: 0 });
    const track: w.Track = { id: 3, under: [], hexes: [{ q: 0, r: -1 }, { q: 0, r: 0 }], from: end(2), to: end(1), out: [], back: [], food: 0, paste: 0, fedMs: 0, isOnPaste: false };
    const panel = (first: w.Building, chosen: w.Building['hex']) => tilePanel({ ...start, buildings: [kiln, first], tracks: [track] }, { ...view, chosen });
    expect(panel(pile, track.hexes[0]!)).toMatch(/load at the <b>Stockpile<\/b> and unload at the <b>Kiln<\/b>/);
    const other: w.Building = { ...pile, id: 1, hex: { q: 0, r: 1 } };
    expect(tilePanel({ ...start, buildings: [other, pile], tracks: [track] }, { ...view, chosen: track.hexes[0]! })).toContain('Reverse');
    expect(panel(grinder, track.hexes[0]!)).not.toContain('Reverse');
    expect(panel(pile, kiln.hex)).toContain('From the Stockpile');
  });

  test('an aqueduct and its two ends say where brine flows, and nobody can take brine', () => {
    const shore = w.LAND.find((h) => w.recipesAt(1, 'wheel', h).length > 0)!;
    const wheel: w.Building = { ...kiln, id: 2, kind: 'wheel', recipe: 'scoop', hex: shore, stock: { brine: 3 } };
    const vat: w.Building = { ...kiln, id: 3, kind: 'vat', recipe: 'paste' };
    const aqueduct: w.Aqueduct = { id: 4, under: [], hexes: [{ q: 0, r: 0 }], from: 2, to: 3 };
    const state: w.State = { ...start, discoveries: ['kiln', 'mites', 'fluids'], buildings: [wheel, vat], aqueducts: [aqueduct] };
    const panel = (hex: w.Building['hex'], s = state) => tilePanel(s, { ...view, chosen: hex });
    expect(panel(aqueduct.hexes[0]!)).toMatch(/from the <b>Brine Scoop-Wheel<\/b> to the <b>Fungal Vat/);
    expect(panel(shore)).toMatch(/Output.*3 \/ 40/s);
    expect(panel(shore)).not.toContain('>Take<');
    expect(panel(vat.hex)).toContain('Comes from 1 Brine Scoop-Wheel');
    expect(panel(vat.hex, { ...state, aqueducts: [] })).toContain('Lay an aqueduct');
  });

  test('a track says why its mites wait', () => {
    const rig: w.Building = { ...kiln, id: 2, kind: 'rig', recipe: 'dig-clay', hex: { q: 0, r: -2 }, stock: { clay: 40, peat: 7 } };
    const end = (building: number) => ({ building, waitMs: 0, served: 0 });
    const hexes = [{ q: 0, r: -1 }, { q: 0, r: 0 }];
    const track: w.Track = { id: 3, under: [], hexes, from: end(2), to: end(1), out: [], back: [{ at: hexes.length * TILE, good: null, load: 0 }], food: 0, paste: 0, fedMs: 0, isOnPaste: false };
    const why = (from: Partial<w.Building>, to: Partial<w.Building>) => waitText({ ...start, buildings: [{ ...kiln, ...to }, { ...rig, ...from }], tracks: [track] }, track);
    expect(why({}, { stock: { clay: 20 } })).toBe('Mites wait: the Kiln has enough Clay, but it needs Peat');
    expect(why({}, { stock: { clay: 20, peat: 5, brick: 40 } })).toContain('the Kiln is full of Ceramic Brick');
    expect(why({}, { stock: { clay: 20, peat: 5 } })).toContain('has enough Clay for now');
    expect(why({}, { recipe: 'sealant' })).toContain('does not use Clay');
    expect(why({ stock: {} }, {})).toBe('Mites wait: nothing lies ready at the Thumper-Chisel Rig, because it needs Peat');
    expect(why({}, {})).toBeUndefined();
  });

  test('jobs are named', () => {
    const state = { ...start, buildings: [kiln] };
    expect(jobText(state, { id: 9, done: 3, type: 'craft', recipe: 'cord' })).toBe('Make Fiber Cord, 3 made');
    expect(jobText(state, { id: 9, done: 0, type: 'fill', building: 1, goods: { clay: 2, peat: 1 } })).toBe('Bring 2 Clay and 1 Peat to the Kiln');
  });
});

test('a machine that needs a worker says so, and offers Rocky and its places', () => {
  const crew = { mites: 0, ...w.EMPTY_LARDER };
  const at = (more: Partial<w.Building>, state: Partial<w.State> = {}) => tilePanel({ ...start, ...state, buildings: [{ ...kiln, facing: 0, crew, stock: { clay: 20, peat: 10 }, ...more }] }, { ...view, chosen: kiln.hex });
  expect(at({})).toContain('Stopped: nobody works here');
  expect(at({})).toMatch(/Crew.*Production.*Materials.*Recipes.*Output/s);
  expect(at({})).not.toContain('of 2 mites'); // nobody has seen a mite yet
  const discoveries = ['kiln', 'mites'] as const;
  expect(at({}, { discoveries })).toContain('0 of 2 mites');
  expect(at({ crew: { ...crew, mites: 1, food: 5, fedMs: 1000 } }, { discoveries })).toContain('Speed: 25%');
  expect(at({ crew: { ...crew, mites: 2, fedMs: 1000, isOnPaste: true } }, { discoveries })).toContain('Speed: 100%');
  const working = { ...start, buildings: [{ ...kiln, facing: 0, crew, stock: { clay: 20, peat: 10 } }] };
  const job = w.order(working, { type: 'work', building: 1, count: 5 });
  expect(job.ok && jobText(job.state, job.state.jobs[0]!)).toBe('Work the Kiln: Ceramic Brick, 0 of 5 rounds');
  // Both of its tiles open the same panel.
  expect(tilePanel(working, { ...view, chosen: w.tilesOf(working.buildings[0]!)[1]! })).toContain('<h2>Kiln</h2>');
});

describe('the menu of a right click', () => {
  const at = (state: w.State, menu: w.Building['hex']) => menuPanel(state, { ...view, menu });
  const discoveries = ['kiln', 'mites'] as const;

  test('offers what can be gathered, and a walk everywhere', () => {
    expect(at(start, find('basalt'))).toMatch(/Gather Basalt.*Walk here/s);
    const bare = w.LAND.find((h) => isOpenGround(start, h))!;
    expect(at(start, bare)).toContain('Walk here');
    expect(at(start, bare)).not.toContain('Gather');
    expect(at(start, { q: 40, r: 0 })).toBe('');
    expect(menuPanel(start, view)).toBe('');
  });

  test('offers every recipe of a machine that Rocky can work', () => {
    const loom: w.Building = { ...kiln, kind: 'loom', recipe: 'sew', facing: 0, crew: { mites: 0, ...w.EMPTY_LARDER } };
    const menu = at({ ...start, discoveries, buildings: [loom] }, kiln.hex);
    expect(menu).toMatch(/Fiber Saddlebag.*×1.*Worker Mite.*×10/s);
    expect(menu).toContain('Cord from Silk');
    expect(menu).toContain('Cord from Peat');
    expect(menu).toContain('0 / 2');
  });

  test('the Lab is brought what the chosen discovery lacks', () => {
    const lab = { ...start, discoveries: ['kiln'] as const, buildings: [{ ...kiln, kind: 'lab' as const, recipe: null }] };
    expect(at(lab, kiln.hex)).not.toContain('Bring goods');
    expect(at({ ...lab, research: ['mites'] }, kiln.hex)).toContain('Bring goods');
    expect(at(lab, kiln.hex)).toContain('"type&#34;:&#34;tree'.replace('"', '&#34;'));
  });

  test('a left click walks on open ground only', () => {
    expect(isOpenGround(start, find('basalt'))).toBe(false);
    const bare = w.LAND.find((h) => isOpenGround(start, h))!;
    expect(isOpenGround({ ...start, buildings: [{ ...kiln, kind: 'lab', recipe: null, hex: bare }] }, bare)).toBe(false);
  });
});

test('a long building turns to the next free direction, and says how while it is placed', () => {
  const long: w.Building = { ...kiln, hex: { q: 0, r: 0 }, facing: 0, crew: { mites: 0, ...w.EMPTY_LARDER } };
  const state = { ...start, discoveries: ['kiln'] as const, buildings: [long] };
  expect([turnOf(state, long), turnOf(state, long, true)]).toMatchObject([{ facing: 5 }, { facing: 1 }]);
  const lab: w.Building = { ...kiln, id: 2, kind: 'lab', recipe: null, hex: { q: 0, r: 1 } };
  expect(turnOf({ ...state, buildings: [long, lab] }, long)).toMatchObject({ facing: 4 });
  expect(tilePanel(state, { ...view, chosen: long.hex })).toContain('↻ R');
  expect(menuPanel(state, { ...view, menu: long.hex })).toContain('Turn');
  expect(buildPanel(state, { ...view, placing: 'kiln' })).toContain('↻ R');
});

test('settings go from one machine to another of its kind', () => {
  const copied = { kind: 'kiln', recipe: 'sealant' } as const;
  const state = { ...start, discoveries: ['kiln'] as const, buildings: [{ ...kiln, recipe: null }] };
  expect(pasteOrder(kiln, copied)).toEqual({ type: 'recipe', building: kiln.id, recipe: 'sealant' });
  expect(pasteOrder({ ...kiln, kind: 'loom' }, copied)).toBe('These settings are for a Kiln');
  expect(pasteOrder(kiln, null)).toContain('Copy');
  const menu = (view: View) => menuPanel(state, { ...view, menu: kiln.hex });
  expect(menu(view)).not.toContain('Paste');
  expect(menu({ ...view, copied })).toContain('Paste Resin Sealant');
  expect(tilePanel(state, { ...view, chosen: kiln.hex })).toContain('Choose what it makes');
});

test('the panel names the Stockpiles that touch a machine', () => {
  const long: w.Building = { ...kiln, hex: { q: 0, r: 0 }, facing: 0, crew: { mites: 0, ...w.EMPTY_LARDER } };
  const pile: w.Building = { ...kiln, id: 9, kind: 'stockpile', recipe: null, hex: { q: -1, r: 0 }, stock: { clay: 5 } };
  const state = { ...start, buildings: [long, pile] };
  expect(tilePanel(state, { ...view, chosen: long.hex })).toContain('from the Stockpile beside it');
  expect(tilePanel(state, { ...view, chosen: pile.hex })).toContain('Supplies the Kiln');
});

test('a line dragged by hand has no sharp corners, and going back takes tiles away', () => {
  const at = (q: number, r = 0) => ({ q, r });
  const path = dragTo([at(0)], at(4));
  expect(path).toEqual([at(0), at(1), at(2), at(3), at(4)]);
  expect(dragTo(path, at(2))).toEqual([at(0), at(1), at(2)]);
  // The corner at (2, 0) would be too sharp, so it is cut.
  expect(dragTo([at(0), at(1), at(2)], at(1, 1))).toEqual([at(0), at(1), at(1, 1)]);
  expect(pinsOf([at(0), at(1), at(2), at(3)])).toEqual([at(3)]);
  expect(pinsOf([at(0), at(3), at(3, 3)])).toEqual([at(3), at(3, 3)]);
});

test('the price of a track is shown for each part', () => {
  const state = { ...start, discoveries: ['kiln', 'mites'] as const, rocky: { ...start.rocky, pack: { brick: 4, block: 2 } } };
  expect(buildPanel(state, view)).toMatch(/a tile.*both ends/s);
  const way = { from: { q: 0, r: 0 }, to: { q: 5, r: 0 }, hexes: [1, 2, 3, 4, 5].map((q) => ({ q, r: 0 })), under: [], isWhole: true };
  const html = costPanel(state, { ...view, placing: 'track', points: [way.from] }, way.to, way);
  expect(html).toMatch(/5 tiles.*Both ends.*3 Basalt Block missing/s);
});

test('goals that count mites say where they go and how many work already', () => {
  const crewed: w.Building = { ...kiln, facing: 0, crew: { mites: 2, ...w.EMPTY_LARDER } };
  const state = { ...start, discoveries: ['kiln', 'mites', 'fluids'] as const, buildings: [crewed] };
  expect(stepPanel(state)).toMatch(/12 mites on tracks or in machines <b>2 \/ 12</);
  expect(stepPanel({ ...state, badges: ['twelve'] })).not.toContain('/ 12');
});

test('a recipe is let go when the goods run out, on a cancel and on a walk (D91)', () => {
  const given = (state: w.State, order: w.Order): w.State => {
    const outcome = w.order(state, order);
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.state;
  };
  const run = (state: w.State, ms: number): w.State => {
    for (let t = 0; t < ms; t += 100) state = w.tick(state, 100);
    return state;
  };
  const chosen = (state: w.State) => rockyPanel(state, view).split('class="recipe"').slice(1).filter((r) => r.startsWith(' aria-pressed="true"')).length;
  const begun = given({ ...start, rocky: { ...start.rocky, pack: { peat: 6 } } }, { type: 'craft', recipe: 'cord' });
  expect([chosen(begun), chosen(run(begun, 3000))]).toEqual([1, 1]);
  const ends = { out: run(begun, 7000), cancelled: given(run(begun, 3000), { type: 'cancel', job: begun.jobs[0]!.id }), walked: given(run(begun, 3000), { type: 'walk', hex: { q: 0, r: 1 } }) };
  expect(Object.values(ends).map(chosen)).toEqual([0, 0, 0]);
  // The bar begins again with every piece.
  const second = run(begun, 2400);
  expect([second.jobs[0]!.done, progressOf(run(begun, 800)), progressOf(run(begun, 1600)), progressOf(second)]).toEqual([1, 0.5, 0, 0.5]);
  // It does not begin again by itself.
  expect(Object.values(ends).map((s) => run(s, 10_000).rocky.pack)).toEqual([{ cord: 3 }, { peat: 4, cord: 1 }, { peat: 4, cord: 1 }]);
});

test('the panel closes after the last order there, and stays for the work at a machine', () => {
  const hex = find('basalt');
  const last: w.Order[] = [{ type: 'gather', hex, good: 'basalt' }, { type: 'collect', hex }, { type: 'remove', building: 1 }, { type: 'lift', track: 1 }];
  expect(last.map(closesPanel)).toEqual([true, true, true, true]);
  expect([{ type: 'work' as const, building: 1, count: 1 }, { type: 'recipe' as const, building: 1, recipe: 'brick' }].map(closesPanel)).toEqual([false, false]);
});

describe('two Rockies', () => {
  const discoveries = ['kiln', 'mites', 'fluids', 'revival'] as const;
  const asleep: w.State = { ...start, discoveries, buildings: [kiln] };
  const awake: w.State = { ...asleep, shell: null, other: { rocky: { ...start.rocky, id: 2, hex: { q: 2, r: 0 } }, jobs: [] } };

  test('the goals lead to the second one and to work together', () => {
    const titles = [asleep, { ...asleep, rocky: { ...start.rocky, pack: { solvent: 1 } } }, awake, { ...awake, badges: ['pair'] as const }].map((s) => stepOf(s)?.title);
    expect(titles).toEqual(['Brew Revival Solvent', 'Free the second Rocky', 'Build with both Rockies', 'Build a Brine Scoop-Wheel']);
    // Heat is all that is left then.
    expect(goalOf(awake).title).toBe('Discover Rift Capping');
  });

  test('the shell can be looked at and freed', () => {
    expect(isOpenGround(start, start.shell!)).toBe(false);
    expect(tilePanel(start, { ...view, chosen: start.shell })).toContain('Needs the discovery Carapace Revival');
    expect(menuPanel({ ...asleep, rocky: { ...start.rocky, pack: { solvent: 1 } } }, { ...view, menu: start.shell })).toContain('Free this Rocky');
  });

  test('the panel shows what both do, and lets the player choose', () => {
    expect(rockyPanel(start, view)).not.toContain('Rocky 2');
    const site = w.LAND.find((h) => !w.siteProblem(awake, h, 'lab'))!;
    const busy: w.State = { ...awake, other: { ...awake.other!, jobs: [{ id: 9, done: 0, type: 'build', kind: 'lab', hex: site }] } };
    expect(rockyPanel(busy, view)).toMatch(/Rocky 1.*No orders.*Rocky 2.*Build the Research Lab/s);
    expect(menuPanel(busy, { ...view, menu: site })).toContain('Help to build');
    expect(menuPanel(busy, { ...view, menu: { q: 2, r: 0 } })).toContain('Order Rocky 2');
  });
});

test('the panel of a tile gives way to the menu, and to what is placed or drawn', () => {
  const chosen = find('grove');
  expect(tilePanel(start, { ...view, chosen })).toContain('Peat');
  for (const more of [{ menu: chosen }, { placing: 'lab' as const }, { route: { line: 1, ways: [], bent: null } }]) expect(tilePanel(start, { ...view, chosen, ...more })).toBe('');
});

test('the tree holds every discovery at a place of its own, after those that it needs', () => {
  const places = w.DISCOVERIES.map(({ id }) => placeInTree(id));
  expect(new Set(places.map(({ column, row }) => `${column}/${row}`)).size).toBe(w.DISCOVERIES.length);
  for (const { id, needs } of w.DISCOVERIES) for (const n of needs) expect(placeInTree(n).column).toBeLessThan(placeInTree(id).column);
  const state: w.State = { ...start, discoveries: ['kiln'], research: ['mites', 'fluids'] };
  expect(treePanel(state, view)).toBe('');
  const html = treePanel(state, { ...view, isTree: true });
  expect(html).toMatch(/node found.*Kiln Firing.*node now.*Bring goods.*node planned.*Number 2 in the line.*node locked.*Carapace Revival.*node locked.*Rift Capping.*node later.*Acoustic Routing/s);
  expect(researchPanel(state, view)).toMatch(/Mite Husbandry &amp; Extraction.*Waits for goods/s);
});

describe('the Heat branch and the optional discoveries', () => {
  const spots = w.LAND.filter((h) => !w.siteProblem(start, h, 'lab') && h.q !== 0);
  const [a, b, c] = [spots[0]!, spots[9]!, spots[18]!];
  const heat: w.State = { ...start, discoveries: ['kiln', 'mites', 'capping', 'glass', 'deep', 'pannier'], buildings: [kiln] };
  const cap: w.Building = { ...kiln, id: 2, kind: 'cap', hex: find('rift'), recipe: 'vent' };
  const conduit: w.Aqueduct = { id: 3, kind: 'conduit', hexes: [b], under: [], from: 2, to: 1 };

  test('the steps lead to steam and to glass', () => {
    const capped: w.State = { ...heat, discoveries: ['kiln', 'mites', 'capping'] };
    expect([stepOf(capped), stepOf({ ...capped, buildings: [kiln, cap] }), stepOf(heat), stepOf({ ...heat, buildings: [{ ...kiln, kind: 'furnace', recipe: 'blow' }] })].map((s) => s?.title))
      .toEqual(['Build a Geo-Rift Cap', 'Lay a Steam Conduit', 'Build a Glass Furnace', 'Blow a Glass Ampoule']);
  });

  test('every building and line has a tool, also beyond the twelve keys', () => {
    const all: w.State = { ...heat, discoveries: w.DISCOVERIES.map(({ id }) => id) };
    expect(new Set(toolsOf(all)).size).toBe(w.BUILDINGS.length + 3);
    expect(buildPanel(all, view)).not.toContain('undefined');
  });

  test('a machine on steam says so, and its conduit can be taken up', () => {
    const state: w.State = { ...heat, buildings: [{ ...kiln, stock: { steam: 2 } }, cap], aqueducts: [conduit] };
    expect(tilePanel(state, { ...view, chosen: kiln.hex })).toMatch(/Steam<small>2 \/ \d+, instead of Peat.*Comes from 1 Geo-Rift Cap.*Steam Conduit/s);
    expect(tilePanel(state, { ...view, chosen: cap.hex })).toContain('Flows to 1 Kiln');
    expect(tilePanel(state, { ...view, chosen: b })).toMatch(/<h2>Steam Conduit<.*Steam flows/s);
    expect(jobText(state, { id: 9, done: 0, type: 'drain', aqueduct: 3 })).toBe('Take up the conduit');
    expect(tilePanel({ ...heat, buildings: [cap] }, { ...view, chosen: cap.hex })).toContain('Lay a conduit');
  });

  test('a Stockpile offers to be made deeper once', () => {
    const pile: w.Building = { ...kiln, id: 4, kind: 'stockpile', hex: a, recipe: null, stock: { clay: 30 } };
    const state: w.State = { ...heat, buildings: [pile] };
    expect(tilePanel(state, { ...view, chosen: a })).toMatch(/Holds 30 of 200.*Deepen to 400/s);
    expect(menuPanel(state, { ...view, menu: a })).toContain('Deepen to 400');
    const deep = tilePanel({ ...state, buildings: [{ ...pile, isDeep: true }] }, { ...view, chosen: a });
    expect(deep).toContain('Holds 30 of 400');
    expect(deep).not.toContain('Deepen');
  });

  test('a track counts its panniers', () => {
    const mite = { at: 0, good: null, load: 0 } as const;
    const track = { id: 5, hexes: [c], under: [], from: { building: 1, waitMs: 0, served: 0 }, to: { building: 1, waitMs: 0, served: 0 }, out: [], back: [{ ...mite, pannier: true }, mite], ...w.EMPTY_LARDER } as unknown as w.Track;
    expect(tilePanel({ ...heat, tracks: [track] }, { ...view, chosen: c })).toContain('1 of 2 with a pannier');
    expect(tilePanel({ ...heat, discoveries: ['kiln', 'mites'], tracks: [{ ...track, back: [] }] }, { ...view, chosen: c })).not.toContain('pannier');
  });
});

describe('loose ends, heaps and plans', () => {
  const end = (building: number) => ({ building, waitMs: 0, served: 0 });
  const loose: w.Track = { id: 3, under: [], hexes: [{ q: 0, r: -2 }, { q: 0, r: -1 }], from: end(0), to: end(1), out: [], back: [], food: 0, paste: 0, fedMs: 0, isOnPaste: false };
  const chosen = loose.hexes[0]!;

  test('a loose end is said quietly and can be continued', () => {
    const state = { ...start, buildings: [kiln], tracks: [loose] };
    const html = tilePanel(state, { ...view, chosen });
    expect(html).toMatch(/It ends at the <b>Kiln<\/b>\. The other end is not connected.*Continue</s);
    expect(html).not.toContain('Mites wait');
    expect(menuPanel(state, { ...view, menu: chosen })).toContain('Continue');
    expect(gripOf(state, { line: 3, atStart: true })).toMatchObject({ placing: 'track', points: [...loose.hexes].reverse() });
  });

  test('what lies on the ground can be picked up, and taking down says what is lost', () => {
    const state = { ...start, buildings: [kiln], heaps: [{ hex: chosen, goods: { clay: 7 } }] };
    expect(tilePanel(state, { ...view, chosen })).toMatch(/On the ground.*7.*Pick up/s);
    expect(menuPanel(state, { ...view, menu: chosen })).toContain('Pick up');
    expect(isOpenGround(state, chosen)).toBe(false);
    expect(tilePanel(state, { ...view, chosen: kiln.hex })).toContain('The building is lost. What is inside drops on the ground');
    const busy = w.order(state, { type: 'remove', building: kiln.id });
    expect(busy.ok && tilePanel(busy.state, { ...view, chosen: kiln.hex })).toMatch(/Take down.*class="reason"/s);
  });

  test('a plan is free to draw, and what was picked shows its price against the pack', () => {
    const plan = w.order(start, { type: 'plan', order: { type: 'build', kind: 'lab', hex: chosen } });
    if (!plan.ok) throw new Error(plan.reason);
    const { state } = plan;
    expect(buildPanel(start, { ...view, isPlan: true })).not.toContain('Needs 10 Basalt Block more');
    const html = buildPanel({ ...state, rocky: { ...state.rocky, pack: { block: 4 } } }, { ...view, isPlan: true, marked: state.plan.map((g) => g.id) });
    expect(html).toMatch(/1 × Research Lab.*4 \/ 10.*Delete.*Needs 6 Basalt Block more in the pack/s);
    expect(menuPanel(state, { ...view, menu: chosen })).toMatch(/Planned: Research Lab.*Build it.*Delete the plan/s);
  });
});
