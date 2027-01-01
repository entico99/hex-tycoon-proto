import { progressOf } from '@hex/render';
import { equals, hexKey, TILE, wasteland as w, type Axial } from '@hex/sim';
import { GOOD_ICONS, TRACK_ICON, WASTE_ART } from './waste-art.ts';

/** Turns the state of the wasteland into the panels of its page (D72). What is allowed it asks the sim. */

/** What the build bar holds: buildings and the track. */
export type Tool = w.BuildingKind | 'track';

export interface View {
  readonly chosen: Axial | null;
  /** The good in Rocky's pack that was clicked. */
  readonly picked: w.GoodId | null;
  readonly placing: Tool | null;
  /** A track that is being drawn: the building where it begins, and points that it has to pass. */
  readonly points: readonly Axial[];
  readonly isRestarting: boolean;
}

/** What a button does: an order to Rocky, or something on the page only. */
export type Act = w.Order | { readonly type: 'pick'; readonly good: w.GoodId } | { readonly type: 'place'; readonly kind: Tool } | { readonly type: 'choose'; readonly hex: Axial } | { readonly type: 'ask-restart' | 'restart' };

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (good: w.GoodId) => `<img class="icon" src="${GOOD_ICONS[good]}" alt="" />`;
const bar = (share: number) => `<div class="bar"><i style="width: ${Math.round(share * 100)}%"></i></div>`;
/** A refused button still says why when it is clicked. */
const button = (act: Act, label: string, { refusal, isOn, title, css }: { refusal?: string | undefined; isOn?: boolean; title?: string; css?: string } = {}) =>
  `<button type="button" data-act="${escape(JSON.stringify(act))}"${css ? ` class="${css}"` : ''}${refusal ? ` aria-disabled="true"` : ''}${isOn === undefined ? '' : ` aria-pressed="${isOn}"`}${refusal ?? title ? ` title="${escape(refusal ?? title!)}"` : ''}>${label}</button>`;

const ask = (state: w.State, order: w.Order, label: string) => {
  const outcome = w.order(state, order);
  return button(order, label, { refusal: outcome.ok ? undefined : outcome.reason });
};

const chips = (needs: w.Goods, has?: w.Goods) => w.goodsIn(needs).map(([id, n]) => {
  const held = has && Math.min(has[id] ?? 0, n);
  return `<span class="chip${held === n ? ' done' : ''}" title="${w.goodDef(id).label}">${icon(id)}${held === undefined ? '' : `${held} / `}${n}</span>`;
}).join(' ');

export interface Goal {
  readonly title: string;
  readonly text: string;
  readonly needs?: w.Goods;
  readonly share?: number;
  /** The button of the build bar that it is about. */
  readonly build?: Tool;
}

