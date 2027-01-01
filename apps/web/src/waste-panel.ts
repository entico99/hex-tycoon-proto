import { progressOf } from '@hex/render';
import { equals, hexKey, wasteland as w, type Axial } from '@hex/sim';
import { GOOD_ICONS, WASTE_ART } from './waste-art.ts';

/** Turns the state of the wasteland into the panels of its page (D72). What is allowed it asks the sim. */

export interface View {
  readonly chosen: Axial | null;
  /** The good in Rocky's pack that was clicked. */
  readonly picked: w.GoodId | null;
  readonly placing: w.BuildingKind | null;
  readonly isRestarting: boolean;
}

/** What a button does: an order to Rocky, or something on the page only. */
export type Act = w.Order | { readonly type: 'pick'; readonly good: w.GoodId } | { readonly type: 'place'; readonly kind: w.BuildingKind } | { readonly type: 'ask-restart' | 'restart' };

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
}

/** What to do next. */
export function goalOf(state: w.State): Goal {
  const has = (kind: w.BuildingKind) => state.buildings.some((b) => b.kind === kind);
  const kiln = w.discoveryDef('kiln');
  const mites = w.discoveryDef('mites');
  if (!state.discoveries.includes('kiln')) {
    if (state.research) return { title: `Discovering ${kiln.label}`, text: 'Meanwhile, gather Basalt and Peat for the Kiln.', share: 1 - state.research.leftMs / kiln.ms };
    if (!has('lab')) return { title: 'Build a Research Lab', text: 'Gather Basalt at the outcrop, make it into Basalt Blocks by hand, then place the Lab.', needs: w.buildingDef('lab').cost };
    return { title: `Discover ${kiln.label}`, text: 'Peat lies in the grove. Then click the Research Lab and start the research.', needs: kiln.price };
  }
  if (!has('kiln')) return { title: 'Build a Kiln', text: 'Twist Peat into Fiber Cord by hand.', needs: w.buildingDef('kiln').cost };
  if (w.goodsIn(w.lacks(w.owned(state), mites.price)).length > 0) {
    return { title: 'Fire your first bricks', text: 'Clay lies along the shore of the brine pool. The Kiln needs it with Peat as fuel.', needs: mites.price };
  }
  return { title: 'You made it!', text: `This would pay for ${mites.label}. Digging machines, tracks and mites come with the next version.`, needs: mites.price };
}

export function goalPanel(state: w.State): string {
  const { title, text, needs, share } = goalOf(state);
  return `<h1>${title}</h1><p>${text}</p>${needs ? `<div class="row">${chips(needs, w.owned(state))}</div>` : ''}${share === undefined ? '' : bar(share)}`;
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
  const byHand = w.RECIPES.filter((r) => r.madeIn === 'hand').map((recipe) => {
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

const STATUS: Readonly<Record<w.MachineStatus, string>> = { working: 'Working', 'needs-goods': 'Waits for goods', full: 'Full: take something out' };

function buildingPanel(state: w.State, building: w.Building): string {
  const def = w.buildingDef(building.kind);
  const parts = [`<h2>${def.label}</h2><p class="quiet">${def.about}</p>`];
  const recipe = building.recipe ? w.recipeDef(building.recipe)! : undefined;
  const ready = w.readyIn(building);
  if (recipe) {
    const made = w.recipesOf(building.kind);
    if (made.length > 1) parts.push(`<div class="row">${made.map((r) => button({ type: 'recipe', building: building.id, recipe: r.id }, w.goodDef(w.goodsIn(r.gives)[0]![0]).label, { isOn: r === recipe })).join('')}</div>`);
    parts.push(`<p>${w.inWords(recipe.needs)} become ${w.inWords(recipe.gives)} in ${recipe.ms / 1000} s.</p><p><b>${STATUS[w.statusOf(building)!]}</b></p>${bar(building.workedMs / recipe.ms)}`);
    parts.push(`<div class="row"><span class="grow">${w.goodsIn(recipe.needs).map(([id]) => `<span class="chip" title="${w.goodDef(id).label}">${icon(id)}${building.stock[id] ?? 0}</span>`).join(' ')}</span>${ask(state, { type: 'fill', building: building.id }, 'Fill up')}</div>`);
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
  parts.push(`<div class="row">${ask(state, { type: 'remove', building: building.id }, 'Take down')}<span class="quiet">All goods come back</span></div>`);
  return parts.join('');
}

export function tilePanel(state: w.State, { chosen }: View): string {
  if (!chosen) return '';
  const building = w.buildingAt(state, chosen);
  if (building) return buildingPanel(state, building);
  if (w.isSpire(chosen)) return '<h2>The Resonance Spire</h2><p>It is cracked and silent. Repairing it is why Rocky was woken.</p>';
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

/** Why a building cannot be ordered now, wherever it would stand. */
export function buildProblem(state: w.State, kind: w.BuildingKind): string | undefined {
  const free = w.LAND.find((hex) => !w.siteProblem(state, hex));
  const outcome = free && w.order(state, { type: 'build', kind, hex: free });
  return outcome && !outcome.ok ? outcome.reason : undefined;
}

export const buildPanel = (state: w.State, { placing }: View): string =>
  w.BUILDINGS.map(({ id, label, cost }, i) => button({ type: 'place', kind: id }, `<img src="${WASTE_ART.buildings[id].src}" alt="" /><span>${i + 1} ${label}</span><span>${chips(cost)}</span>`, { refusal: buildProblem(state, id), isOn: id === placing, title: w.buildingDef(id).about })).join('');