/** What to do next. */
export function goalOf(state: w.State): Goal {
  const has = (kind: w.BuildingKind) => state.buildings.some((b) => b.kind === kind);
  const kiln = w.discoveryDef('kiln');
  const mites = w.discoveryDef('mites');
  if (!state.discoveries.includes('kiln')) {
    if (state.research) return { title: `Discovering ${kiln.label}`, text: 'Meanwhile, gather Basalt and Peat for the Kiln.', share: 1 - state.research.leftMs / kiln.ms };
    if (!has('lab')) return { title: 'Build a Research Lab', text: 'Gather Basalt at the outcrop, make it into Basalt Blocks by hand, then click the Lab in the build bar.', needs: w.buildingDef('lab').cost, build: 'lab' };
    return { title: `Discover ${kiln.label}`, text: 'Peat lies in the grove. Then click the Research Lab and start the research.', needs: kiln.price };
  }
  if (!has('kiln')) return { title: 'Build a Kiln', text: 'Twist Peat into Fiber Cord by hand.', needs: w.buildingDef('kiln').cost, build: 'kiln' };
  if (!state.discoveries.includes('mites')) {
    if (state.research) return { title: `Discovering ${mites.label}`, text: 'Meanwhile, fire more bricks. Each new machine needs some.', share: 1 - state.research.leftMs / mites.ms };
    return { title: `Discover ${mites.label}`, text: 'Clay lies along the shore of the brine pool. The Kiln needs it with Peat as fuel.', needs: mites.price };
  }
  const build = (kind: w.BuildingKind, text: string): Goal => ({ title: `Build a ${w.buildingDef(kind).label}`, text, needs: w.buildingDef(kind).cost, build: kind });
  if (!state.badges.includes('clay')) {
    if (!has('harvester')) return build('harvester', 'Put it beside the mite burrow, where it catches wild mites.');
    if (!has('loom')) return build('loom', 'It sews saddlebags from Fiber Cord. Then switch it to Worker Mites and bring it wild ones.');
    if (!state.buildings.some((b) => b.recipe === 'dig-clay')) return build('rig', 'Put it on the clay shore and bring it Peat as fuel.');
    if (state.tracks.length === 0) return { title: 'Lay a Stone Track', text: 'Click the Rig, then the Kiln. Mites load at the first and unload at the last. Every tile takes a Basalt Block, and the hoppers in the two walls take bricks.', needs: w.trackCost(1), build: 'track' };
    if (!state.tracks.some((t) => w.mitesOn(t) > 0)) return { title: 'Put a Worker Mite on the track', text: 'Make one in the Loom. Then click the track.', needs: { worker: 1 } };
  }
  if (state.badges.length < w.BADGES.length) return { title: 'Let the mites do the work', text: state.badges.includes('clay') && state.badges.includes('four') ? 'Every 2 bricks take a Peat as well as Clay, so keep the Kiln supplied. A track from the Kiln to a Stockpile keeps it from filling up.' : 'They walk faster with Peat. They take it from a Stockpile at either end, or Rocky brings it.' };
  const fluids = w.discoveryDef('fluids');
  if (w.goodsIn(w.lacks(w.owned(state), fluids.price)).length > 0) return { title: `Save up for ${fluids.label}`, text: 'The Kiln boils Resin into Resin Sealant.', needs: fluids.price };
  return { title: 'You made it!', text: `This would pay for ${fluids.label}. Brine, paste and breeding come with the next version.`, needs: fluids.price };
}

export function goalPanel(state: w.State): string {
  const { title, text, needs, share } = goalOf(state);
  return `<h1>${title}</h1><p>${text}</p>${needs ? `<div class="row">${chips(needs, w.owned(state))}</div>` : ''}${share === undefined ? '' : bar(share)}${state.discoveries.includes('mites') ? `<div class="row">${w.BADGES.map(({ id, label }) => `<span class="badge${state.badges.includes(id) ? ' done' : ''}">${state.badges.includes(id) ? '✓' : '○'} ${label}</span>`).join('')}</div>` : ''}`;
}

/** What a job is, in a few words. */
export function jobText(state: w.State, job: w.Job): string {
  const at = (id: number) => w.buildingDef(state.buildings.find((b) => b.id === id)!.kind).label;
  switch (job.type) {
    case 'walk': return 'Walk';
    case 'gather': return `Gather ${w.goodDef(job.good).label}, ${job.done} of ${job.count}`;
    case 'craft': return `Make ${w.goodDef(w.goodsIn(w.recipeDef(job.recipe)!.gives)[0]![0]).label}, ${job.done} of ${job.count}`;
    case 'build': return `Build the ${w.buildingDef(job.kind).label}`;
    case 'fill': return `Bring ${w.inWords(job.goods)} to the ${at(job.building)}`;
    case 'research': return `Bring goods for ${w.discoveryDef(job.discovery).label}`;
    case 'stow': return `Put ${w.goodDef(job.good).label} into the ${at(job.building)}`;
    case 'take': return `Take ${w.goodDef(job.good).label} from the ${at(job.building)}`;
    case 'remove': return `Take down the ${at(job.building)}`;
    case 'track': return `Lay track, ${job.done} of ${job.hexes.length}`;
    case 'assign': return `Put ${job.amount} ${job.amount === 1 ? 'mite' : 'mites'} on the track`;
    case 'recall': return `Take ${job.amount} ${job.amount === 1 ? 'mite' : 'mites'} off the track`;
    case 'feed': return `Bring ${job.amount} Peat to the track`;
    case 'lift': return 'Take up the track';
  }
}

/** The stacks in the pack, one for each slot. */
export const slotsOf = (pack: w.Goods): { readonly good: w.GoodId; readonly count: number }[] =>
  w.goodsIn(pack).flatMap(([good, n]) => {
    const { stack } = w.goodDef(good);
    return Array.from({ length: Math.ceil(n / stack) }, (_, i) => ({ good, count: Math.min(stack, n - i * stack) }));
  });

export function rockyPanel(state: w.State, { picked, isRestarting }: View): string {
  const slots = slotsOf(state.rocky.pack);
  const held = picked && state.rocky.pack[picked] ? picked : null;
  const cells = Array.from({ length: w.PACK_SLOTS }, (_, i) => {
    const slot = slots[i];
    return slot ? button({ type: 'pick', good: slot.good }, `<img src="${GOOD_ICONS[slot.good]}" alt="${w.goodDef(slot.good).label}" /><b>${slot.count}</b>`, { css: 'slot', isOn: slot.good === held, title: w.goodDef(slot.good).label })
      : '<button type="button" class="slot" aria-disabled="true" aria-label="Empty slot"></button>';
  });
  const byHand = w.RECIPES.filter((r) => r.madeIn === 'hand' && (r.id !== 'silk-cord' || state.discoveries.includes('mites'))).map((recipe) => {
    const [good] = w.goodsIn(recipe.gives)[0]!;
    return `<div class="row">${icon(good)}<span class="grow">${w.goodDef(good).label}<small>${w.inWords(recipe.needs)}, ${recipe.ms / 1000} s</small></span>${[1, 5, 10].map((count) => ask(state, { type: 'craft', recipe: recipe.id, count }, String(count))).join('')}</div>`;
  });
  const jobs = state.jobs.map((job, i) =>
    `<div class="row"><span class="grow">${jobText(state, job)}</span>${button({ type: 'cancel', job: job.id }, '×', { title: 'Cancel' })}</div>${i === 0 ? bar(progressOf(state) ?? 0) : ''}`);
  return `<h2>Rocky’s pack</h2><div class="slots">${cells.join('')}</div>
${held ? `<div class="row"><span class="grow">${state.rocky.pack[held]} ${w.goodDef(held).label}</span>${button({ type: 'discard', good: held }, 'Throw away')}</div>` : ''}
<h2>Make by hand</h2>${byHand.join('')}
<h2>Orders</h2>${jobs.length > 0 ? jobs.join('') : '<p class="quiet">None. Click a find on the map, or right-click to send Rocky somewhere.</p>'}
<h2>Game</h2><div class="row">${isRestarting ? `<span class="grow">Lose this game?</span>${button({ type: 'restart' }, 'Start over')}` : button({ type: 'ask-restart' }, 'New game')}</div>`;
}

const named = (goods: readonly w.GoodId[]) => goods.map((id) => w.goodDef(id).label).join(' and ');
/** What a machine is full of when it cannot go on. */
const madeBy = (building: w.Building) => named(w.goodsIn(w.recipeDef(building.recipe!)!.gives).map(([id]) => id));

function statusText(building: w.Building): string {
  const status = w.statusOf(building);
  return status === 'working' ? 'Working' : status === 'full' ? `Full of ${madeBy(building)}: take some out` : `Stopped: it needs ${named(w.missingIn(building))}`;
}

/** Why the mites of a track wait with nothing to do, or nothing if they walk. */
export function waitText(state: w.State, track: w.Track): string | undefined {
  const [from, to] = [track.from, track.to].map((end) => state.buildings.find((b) => b.id === end.building)!) as [w.Building, w.Building];
  const [source, goal] = [w.buildingDef(from.kind).label, w.buildingDef(to.kind).label];
  const end = track.hexes.length * TILE;
  const [full, empty] = [track.out[0], track.back[0]];
  const isStuck = full?.good && full.at >= end && track.to.waitMs === 0;
  if (!isStuck && !(empty && empty.at >= end && track.from.waitMs === 0)) return undefined;
  const ready = w.goodsIn(w.readyIn(from)).map(([id]) => id);
  const carried = isStuck ? [full.good!] : ready.filter((id) => to.kind === 'stockpile' || to.recipe && (w.recipeDef(to.recipe)!.needs[id] || (id === 'peat' && w.recipeDef(to.recipe)!.isFuelled)));
  if (carried.length === 0) {
    if (ready.length > 0) return `Mites wait: the ${goal} does not use ${named(ready)} for what it makes now`;
    return `Mites wait: nothing lies ready at the ${source}${w.statusOf(from) === 'needs-goods' ? `, because it needs ${named(w.missingIn(from))}` : ''}`;
  }
  if (carried.some((id) => w.roomIn(to, id) > 0) && !isStuck) return undefined; // the next one is about to load
  const status = w.statusOf(to);
  if (status === 'needs-goods') return `Mites wait: the ${goal} has enough ${named(carried)}, but it needs ${named(w.missingIn(to))}`;
  if (status === 'full') return `Mites wait: the ${goal} is full of ${madeBy(to)}. Take some out, or lay a track from it to a Stockpile`;
  return status === 'working' ? `Mites wait: the ${goal} has enough ${named(carried)} for now` : `Mites wait: the ${goal} has no room for ${named(carried)}`;
}

/** A track, its mites and what they eat. */
function trackPanel(state: w.State, track: w.Track): string {
  const { id, hexes, food } = track;
  const count = w.mitesOn(track);
  const perMinute = Math.round(w.flowOf(track));
  const [from, to] = [track.from, track.to].map((end) => state.buildings.find((b) => b.id === end.building)!);
  const [source, goal] = [w.buildingDef(from!.kind).label, w.buildingDef(to!.kind).label];
  const waits = waitText(state, track);
  const canTurn = w.cargoBetween(state, to!.hex, from!.hex).length > 0;
  return `<h2>Stone Track</h2><p class="quiet">Mites load at the <b>${source}</b> and unload at the <b>${goal}</b>, the way of the arrows.</p>
${canTurn ? `<div class="row"><span class="grow">${hexes.length} ${hexes.length === 1 ? 'tile' : 'tiles'}</span>${ask(state, { type: 'reverse', track: id }, 'Reverse')}</div>` : ''}
<div class="row">${icon('worker')}<span class="grow">${count} Worker ${count === 1 ? 'Mite' : 'Mites'}<small>${count > 0 ? `carry up to ${perMinute} a minute` : 'Rocky brings them from the Loom'}</small></span>${ask(state, { type: 'recall', track: id, amount: 1 }, '−1')}${ask(state, { type: 'assign', track: id, amount: 1 }, '+1')}${ask(state, { type: 'assign', track: id, amount: 5 }, '+5')}</div>
<div class="row">${icon('peat')}<span class="grow">${food} Peat to eat<small>${w.percentOf(track) > w.HUNGRY_PERCENT ? 'Fed: half speed' : 'Hungry: a quarter of full speed'}</small></span>${ask(state, { type: 'feed', track: id, amount: 5 }, '+5')}</div>
${waits ? `<p><b>${waits}</b></p>` : ''}
<div class="row">${ask(state, { type: 'lift', track: id }, 'Take up')}<span class="quiet">Blocks, bricks and mites come back</span></div>`;
}

function buildingPanel(state: w.State, building: w.Building): string {
  const def = w.buildingDef(building.kind);
  const parts = [`<h2>${def.label}</h2><p class="quiet">${def.about}</p>`];
  const recipe = building.recipe ? w.recipeDef(building.recipe)! : undefined;
  const ready = w.readyIn(building);
  if (recipe) {
    const made = w.recipesAt(state.seed, building.kind, building.hex);
    if (made.length > 1) parts.push(`<div class="row">${made.map((r) => button({ type: 'recipe', building: building.id, recipe: r.id }, w.goodDef(w.goodsIn(r.gives)[0]![0]).label, { isOn: r === recipe })).join('')}</div>`);
    const uses = w.goodsIn(recipe.isFuelled ? { peat: 1 } : recipe.needs);
    const makes = `${w.inWords(recipe.gives)} in ${recipe.ms / 1000} s`;
    parts.push(`<p>${uses.length === 0 || recipe.isFuelled ? makes : `${w.inWords(recipe.needs)} become ${makes}`}.${recipe.isFuelled ? ` One Peat lasts for ${w.FUEL_ROUNDS}.` : ''}</p><p><b>${statusText(building)}</b></p>${bar(building.workedMs / recipe.ms)}`);
    if (uses.length > 0) parts.push(`<div class="row"><span class="grow">${uses.map(([id]) => `<span class="chip" title="${w.goodDef(id).label}">${icon(id)}${building.stock[id] ?? 0}</span>`).join(' ')}</span>${ask(state, { type: 'fill', building: building.id }, 'Fill up')}</div>`);
  }
  for (const [good, n] of w.goodsIn(ready)) parts.push(`<div class="row">${icon(good)}<span class="grow">${n} ${w.goodDef(good).label}</span>${ask(state, { type: 'take', building: building.id, good }, 'Take')}</div>`);
  if (building.kind === 'stockpile') {
    const stowable = w.goodsIn(state.rocky.pack).filter(([good]) => w.stockpileRoom(building, good) > 0);
    parts.push(...stowable.map(([good, n]) => `<div class="row">${icon(good)}<span class="grow">${n} ${w.goodDef(good).label} in the pack</span>${ask(state, { type: 'stow', building: building.id, good }, 'Put in')}</div>`));
    if (stowable.length === 0 && w.goodsIn(building.stock).length === 0) parts.push('<p>Empty. Rocky has nothing to put in.</p>');
  }
  if (building.kind === 'lab') {
    for (const { id, label, unlocks, price, ms, isLater } of w.DISCOVERIES) {
      const isNow = state.research?.id === id;
      parts.push(`<h2>${label}</h2><p class="quiet">${unlocks}</p>`);
      if (state.discoveries.includes(id)) parts.push('<p>Discovered</p>');
      else if (isNow) parts.push(bar(1 - state.research!.leftMs / ms));
      else parts.push(`<div class="row"><span class="grow">${chips(price, w.owned(state))}</span>${isLater ? '<span class="quiet">Next version</span>' : ask(state, { type: 'research', discovery: id }, 'Research')}</div>`);
    }
  }
  const tracks = w.tracksOf(state, building.id);
  if (tracks.length > 0) parts.push('<h2>Tracks</h2>', ...tracks.map((track) => {
    const isSource = track.from.building === building.id;
    const other = state.buildings.find((b) => b.id === (isSource ? track.to : track.from).building)!;
    const count = w.mitesOn(track);
    return `<div class="row"><span class="grow">${isSource ? 'To' : 'From'} the ${w.buildingDef(other.kind).label}<small>${count} ${count === 1 ? 'mite' : 'mites'}</small></span>${button({ type: 'choose', hex: track.hexes[0]! }, 'Show')}</div>`;
  }));
  parts.push(`<div class="row">${ask(state, { type: 'remove', building: building.id }, 'Take down')}<span class="quiet">All goods come back</span></div>`);
  return parts.join('');
}

export function tilePanel(state: w.State, { chosen }: View): string {
  if (!chosen) return '';
  const building = w.buildingAt(state, chosen);
  if (building) return buildingPanel(state, building);
  if (w.isSpire(chosen)) return '<h2>The Resonance Spire</h2><p>It is cracked and silent. Repairing it is why Rocky was woken.</p>';
  const track = w.trackAt(state, chosen);
  if (track) return trackPanel(state, track);
  const land = w.landOf(state.seed);
  const kind = land.findAt.get(hexKey(chosen));
  if (!kind && !w.isOnLand(chosen)) return '';
  const site = state.jobs.find((j) => j.type === 'build' && equals(j.hex, chosen));
  const gives = w.gatherable(land, chosen);
  const [title, about] = site?.type === 'build' ? [w.buildingDef(site.kind).label, 'Rocky will build it here.']
    : kind ? [w.FINDS[kind].label, w.FINDS[kind].about]
    : gives.length > 0 ? ['Shore of the brine pool', 'Soft clay lies here. It never runs out. You can also build on it.']
    : ['Bare ground', 'Room for a building.'];
  return `<h2>${title}</h2><p class="quiet">${about}</p>${site ? '' : gives.map((good) => `<div class="row">${icon(good)}<span class="grow">${w.goodDef(good).label}</span>${ask(state, { type: 'gather', hex: chosen, good }, `Gather ${w.GATHER_COUNT}`)}</div>`).join('')}`;
}

/** Why something in the build bar cannot be ordered now, wherever it would stand. */
export function buildProblem(state: w.State, tool: Tool): string | undefined {
  if (tool === 'track') {
    if (!state.discoveries.includes('mites')) return `Needs the discovery ${w.discoveryDef('mites').label}`;
    if (w.LAND.filter((hex) => w.isTrackEnd(state, hex)).length < 2) return 'Needs two buildings to go between';
    const missing = w.lacks(w.forecast(state), w.trackCost(1));
    return w.goodsIn(missing).length > 0 ? `Needs ${w.inWords(missing)} more` : undefined;
  }
  const free = w.LAND.find((hex) => !w.siteProblem(state, hex, tool));
  const outcome = free && w.order(state, { type: 'build', kind: tool, hex: free });
  return !outcome ? 'There is no place left for it' : outcome.ok ? undefined : outcome.reason;
}

/** What the build bar shows: all that is unlocked, and what the next discovery brings once the first is made. */
export function toolsOf(state: w.State): readonly Tool[] {
  const isShown = (after: w.DiscoveryId | null) => !after || after === 'kiln' || state.discoveries.includes(after);
  return [...w.BUILDINGS.filter(({ after }) => isShown(after)).map(({ id }) => id), ...(isShown('mites') ? ['track' as const] : [])];
}

export function buildPanel(state: w.State, { placing }: View): string {
  const goal = goalOf(state).build;
  return `<h1>Build</h1><div class="tools">${toolsOf(state).map((tool, i) => {
    const { label, cost, about } = tool === 'track' ? { label: 'Stone Track', cost: w.trackCost(1), about: 'Goes from wall to wall of two buildings. Each further tile takes one more Basalt Block.' } : w.buildingDef(tool);
    const src = tool === 'track' ? TRACK_ICON : WASTE_ART.buildings[tool].src;
    return button({ type: 'place', kind: tool }, `<img src="${src}" alt="" /><span>${i + 1} ${label}</span><span>${chips(cost)}</span>`, { refusal: buildProblem(state, tool), isOn: tool === placing, title: about, ...(tool === goal ? { css: 'next' } : {}) });
  }).join('')}</div>`;
}

/**
 * The track from the building where it begins to where the mouse is, and why it cannot be ordered like that.
 * It comes back turned if goods can only go the other way.
 */
export function wayTo(state: w.State, points: readonly Axial[], last: Axial): { readonly from: Axial; readonly to: Axial; readonly hexes: readonly Axial[]; readonly problem?: string } {
  const way = w.trackWay(state, [...points, last]);
  const isTurned = w.isBackward(state, points[0]!, last);
  const [from, to] = isTurned ? [last, points[0]!] : [points[0]!, last];
  if (!way) return { from, to, hexes: [], problem: 'There is no way for a track here. It turns by 60 degrees at most' };
  const hexes = isTurned ? [...way].reverse() : way;
  if (!w.isTrackEnd(state, last)) return { from, to, hexes };
  const outcome = w.order(state, { type: 'track', from, to, hexes });
  return outcome.ok ? { from, to, hexes } : { from, to, hexes, problem: outcome.reason };
}
