import { progressOf } from '@hex/render';
import { distance, equals, neighbors, TILE, wasteland as w, type Axial } from '@hex/sim';
import { GOOD_ICONS, LINE_ICONS, WASTE_ART } from './waste-art.ts';

/** Turns the state of the wasteland into the panels of its page (D72). What is allowed it asks the sim. */

/** What the build bar holds: buildings, tracks and aqueducts. */
export type Tool = w.BuildingKind | w.LineKind;
export const isLine = (tool: Tool): tool is w.LineKind => tool in w.LINES;

export interface View {
  readonly chosen: Axial | null;
  /** The good in Rocky's pack that was clicked. */
  readonly picked: w.GoodId | null;
  readonly placing: Tool | null;
  /** A track or an aqueduct that is being drawn: the building where it begins, and points that it has to pass. */
  readonly points: readonly Axial[];
  /** The loose end from which a finished line goes on (D93). `points` begin with its own tiles then, from the other end. */
  readonly grip: w.Grip | null;
  /** The way a long building will point. */
  readonly facing: number;
  /** The tile whose menu is open. */
  readonly menu: Axial | null;
  /** A finished line that gets another way: every way that the player made of it, the last one first to be taken back, and the one that a drag makes now. */
  readonly route: { readonly line: number; readonly ways: readonly w.Way[]; readonly bent: w.Way | null } | null;
  /** What the player copied of a machine, to paste into others of its kind (D79). */
  readonly copied: { readonly kind: w.BuildingKind; readonly recipe: string } | null;
  /** Whether tools only plan, and what was picked of the plan (D95). */
  readonly isPlan: boolean;
  readonly marked: readonly number[];
  readonly isRestarting: boolean;
  /** Whether the tree of discoveries is open (D85). */
  readonly isTree: boolean;
}

/** What a button does: an order to Rocky, or something on the page only. */
export type Act = w.Order | { readonly type: 'pick'; readonly good: w.GoodId } | { readonly type: 'place'; readonly kind: Tool } | { readonly type: 'choose'; readonly hex: Axial } | { readonly type: 'close' | 'ask-restart' | 'restart' | 'tree' | 'plan-mode' }
  | { readonly type: 'mark'; readonly ghosts: readonly number[] }
  /** Turns what is being placed, by sixths of a full turn to the right. */
  | { readonly type: 'turn-ghost'; readonly by: number }
  | { readonly type: 'copy' | 'paste'; readonly building: number }
  /** Begins to change the way of a line, takes back the last pin or bend, agrees with the new way, or leaves it. */
  | { readonly type: 'route'; readonly line: number }
  | { readonly type: 'take-back' | 'agree' | 'leave' }
  /** Goes on from the loose end on a tile, or ends the line that is drawn on bare ground. */
  | { readonly type: 'continue'; readonly hex: Axial }
  | { readonly type: 'finish' };

/** What tools work on: the base as it is, or as it would be with the whole plan built. */
export const ground = (state: w.State, { isPlan }: View): w.State => (isPlan ? w.plannedWorld(state) : state);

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

/** Why some orders are refused, to stand under their buttons (Marcin). */
const reasons = (state: w.State, orders: readonly w.Order[]): string => {
  const all = orders.flatMap((order) => {
    const outcome = w.order(state, order);
    return outcome.ok ? [] : [outcome.reason];
  });
  return [...new Set(all)].map((text) => `<p class="reason">${text}</p>`).join('');
};

const chips = (needs: w.Goods, has?: w.Goods) => w.goodsIn(needs).map(([id, n]) => {
  const held = has && Math.min(has[id] ?? 0, n);
  return `<span class="chip${held === n ? ' done' : ''}" title="${w.goodDef(id).label}">${icon(id)}${held === undefined ? '' : `${held} / `}${n}</span>`;
}).join(' ');

export interface Goal {
  readonly title: string;
  readonly text: string;
  readonly needs?: w.Goods;
  /** What was delivered of it. */
  readonly paid?: w.Goods;
  readonly share?: number;
  /** The button of the build bar that it is about. */
  readonly build?: Tool;
  /** The discovery that a step belongs to, whose small goals show with it. */
  readonly of?: w.DiscoveryId;
  /** What the player can choose between. */
  readonly ways?: readonly w.DiscoveryDef[];
}

const isFound = (state: w.State, id: w.DiscoveryId) => state.discoveries.includes(id);

/** How to come by the price of a discovery, and what to do while the Labs work on it. */
const HINTS: Partial<Record<w.DiscoveryId, { readonly how: string; readonly meanwhile: string }>> = {
  kiln: { how: 'Peat lies in the grove. Let Rocky bring all of it to the Research Lab.', meanwhile: 'Meanwhile, gather Basalt and Peat for the Kiln.' },
  mites: { how: 'Clay lies along the shore of the brine pool. The Kiln makes bricks of it with Peat as fuel, but only while somebody works it. Right-click it and let Rocky make Ceramic Bricks.', meanwhile: 'Meanwhile, fire more bricks. Each new machine needs some.' },
  fluids: { how: 'The Kiln softens Resin into Resin Sealant. One Peat is enough for 10.', meanwhile: 'Meanwhile, fire bricks and make more Resin Sealant. Each new machine needs both.' },
  capping: { how: 'The Kiln makes the bricks and the Resin Sealant. Grit comes from Quartz, by hand or out of a Grinder.', meanwhile: 'Meanwhile, save up 12 bricks and 6 Resin Sealant for the cap, and a brick for each tile of conduit.' },
  glass: { how: 'It takes more grit than anything before. A Grinder makes twice as much of each Quartz.', meanwhile: 'Meanwhile, save up 15 bricks and 5 Resin Sealant for the furnace.' },
  deep: { how: 'Rocky can make finished Stockpiles deeper then, and what is in them stays.', meanwhile: 'Each Stockpile takes 5 more bricks.' },
  pannier: { how: 'The Loom sews panniers then. Rocky brings them to a track, one for each mite.', meanwhile: 'Each pannier takes 2 bricks and 2 cord.' },
  revival: { how: 'A second Rocky lies in its shell near the edge of the land. This discovery can free it.', meanwhile: 'Meanwhile, make Nutrient Paste and Resin Sealant. The solvent takes 5 and 4.' },
};

/** The goal of making one discovery. */
function discover(state: w.State, id: w.DiscoveryId): Goal {
  const { label, price, ms } = w.discoveryDef(id);
  const { paid, ms: spent } = w.studyOf(state, id);
  const isNow = state.research[0] === id;
  if (isNow && w.isResearching(state)) return { title: `Discovering ${label}`, text: HINTS[id]?.meanwhile ?? '', share: spent / ms };
  return { title: `Discover ${label}`, text: `${isNow ? '' : 'Press T and choose it. '}${HINTS[id]?.how ?? ''}`, needs: price, paid };
}

/** What can be researched next, of what the game cannot go on without. */
const nextOnes = (state: w.State) => w.DISCOVERIES.filter((d) => !d.isOptional && !isFound(state, d.id) && d.needs.every((id) => isFound(state, id)));

/** What to do next. It follows the discovery that was chosen (D86). */
export function goalOf(state: w.State): Goal {
  const has = (kind: w.BuildingKind) => state.buildings.some((b) => b.kind === kind);
  const isBusy = w.isResearching(state);
  if (!isFound(state, 'kiln')) {
    if (!has('lab') && !isBusy) return { title: 'Build a Research Lab', text: 'Gather Basalt at the outcrop, make it into Basalt Blocks by hand, then click the Lab in the build bar.', needs: w.buildingDef('lab').cost, build: 'lab' };
    return discover(state, 'kiln');
  }
  if (!has('kiln')) return { title: 'Build a Kiln', text: 'Twist Peat into Fiber Cord by hand.', needs: w.buildingDef('kiln').cost, build: 'kiln' };
  const idle = state.buildings.find((b) => w.statusOf(b) === 'needs-recipe' && !w.buildingDef(b.kind).places);
  if (idle) return { title: `Choose what the ${w.buildingDef(idle.kind).label} makes`, text: 'Right-click it, or click it and choose in its panel. It waits until then.' };
  const [chosen] = state.research;
  if (chosen) return discover(state, chosen);
  const ways = nextOnes(state);
  const [only, ...others] = ways.filter((d) => !d.isLater);
  if (only && ways.length === 1) return discover(state, only.id);
  if (only) return { title: others.length > 0 || isFound(state, 'mites') ? 'Choose what to research next' : `Discover ${only.label}`, text: 'You need both ways in the end, in any order.', ways };
  const step = stepOf(state);
  if (step) return step;
  const [next] = ways;
  if (!next) return { title: 'You made it!', text: 'The next discoveries come with the next version.' };
  if (w.goodsIn(w.lacks(w.owned(state), next.price)).length > 0) return { title: `Save up for ${next.label}`, text: next.gives ?? '', needs: next.price };
  return { title: 'You made it!', text: `This would pay for ${next.label}. It comes with the next version.`, needs: next.price };
}

const build = (kind: w.BuildingKind, text: string): Goal => ({ title: `Build a ${w.buildingDef(kind).label}`, text, needs: w.buildingDef(kind).cost, build: kind });

/** What to try out of what was discovered, the newest first. It shows at the side. */
export function stepOf(state: w.State): Goal | undefined {
  for (const [of, stepIn] of [['revival', rockyStep], ['glass', glassStep], ['capping', steamStep], ['fluids', breedingStep], ['mites', mitesStep]] as const) {
    const step = isFound(state, of) ? stepIn(state) : undefined;
    if (step) return { ...step, of };
  }
  return undefined;
}

function mitesStep(state: w.State): Goal | undefined {
  const has = (kind: w.BuildingKind) => state.buildings.some((b) => b.kind === kind);
  if (!state.badges.includes('clay')) {
    if (!has('harvester')) return build('harvester', 'Put it beside the mite burrow. Then right-click it and let Rocky catch Wild Mites.');
    if (!has('loom')) return build('loom', 'Rocky sews saddlebags in it from Fiber Cord. Then switch it to Worker Mites and harness a wild one.');
    if (!state.buildings.some((b) => b.recipe === 'dig-clay')) return build('rig', 'Put it on the clay shore and bring it Peat as fuel. It digs while Rocky or a Worker Mite works it.');
    if (state.tracks.length === 0) return { title: 'Lay a Stone Track', text: 'Click the Rig, then the Kiln. Mites load at the first and unload at the last. Every tile takes a Basalt Block, and the hoppers in the two walls take bricks.', needs: w.lineCost('track', 1), build: 'track' };
    if (!state.tracks.some((t) => w.mitesOn(t) > 0)) return { title: 'Put a Worker Mite on the track', text: 'Let Rocky make one in the Loom. Then click the track.', needs: { worker: 1 } };
    return { title: 'Let the Rig dig clay', text: 'Right-click the Rig. Rocky can work it for a while, and a Worker Mite in it digs all day. It also needs Peat as fuel.' };
  }
  if (!state.badges.includes('crew')) return { title: 'Let mites run the Kiln', text: 'Two Worker Mites work it all day, so Rocky is free again. Make them in the Loom, then click the Kiln and put them in. They eat, like those on a track.', needs: { worker: 2 } };
  if (w.BADGES.every((b) => b.after !== 'mites' || state.badges.includes(b.id))) return undefined;
  return { title: 'Let the mites do the work', text: state.badges.includes('four') ? 'Every 2 bricks take a Peat as well as Clay, so keep the Kiln supplied. A track from the Kiln to a Stockpile keeps it from filling up.' : 'They walk faster with Peat. They take it from a Stockpile at either end, or Rocky brings it.' };
}

/** After the discovery of brine and breeding. */
function breedingStep(state: w.State): Goal | undefined {
  const of = (kind: w.BuildingKind) => state.buildings.filter((b) => b.kind === kind);
  const has = (badge: w.BadgeId) => state.badges.includes(badge);
  if (has('paste') && has('bred') && has('twelve')) return undefined;
  if (of('wheel').length === 0) return build('wheel', 'It lifts brine out of the pool. Put it on the shore, where clay lies.');
  if (of('vat').length === 0) return build('vat', 'It grows paste from peat and brine. Beside the Scoop-Wheel it needs no aqueduct.');
  if (!of('wheel').some((b) => w.flowsTo(state, b).length > 0)) return { title: 'Lay a Brine Aqueduct', text: 'Click the Scoop-Wheel, then the Fungal Vat. Every tile takes one brick.', needs: w.lineCost('aqueduct', 1), build: 'aqueduct' };
  if (!has('paste')) return { title: 'Feed your mites with paste', text: 'Bring Peat to the Fungal Vat. Then click a track and bring it Nutrient Paste: its mites walk twice as fast as with Peat.', needs: { paste: 5 } };
  if (!has('bred')) {
    if (of('nursery').length === 0) return build('nursery', 'One wild mite and 3 Nutrient Paste become three tamed mites.');
    return { title: 'Breed mites', text: 'Bring a wild mite and 3 Nutrient Paste to the Nursery. Beside the burrow, a Bio-Harvester catches wild ones.', needs: { wild: 1, paste: 3 } };
  }
  return has('twelve') ? undefined : { title: 'Grow the herd', text: 'The Loom makes workers from tamed mites too: switch what it makes. Right-click a track, or a machine with a free place, to add them. All of them count together, 12 in all.' };
}

function steamStep(state: w.State): Goal | undefined {
  if (state.badges.includes('steam')) return undefined;
  if (!state.buildings.some((b) => b.kind === 'cap')) return build('cap', 'Put it on the glowing crack. It takes a minute to build and needs neither fuel nor a worker.');
  return { title: 'Lay a Steam Conduit', text: 'Click the cap, then a Kiln, Rig or Glass Furnace. It burns no Peat from then on.', needs: w.lineCost('conduit', 1), build: 'conduit' };
}

function glassStep(state: w.State): Goal | undefined {
  if (state.badges.includes('glass')) return undefined;
  if (!state.buildings.some((b) => b.kind === 'furnace')) return build('furnace', 'It turns Quartz Grit into glass, with steam or Peat to heat it.');
  return { title: 'Blow a Glass Ampoule', text: 'Bring grit to the Glass Furnace, and let Rocky or a mite work it.', needs: { grit: 2 } };
}

/** From the discovery of the solvent on, until two Rockies work. */
function rockyStep(state: w.State): Goal | undefined {
  if (state.shell) {
    if (w.owned(state).solvent) return { title: 'Free the second Rocky', text: 'Right-click its shell, near the edge of the land. Rocky fetches the solvent and pours it over the crust.', needs: { solvent: 1 } };
    const vat = state.buildings.find((b) => b.recipe === 'solvent');
    if (vat) return { title: 'Brew Revival Solvent', text: 'Right-click that Fungal Vat and fill it up. It takes 10 seconds.', needs: w.recipeDef('solvent')!.needs };
    return { title: 'Brew Revival Solvent', text: 'Right-click the Fungal Vat and switch it to Revival Solvent. Paste that it holds is used for it, so Rocky only brings the sealant.', needs: w.recipeDef('solvent')!.needs };
  }
  return state.badges.includes('pair') ? undefined : { title: 'Build with both Rockies', text: `Q changes between them. Let one build something and send the other one there. Without orders, and within ${w.HELP_RANGE} tiles, it helps: twice as fast. They share goods through Stockpiles.` };
}

const plainText = (text: string) => text.replaceAll('&', '&amp;');

const goalBody = (state: w.State, { text, needs, paid = {}, share, ways, of }: Goal): string => {
  const badges = w.BADGES.filter(({ after }) => after === of);
  return `<p>${text}</p>${(ways ?? []).map((d) => `<p><b>${d.branch}: ${plainText(d.label)}.</b> ${d.gives}${d.isLater ? ' Next version.' : ''}</p>`).join('')}${ways ? `<div class="row">${button({ type: 'tree' }, 'Choose (T)')}</div>` : ''}${needs ? `<div class="row">${chips(needs, w.plus(w.owned(state), paid))}</div>` : ''}${share === undefined ? '' : bar(share)}${badges.length > 0 ? `<div class="row">${badges.map(({ id, label }) => badge(state, id, label)).join('')}</div>` : ''}`;
};

export function goalPanel(state: w.State): string {
  const goal = goalOf(state);
  return `<h1>${plainText(goal.title)}</h1>${goalBody(state, goal)}`;
}

/** What to try of the last discoveries, at the side, so that the goal does not cover the map. Nothing if it is the goal itself. */
export function stepPanel(state: w.State): string {
  const step = stepOf(state);
  return !step || step.title === goalOf(state).title ? '' : `<p class="quiet">Meanwhile</p><h2>${step.title}</h2>${goalBody(state, step)}`;
}

function badge(state: w.State, id: w.BadgeId, label: string): string {
  const isDone = state.badges.includes(id);
  const count = isDone ? undefined : w.badgeCount(state, id);
  return `<span class="badge${isDone ? ' done' : ''}">${isDone ? '✓' : '○'} ${label}${count ? ` <b>${count.now} / ${count.goal}</b>` : ''}</span>`;
}

/** What the Labs do now, in a few words. */
function researchText(state: w.State): string {
  const [id] = state.research;
  if (!id) return 'Nothing chosen';
  if (w.isResearching(state)) return 'The Labs work on it';
  const missing = w.unpaid(state, id);
  return w.goodsIn(missing).length > 0 ? 'Waits for goods' : 'Needs a Research Lab';
}
/** How far the discovery of now is: the time, once all of its price is in. */
const shareOf = (state: w.State, id: w.DiscoveryId) => w.studyOf(state, id).ms / w.discoveryDef(id).ms;

/** What is researched now, always on the screen. A click opens the tree. */
export function researchPanel(state: w.State, { isTree }: View): string {
  const [id] = state.research;
  return `${button({ type: 'tree' }, `<span class="grow">Research<small>${id ? plainText(w.discoveryDef(id).label) : 'Choose a discovery'}</small></span><kbd>T</kbd>`, { isOn: isTree, css: 'open' })}${id ? `<p class="quiet">${researchText(state)}</p>${w.isResearching(state) ? bar(shareOf(state, id)) : `<div class="row">${chips(w.discoveryDef(id).price, w.studyOf(state, id).paid)}</div>`}` : ''}`;
}

/** The size of one discovery in the tree, and the room between two, in pixels. */
const NODE = { width: 204, height: 190, x: 32, y: 12 };
/** Where a discovery stands: in the column after the last one that it needs, and in the row of its branch. */
export function placeInTree(id: w.DiscoveryId): { readonly column: number; readonly row: number } {
  const { needs, branch, isOptional } = w.discoveryDef(id);
  return { column: needs.reduce((most, n) => Math.max(most, placeInTree(n).column + 1), 0), row: isOptional ? 2 : branch === 'Life' ? 0 : branch === 'Heat' ? 1 : 0.5 };
}

/** All discoveries, as a tree that is drawn from what each of them needs (D85, D86). */
export function treePanel(state: w.State, { isTree }: View): string {
  if (!isTree) return '';
  const at = (id: w.DiscoveryId) => {
    const { column, row } = placeInTree(id);
    return { x: column * (NODE.width + NODE.x), y: row * (NODE.height + NODE.y) };
  };
  const all = w.DISCOVERIES.map(({ id }) => at(id));
  const [wide, high] = [Math.max(...all.map(({ x }) => x)) + NODE.width, Math.max(...all.map(({ y }) => y)) + NODE.height];
  const lines = w.DISCOVERIES.flatMap(({ id, needs }) => needs.map((n) => {
    const [a, b] = [at(n), at(id)];
    const [x, y, to] = [a.x + NODE.width, a.y + NODE.height / 2, b.y + NODE.height / 2];
    return `<path class="${isFound(state, n) ? 'found' : ''}" d="M${x} ${y}H${b.x - NODE.x / 2}V${to}H${b.x}" />`;
  }));
  const nodes = w.DISCOVERIES.map((d) => {
    const { id } = d;
    const { x, y } = at(id);
    const place = state.research.indexOf(id);
    const { paid } = w.studyOf(state, id);
    const isOpen = d.needs.every((n) => isFound(state, n));
    const badges = w.BADGES.filter((b) => b.after === id);
    const [css, status] = isFound(state, id) ? ['found', `✓ Discovered${badges.length > 0 ? `, ${badges.filter((b) => state.badges.includes(b.id)).length} of ${badges.length} goals` : ''}`]
      : d.isLater ? ['later', 'Next version']
      : place === 0 ? ['now', researchText(state)]
      : place > 0 ? ['planned', `Number ${place + 1} in the line`]
      : isOpen ? ['free', ''] : ['locked', ''];
    const leave = place >= 0 ? button({ type: 'drop', discovery: id }, '×', { title: 'Leave it out' }) : '';
    const buttons = isFound(state, id) || d.isLater ? '' : place === 0 ? `${ask(state, { type: 'deliver' }, 'Bring goods')}${leave}`
      : `${ask(state, { type: 'research', discovery: id }, 'Research')}${place > 0 ? leave : state.research.length > 0 ? ask(state, { type: 'line-up', discovery: id }, 'Line up') : ''}`;
    const price = isFound(state, id) ? '' : `<div class="row">${chips(d.price, place === 0 ? paid : w.plus(w.owned(state), paid))}</div>`;
    return `<article class="node ${css}" style="left: ${x}px; top: ${y}px"${badges.length > 0 ? ` title="${badges.map((b) => `${state.badges.includes(b.id) ? '✓' : '○'} ${b.label}`).join('&#10;')}"` : ''}><b>${plainText(d.label)}</b><small>${[d.branch, d.isOptional ? 'Optional' : ''].filter(Boolean).join()}</small><p>${d.unlocks}</p><div class="foot">${price}${status ? `<span class="status">${status}</span>` : ''}${place === 0 && w.isResearching(state) ? bar(shareOf(state, id)) : buttons && `<div class="row">${buttons}</div>`}</div></article>`;
  });
  return `${button({ type: 'tree' }, '×', { title: 'Close (Esc)', css: 'close' })}<h1>Research</h1><p class="quiet">All Research Labs work on one discovery together. It starts by itself once its goods are in, and keeps them if you change to another one.</p>
<div class="tree" style="width: ${wide}px; height: ${high}px"><svg width="${wide}" height="${high}" aria-hidden="true">${lines.join('')}</svg>${nodes.join('')}</div>`;
}

const kindOfLine = (state: w.State, id: number): w.LineKind => (state.tracks.some((t) => t.id === id) ? 'track' : state.aqueducts.find((a) => a.id === id)?.kind ?? 'aqueduct');

/** What a job is, in a few words. */
export function jobText(state: w.State, job: w.Job): string {
  const at = (id: number) => w.buildingDef(state.buildings.find((b) => b.id === id)!.kind).label;
  switch (job.type) {
    case 'walk': return 'Walk';
    case 'gather': return `Gather ${w.goodDef(job.good).label}, ${job.done} of ${job.count}`;
    case 'craft': return `Make ${w.goodDef(w.goodsIn(w.recipeDef(job.recipe)!.gives)[0]![0]).label}, ${job.done} made`;
    case 'build': return `Build the ${w.buildingDef(job.kind).label}`;
    case 'fill': return `Bring ${w.inWords(job.goods)} to the ${at(job.building)}`;
    case 'work': {
      return `Work the ${at(job.building)}: ${w.goodDef(w.goodsIn(w.recipeDef(job.recipe)!.gives)[0]![0]).label}, ${job.done} of ${job.count} rounds`;
    }
    case 'staff': return `Put ${job.amount} ${job.amount === 1 ? 'mite' : 'mites'} into the ${at(job.building)}`;
    case 'dismiss': return `Take ${job.amount} ${job.amount === 1 ? 'mite' : 'mites'} out of the ${at(job.building)}`;
    case 'serve': return `Bring ${job.amount} ${w.goodDef(job.good).label} to the crew of the ${at(job.building)}`;
    case 'revive': return 'Free the second Rocky';
    case 'deliver': return `Bring goods for ${w.discoveryDef(job.discovery).label}`;
    case 'stow': return `Put ${w.goodDef(job.good).label} into the ${at(job.building)}`;
    case 'take': return `Take ${w.goodDef(job.good).label} from the ${at(job.building)}`;
    case 'realize': {
      const left = state.plan.filter((g) => job.ghosts.includes(g.id)).length;
      return `Build the plan, ${left} ${left === 1 ? 'part' : 'parts'} left`;
    }
    case 'collect': return 'Pick up what lies on the ground';
    case 'remove': return `Take down the ${at(job.building)}`;
    case 'track': return job.hexes.length === 0 ? 'Join the track to a building' : `Lay ${job.isBranch ? 'a branch' : 'track'}, ${job.done} of ${job.hexes.length}`;
    case 'reroute': return `Change the route of the ${w.LINES[kindOfLine(state, job.line)].name}`;
    case 'aqueduct':
    case 'conduit': return `Lay ${w.LINES[job.type].name}, ${job.done} of ${job.hexes.length}`;
    case 'drain': return `Take up the ${w.LINES[kindOfLine(state, job.aqueduct)].name}`;
    case 'deepen': return 'Make the Stockpile deeper';
    case 'equip': return `Bring ${job.amount} ${job.amount === 1 ? 'pannier' : 'panniers'} to the track`;
    case 'assign': return `Put ${job.amount} ${job.amount === 1 ? 'mite' : 'mites'} on the track`;
    case 'recall': return `Take ${job.amount} ${job.amount === 1 ? 'mite' : 'mites'} off the track`;
    case 'feed': return `Bring ${job.amount} ${w.goodDef(job.good).label} to the track`;
    case 'lift': return 'Take up the track';
  }
}

/** The stacks in the pack, one for each slot. */
export const slotsOf = (pack: w.Goods): { readonly good: w.GoodId; readonly count: number }[] =>
  w.goodsIn(pack).flatMap(([good, n]) => {
    const { stack } = w.goodDef(good);
    return Array.from({ length: Math.ceil(n / stack) }, (_, i) => ({ good, count: Math.min(stack, n - i * stack) }));
  });

export function rockyPanel(state: w.State, { picked }: View): string {
  const slots = slotsOf(state.rocky.pack);
  const held = picked && state.rocky.pack[picked] ? picked : null;
  const cells = Array.from({ length: w.PACK_SLOTS }, (_, i) => {
    const slot = slots[i];
    return slot ? button({ type: 'pick', good: slot.good }, `<img src="${GOOD_ICONS[slot.good]}" alt="${w.goodDef(slot.good).label}" /><b>${slot.count}</b>`, { css: 'slot', isOn: slot.good === held, title: w.goodDef(slot.good).label })
      : '<button type="button" class="slot" aria-disabled="true" aria-label="Empty slot"></button>';
  });
  const byHand = w.RECIPES.filter((r) => r.madeIn === 'hand' && (r.id !== 'silk-cord' || state.discoveries.includes('mites'))).map((recipe) => {
    const [good] = w.goodsIn(recipe.gives)[0]!;
    const label = `${icon(good)}<span>${w.goodDef(good).label}<small>${w.inWords(recipe.needs)}, ${recipe.ms / 1000} s</small></span>`;
    // It is chosen until all goods in the pack are used up (Marcin, D91). A second click ends it.
    const job = state.jobs.findLast((j) => j.type === 'craft' && j.recipe === recipe.id);
    if (job) return button({ type: 'cancel', job: job.id }, label, { css: 'recipe', isOn: true, title: 'Stop' });
    const order: w.Order = { type: 'craft', recipe: recipe.id };
    const outcome = w.order(state, order);
    return button(order, label, { css: 'recipe', isOn: false, refusal: outcome.ok ? undefined : outcome.reason, title: 'Makes all that the goods in the pack are enough for' });
  });
  const jobs = state.jobs.map((job, i) =>
    `<div class="row"><span class="grow">${jobText(state, job)}</span>${button({ type: 'cancel', job: job.id }, '×', { title: 'Cancel' })}</div>${i === 0 ? bar(progressOf(state) ?? 0) : ''}`);
  const rockies = state.other && [state, w.switched(state)].sort((a, b) => a.rocky.id - b.rocky.id).map((s) => {
    const [first] = s.jobs;
    const isHelping = w.isHelped(w.switched(s));
    return button(s === state ? { type: 'leave' } : { type: 'switch' }, `<b>Rocky ${s.rocky.id}</b><small>${first ? jobText(s, first) : isHelping ? 'Helps to build' : 'No orders'}</small>`, { isOn: s === state, css: 'who', ...(s === state ? {} : { title: 'Give orders to this one (Q)' }) });
  });
  return `<div>${rockies ? `<div class="whos">${rockies.join('')}</div>` : ''}<h2>${state.other ? `Pack of Rocky ${state.rocky.id}` : 'Rocky’s pack'}</h2><div class="slots">${cells.join('')}</div>
${held ? `<div class="row"><span class="grow">${state.rocky.pack[held]} ${w.goodDef(held).label}</span>${button({ type: 'discard', good: held }, 'Throw away')}</div>` : ''}</div>
<div><h2>Make by hand</h2>${byHand.join('')}</div>
<div><h2>Orders</h2><div class="orders">${w.isHelped(state) ? '<p>Both work on it, twice as fast.</p>' : ''}${jobs.length > 0 ? jobs.join('') : '<p class="quiet">None. Left-click open ground to send Rocky there. Right-click anything for what Rocky can do.</p>'}</div></div>`;
}

export const gamePanel = ({ isRestarting }: View): string =>
  (isRestarting ? `<span>Lose this game?</span>${button({ type: 'restart' }, 'Start over')}${button({ type: 'leave' }, 'Keep it')}` : button({ type: 'ask-restart' }, 'New game'));

const named = (goods: readonly w.GoodId[]) => goods.map((id) => w.goodDef(id).label).join(' and ');
/** What a machine is full of when it cannot go on. */
const madeBy = (building: w.Building) => named(w.goodsIn(w.recipeDef(building.recipe!)!.gives).map(([id]) => id));

function statusText(state: w.State, building: w.Building): string {
  const status = w.statusNow(state, building);
  if (w.isByHand(state, building) && status === 'working') return 'Rocky works here';
  if (status === 'needs-recipe') return 'Choose what it makes';
  if (status === 'needs-worker') return 'Stopped: nobody works here';
  return status === 'working' ? 'Working' : status === 'full' ? `Full of ${madeBy(building)}${building.kind === 'wheel' ? '' : ': take some out'}` : `Stopped: it needs ${named(w.missingIn(building))}`;
}

/** Why the mites of a track and its branches wait with nothing to do, or nothing if they walk. */
export function waitText(state: w.State, track: w.Track): string | undefined {
  const all = w.teamAt(state, track);
  // Loose ends are no fault, and the panel names them already.
  const team = all.filter((t) => t.to.building !== w.NOWHERE);
  if (team.length === 0 || all[0]!.from.building === w.NOWHERE) return undefined;
  if (all.length === 1) return waitOn(state, track, track.back, track.hexes.length * TILE);
  const lengths = team.map((t) => w.fullWay(state.tracks, t)!.hexes.length * TILE);
  // All of them wait at the start, whichever way they came back.
  const waiting = all.flatMap((t) => t.back.filter((m) => m.at >= w.fullWay(state.tracks, t)!.hexes.length * TILE));
  const stuck = team.findIndex((t, i) => t.out[0]?.good && t.out[0].at >= lengths[i]! && t.to.waitMs === 0);
  if (stuck >= 0) return waitOn(state, { ...team[stuck]!, from: all[0]!.from }, [], lengths[stuck]!);
  // While one end still takes something they go on.
  const texts = waiting.length === 0 ? [] : team.map((t, i) => waitOn(state, { ...t, from: all[0]!.from }, [{ ...waiting[0]!, at: lengths[i]! }], lengths[i]!));
  return texts.includes(undefined) ? undefined : texts[0];
}
function waitOn(state: w.State, track: w.Track, back: readonly w.TrackMite[], end: number): string | undefined {
  const [from, to] = [track.from, track.to].map((end) => state.buildings.find((b) => b.id === end.building)!) as [w.Building, w.Building];
  const [source, goal] = [w.buildingDef(from.kind).label, w.buildingDef(to.kind).label];
  const [full, empty] = [track.out[0], back[0]];
  const isStuck = full?.good && full.at >= end && track.to.waitMs === 0;
  if (!isStuck && !(empty && empty.at >= end && track.from.waitMs === 0)) return undefined;
  const ready = w.goodsIn(w.readyIn(from)).map(([id]) => id);
  const carried = isStuck ? [full.good!] : ready.filter((id) => to.kind === 'stockpile' || w.takesIn(state, to).includes(id));
  if (to.kind === 'lab' && ready.length > 0 && !carried.some((id) => w.roomIn(state, to, id) > 0)) return state.research.length === 0 ? 'Mites wait: no discovery is chosen. Press T' : `Mites wait: the research needs no ${named(isStuck ? carried : ready)} now`;
  if (carried.length === 0) {
    if (ready.length > 0) return `Mites wait: the ${goal} does not use ${named(ready)} for what it makes now`;
    return `Mites wait: nothing lies ready at the ${source}${w.statusNow(state, from) === 'needs-goods' ? `, because it needs ${named(w.missingIn(from))}` : w.statusNow(state, from) === 'needs-worker' ? ', because nobody works there' : ''}`;
  }
  if (carried.some((id) => w.roomIn(state, to, id) > 0) && !isStuck) return undefined; // the next one is about to load
  const status = w.statusNow(state, to);
  if (status === 'needs-worker') return `Mites wait: the ${goal} has enough ${named(carried)}, but nobody works it`;
  if (status === 'needs-goods') return `Mites wait: the ${goal} has enough ${named(carried)}, but it needs ${named(w.missingIn(to))}`;
  if (status === 'full') return `Mites wait: the ${goal} is full of ${madeBy(to)}. Take some out, or lay a track from it to a Stockpile`;
  return status === 'working' ? `Mites wait: the ${goal} has enough ${named(carried)} for now` : `Mites wait: the ${goal} has no room for ${named(carried)}`;
}

/** For example "7 tiles, 1 underpass". */
const lengthOf = (way: w.Way): string => {
  const [tiles, tunnels] = [way.hexes.length, w.tunnelsOf(way)];
  return `${tiles} ${tiles === 1 ? 'tile' : 'tiles'}${tunnels === 0 ? '' : `, ${tunnels} ${tunnels === 1 ? 'underpass' : 'underpasses'}`}`;
};

/** A track, its mites and what they eat. */
function trackPanel(state: w.State, clicked: w.Track): string {
  const { id } = clicked;
  const team = w.teamAt(state, clicked);
  const track = w.wholeTrack(state, clicked);
  const speed = w.percentOf(track);
  const food = (held: number, good: w.FoodId, label: string, about: string) =>
    `<div class="row">${icon(good)}<span class="grow">${held} ${label}<small>${about}</small></span>${ask(state, { type: 'feed', track: id, good, amount: 5 }, '+5')}</div>`;
  const count = w.mitesOn(track);
  const perMinute = Math.round(w.teamFlow(state, clicked));
  const [source, goal] = [nameAt(state, track.from.building), nameAt(state, clicked.to.building)];
  const waits = waitText(state, track);
  const canTurn = team.length === 1 && w.order(state, { type: 'reverse', track: id }).ok;
  const begins = track.from.building === w.NOWHERE ? 'Nothing loads here yet' : `Mites load at the <b>${source}</b>`;
  const isLoose = track.from.building === w.NOWHERE || clicked.to.building === w.NOWHERE;
  const ends = team.map((t) => `<div class="row"><span class="grow">${nameAt(state, t.to.building)}<small>${t.hexes.length === 0 ? 'Right at the fork' : lengthOf(t)}${t.trunk ? '' : ', from the start'}</small></span>${button({ type: 'choose', hex: state.buildings.find((b) => b.id === t.to.building)?.hex ?? t.hexes.at(-1)! }, 'Show')}${ask(state, { type: 'lift', track: t.id }, 'Take up')}</div>`);
  return `<h2>Stone Track</h2>${team.length > 1 ? `<p class="quiet">${begins}. They go in turns to the ends that need something.</p>${ends.join('')}` : isLoose ? '' : `<p class="quiet">${begins} and unload at the <b>${goal}</b>, the way of the arrows. Another track can begin at any tile of it.</p>`}${loosePart(state, clicked)}
<div class="row"${team.length > 1 ? ' hidden' : ''}><span class="grow">${lengthOf(clicked)}</span>${canTurn ? ask(state, { type: 'reverse', track: id }, 'Reverse') : ''}</div>
<div class="row">${icon('worker')}<span class="grow">${count} Worker ${count === 1 ? 'Mite' : 'Mites'}<small>${count > 0 ? `carry up to ${perMinute} a minute` : 'Rocky brings them from the Loom'}</small></span>${ask(state, { type: 'recall', track: id, amount: 1 }, '−1')}${ask(state, { type: 'assign', track: id, amount: 1 }, '+1')}${ask(state, { type: 'assign', track: id, amount: 5 }, '+5')}</div>
${isFound(state, 'pannier') || w.panniersOn(track) > 0 ? `<div class="row">${icon('pannier')}<span class="grow">${w.panniersOn(track)} of ${count} with a pannier<small>They carry 5 instead of 2</small></span>${ask(state, { type: 'equip', track: id, amount: 1 }, '+1')}${ask(state, { type: 'equip', track: id, amount: 5 }, '+5')}</div>` : ''}${food(track.food, 'peat', 'Peat', 'Half speed')}${state.discoveries.includes('fluids') || track.paste > 0 ? food(track.paste, 'paste', 'Nutrient Paste', 'Full speed') : ''}<p class="quiet">${speed === 100 ? 'They eat paste and walk at full speed.' : speed === w.PEAT_PERCENT ? 'They eat Peat and walk at half speed.' : 'They are hungry and walk at a quarter of full speed.'}</p>
${waits ? `<p><b>${waits}</b></p>` : ''}
<div class="row">${button({ type: 'route', line: id }, 'Change route')}${team.length > 1 ? '' : ask(state, { type: 'lift', track: id }, 'Take up')}<span class="quiet">${team.length > 1 ? 'Of the part that you clicked' : 'Its price is lost. Its mites and their food stay on the ground'}</span></div>`;
}

/** The name of the building at an end of a line, which may be a loose one. */
const nameAt = (state: w.State, id: number) => {
  const building = state.buildings.find((b) => b.id === id);
  return building ? w.buildingDef(building.kind).label : 'Not connected';
};
/** What can be done with the loose ends of a line. It is the normal state of one that is being planned, so it is said quietly. */
function loosePart(state: w.State, line: w.Track | w.Aqueduct): string {
  const ends = w.looseEndsOf(line);
  if (ends.length === 0) return '';
  const [from, to] = w.buildingsOf(line);
  const joined = [from && `begins at the <b>${nameAt(state, from)}</b>`, to && `ends at the <b>${nameAt(state, to)}</b>`].filter(Boolean);
  return `<p class="quiet">${joined.length > 0 ? `It ${joined.join()}. The other end is not connected: drag it to a building, or go on from it.` : 'Not connected: drag an end to a building, or go on from it.'}</p><div class="row">${ends.map(({ hex, atStart }) => button({ type: 'continue', hex }, ends.length === 1 ? 'Continue' : atStart ? 'Continue its start' : 'Continue its end')).join('')}</div>`;
}
/** What lies on the ground on a tile (D94). */
function heapPart(state: w.State, hex: Axial): string {
  const heap = w.heapAt(state, hex);
  if (!heap) return '';
  const order: w.Order = { type: 'collect', hex };
  return `<h2>On the ground</h2><div class="row">${chips(heap.goods)}</div><div class="row">${ask(state, order, 'Pick up')}<span class="quiet">As much as fits into the pack</span></div>${reasons(state, [order])}<p class="quiet">It keeps. Nothing can be built here until it is gone.</p>`;
}
/** A line to go on with from a loose end: what is drawn then. */
export function gripOf(state: w.State, grip: w.Grip): Pick<View, 'placing' | 'points' | 'grip'> {
  const { hexes } = [...state.tracks, ...state.aqueducts].find((l) => l.id === grip.line)!;
  return { placing: kindOfLine(state, grip.line), points: grip.atStart ? [...hexes].reverse() : hexes, grip };
}

function aqueductPanel(state: w.State, aqueduct: w.Aqueduct): string {
  const { id, from, to } = aqueduct;
  const { label } = w.LINES[aqueduct.kind ?? 'aqueduct'];
  const isLoose = w.looseEndsOf(aqueduct).length > 0;
  return `<h2>${label}</h2><p class="quiet">${isLoose ? '' : `${aqueduct.kind ? 'Steam' : 'Brine'} flows from the <b>${nameAt(state, from)}</b> to the <b>${nameAt(state, to)}</b>, `}${lengthOf(aqueduct)}.</p>${loosePart(state, aqueduct)}
<div class="row">${button({ type: 'route', line: id }, 'Change route')}${ask(state, { type: 'drain', aqueduct: id }, 'Take up')}<span class="quiet">Its price is lost</span></div>`;
}

/** What a machine can make now. */
const choicesOf = (state: w.State, { kind, hex }: w.Building) => w.choicesAt(state, kind, hex);
export const recipeName = (r: w.Recipe): string => r.label ?? w.goodDef(w.goodsIn(r.gives)[0]![0]).label;

/** Pasting is the same as choosing the recipe by hand. Gives the order, or why there is none. */
export function pasteOrder(building: w.Building, copied: View['copied']): w.Order | string {
  if (!copied) return 'Copy the settings of a machine first';
  if (copied.kind !== building.kind) return `These settings are for a ${w.buildingDef(copied.kind).label}`;
  return { type: 'recipe', building: building.id, recipe: copied.recipe };
}

/** Turns what has a direction to the next one that is free, to the right or to the left. Directions count to the left. */
export function turnOf(state: w.State, { id, facing = 0 }: w.Building, isLeft = false): w.Order {
  const all = [1, 2, 3, 4, 5].map((n): w.Order => ({ type: 'turn', building: id, facing: (facing + (isLeft ? n : 6 - n)) % 6 }));
  return all.find((order) => w.order(state, order).ok) ?? all[0]!;
}

/** Who works a machine: mites and what they eat, and Rocky. */
function crewSection(state: w.State, building: w.Building): string {
  const { id, kind, crew } = building;
  const { places } = w.buildingDef(kind);
  if (!crew || !places) return '';
  const byHand = `<div class="row">${ROCKY_ICON}<span class="grow">Rocky<small>Works rounds</small></span>${[1, 5, 10].map((count) => ask(state, { type: 'work', building: id, count }, String(count))).join('')}</div>`;
  if (!state.discoveries.includes('mites')) return section('Crew', byHand);
  const food = (held: number, good: w.FoodId) => `<div class="row">${icon(good)}<span class="grow">${w.goodDef(good).label}<small>${held} / ${w.LARDER} to eat${beside(state, building, good, crew.mites > 0 && !(building.recipe && w.usesOf(w.recipeDef(building.recipe)!).includes(good)))}</small></span>${ask(state, { type: 'serve', building: id, good, amount: 5 }, '+5')}</div>`;
  const eats = w.percentOf(crew);
  const mood = crew.mites === 0 ? (places === 1 ? 'One mite works here all day.' : 'One mite gives half speed, two full speed.')
    : `${eats === 100 ? 'They eat paste.' : eats === w.PEAT_PERCENT ? 'They eat Peat, which halves their speed.' : 'They are hungry, which leaves a quarter of their speed.'} Speed: ${w.speedOf(building)}%`;
  return section('Crew', `<div class="row">${icon('worker')}<span class="grow">${crew.mites} of ${places} ${places === 1 ? 'mite' : 'mites'}</span>${ask(state, { type: 'dismiss', building: id, amount: 1 }, '−1')}${ask(state, { type: 'staff', building: id, amount: 1 }, '+1')}</div>
${food(crew.food, 'peat')}${state.discoveries.includes('fluids') || crew.paste > 0 ? food(crew.paste, 'paste') : ''}<p class="quiet">${mood}</p>${byHand}`);
}

const ROCKY_ICON = `<img class="icon" src="${WASTE_ART.robots[0].sprite.src}" alt="" />`;
const section = (title: string, body: string) => `<section class="part ${title.toLowerCase()}" aria-label="${title}"><h2>${title}</h2>${body}</section>`;

/** Marks a good that a Stockpile beside the machine brings or takes. */
function beside(state: w.State, building: w.Building, good: w.GoodId, isOn = true): string {
  const join = isOn && w.joinsOf(state, building).find((j) => j.good === good);
  return join ? `, <b class="join">${join.way === 'in' ? 'from' : 'to'} the Stockpile beside it</b>` : '';
}

/** Without a crew Rocky stays and works what it brings. */
const fillText = ({ crew }: w.Building): string => (crew?.mites === 0 ? 'Fill and work' : 'Fill up');

/** What a machine has to work with, what it can make of it, and what it has made, always in this order. */
function productionSection(state: w.State, building: w.Building): string {
  const { id, stock } = building;
  const recipe = building.recipe ? w.recipeDef(building.recipe)! : undefined;
  const uses = recipe ? w.usesOf(recipe) : [];
  const room = w.inputsOf(building);
  // Peat that lies in a machine on steam still shows.
  const isHot = !!recipe && w.isHeated(recipe) && w.isSteamed(state, building);
  const materials = uses.filter((good) => !(isHot && good === 'peat' && !stock.peat)).map((good) => `<div class="row">${icon(good)}<span class="grow">${w.goodDef(good).label}<small>${stock[good] ?? 0} / ${room[good]}${recipe!.isFuelled && good === 'peat' ? ', as fuel' : ''}${w.isFluid(good) ? `, through ${w.LINES[w.lineFor(good)].a}` : beside(state, building, good)}</small></span></div>`);
  if (isHot) materials.unshift(`<div class="row">${icon('steam')}<span class="grow">Steam<small>${stock.steam ?? 0} / ${room.steam}, instead of Peat</small></span></div>`);
  const isFillable = uses.some((good) => !w.isFluid(good));
  const recipes = choicesOf(state, building).map((r) => {
    const from = w.usesOf(r).length === 0 ? '' : `${w.goodsIn(r.needs).length === 0 ? '' : `${w.inWords(r.needs)} give `}`;
    const about = `${from}${w.goodsIn(r.gives)[0]![1]} in ${r.ms / 1000} s${r.isFuelled ? `, 1 Peat for ${w.FUEL_ROUNDS}` : ''}`;
    return `${button({ type: 'recipe', building: id, recipe: r.id }, `${icon(w.goodsIn(r.gives)[0]![0])}<span>${recipeName(r)}<small>${about}</small></span>`, { isOn: r === recipe, css: 'recipe' })}${r === recipe ? bar(building.workedMs / r.ms) : ''}`;
  });
  const ready = w.readyIn(building);
  const made = recipe ? w.goodsIn(recipe.gives).map(([good]) => good) : [];
  const outputs = [...made, ...w.goodsIn(ready).map(([good]) => good).filter((good) => !made.includes(good))].map((good) =>
    `<div class="row">${icon(good)}<span class="grow">${w.goodDef(good).label}<small>${stock[good] ?? 0}${made.includes(good) ? ` / ${recipe!.isOnce ? 1 : w.MACHINE_ROOM}` : ' left over'}${beside(state, building, good)}</small></span>${w.isFluid(good) ? '' : ask(state, { type: 'take', building: id, good }, 'Take')}</div>`);
  const none = (text: string) => `<p class="quiet">${text}</p>`;
  return section('Production', `<h3><span class="grow">Materials</span>${isFillable ? ask(state, { type: 'fill', building: id }, fillText(building)) : ''}</h3>${materials.join('') || none(recipe ? 'It needs none.' : 'Choose a recipe first.')}
<h3>${recipes.length === 1 ? 'Recipe' : 'Recipes'}</h3>${recipes.join('')}
<h3>Output</h3>${outputs.join('') || none('Nothing yet.')}`);
}

/** The Stockpiles that touch a machine, or the machines that touch a Stockpile, and what passes between them. */
function joinPanel(state: w.State, building: w.Building): string {
  const row = (text: string, { good }: w.Join, hex: Axial) => `<div class="row">${good ? icon(good) : ''}<span class="grow">${text}</span>${button({ type: 'choose', hex }, 'Show')}</div>`;
  const nameOf = (good: w.GoodId) => w.goodDef(good).label;
  const rows = building.kind === 'stockpile'
    ? state.buildings.flatMap((machine) => w.joinsOf(state, machine).filter((j) => j.pile === building).map((j) => {
      const { label } = w.buildingDef(machine.kind);
      return row(!j.good ? `Touches the ${label}, but has nothing for it` : j.way === 'in' ? `Supplies the ${label}` : `Takes ${nameOf(j.good)} from the ${label}`, j, machine.hex);
    }))
    : w.joinsOf(state, building).filter((j) => !j.good).map((j) => row('A Stockpile with nothing for it', j, j.pile.hex));
  if (rows.length === 0) return '';
  return `<h2>${building.kind === 'stockpile' ? 'Machines beside it' : 'Stockpiles beside it'}</h2>${rows.join('')}`;
}

function buildingPanel(state: w.State, building: w.Building): string {
  const def = w.buildingDef(building.kind);
  const isMachine = w.recipesAt(state.seed, building.kind, building.hex).length > 0;
  const head = `<h2>${def.label}</h2>${isMachine ? `<p><b>${statusText(state, building)}</b></p>` : ''}<p class="quiet">${def.about}</p>`;
  const parts: string[] = [];
  if (!isMachine) for (const [good, n] of w.goodsIn(w.readyIn(building))) parts.push(`<div class="row">${icon(good)}<span class="grow">${n} ${w.goodDef(good).label}</span>${ask(state, { type: 'take', building: building.id, good }, 'Take')}</div>`);
  if (building.kind === 'stockpile') {
    const stowable = w.goodsIn(state.rocky.pack).filter(([good]) => w.stockpileRoom(building, good) > 0);
    parts.push(...stowable.map(([good, n]) => `<div class="row">${icon(good)}<span class="grow">${n} ${w.goodDef(good).label} in the pack</span>${ask(state, { type: 'stow', building: building.id, good }, 'Put in')}</div>`));
    const held = w.goodsIn(building.stock)[0];
    parts.unshift(`<p class="quiet">Holds ${held ? `${held[1]} of ` : ''}${building.isDeep ? w.DEEP_ROOM : w.STOCKPILE_ROOM}.</p>`);
    if (!building.isDeep && isFound(state, 'deep')) parts.push(`<div class="row"><span class="grow">${chips(w.DEEP_COST)}</span>${ask(state, { type: 'deepen', building: building.id }, `Deepen to ${w.DEEP_ROOM}`)}</div>`);
    if (stowable.length === 0 && w.goodsIn(building.stock).length === 0) parts.push('<p>Empty. Rocky has nothing to put in.</p>');
  }
  if (building.kind === 'lab') {
    const [id, ...later] = state.research;
    const labs = state.buildings.filter((b) => b.kind === 'lab').length;
    parts.push(`<h2>${id ? plainText(w.discoveryDef(id).label) : 'Research'}</h2><p><b>${researchText(state)}</b></p>`);
    if (id && w.isResearching(state)) parts.push(bar(shareOf(state, id)));
    else if (id) parts.push(`<div class="row"><span class="grow">${chips(w.discoveryDef(id).price, w.studyOf(state, id).paid)}</span>${ask(state, { type: 'deliver' }, 'Bring goods')}</div>`);
    if (later.length > 0) parts.push(`<p class="quiet">Then ${later.map((d) => plainText(w.discoveryDef(d).label)).join(', ')}</p>`);
    parts.push(`<div class="row">${button({ type: 'tree' }, 'All discoveries (T)')}</div><p class="quiet">${labs === 1 ? 'A second Lab makes research twice as fast.' : `${labs} Labs work together, ${labs} times as fast.`} Tracks, and a Stockpile that touches it, bring goods too.</p>`);
  }
  const lines = w.aqueductsOf(state, building.id);
  const flows = ['wheel', 'vat', 'cistern', 'cap'].includes(building.kind);
  if (flows || lines.length > 0) {
    const [to, from] = [w.flowsTo(state, building), state.buildings.filter((b) => b !== building && w.flowsTo(state, b).includes(building))];
    const names = (all: readonly w.Building[]) => [...new Set(all.map((b) => b.kind))].map((kind) => `${all.filter((b) => b.kind === kind).length} ${w.buildingDef(kind).label}`).join(' and ');
    const isSteam = building.kind === 'cap' || lines.some((l) => l.kind === 'conduit');
    const text = [to.length > 0 ? `Flows to ${names(to)}.` : '', from.length > 0 ? `Comes from ${names(from)}.` : ''].filter(Boolean).join(' ');
    parts.push(`<h2>${isSteam ? 'Steam' : 'Brine'}</h2><p>${text || `It is joined to nothing yet. Lay ${w.LINES[isSteam ? 'conduit' : 'aqueduct'].a}.`}</p>`,
      ...lines.map((l) => `<div class="row"><span class="grow">${w.LINES[l.kind ?? 'aqueduct'].label}, ${lengthOf(l)}</span>${button({ type: 'choose', hex: l.hexes[0]! }, 'Show')}</div>`));
  }
  parts.push(joinPanel(state, building));
  const tracks = w.tracksOf(state, building.id);
  if (tracks.length > 0) parts.push('<h2>Tracks</h2>', ...tracks.map((track) => {
    const isSource = track.from.building === building.id;
    const other = (isSource ? track.to : track.from).building;
    const count = w.mitesOn(w.wholeTrack(state, track));
    return `<div class="row"><span class="grow">${other === w.NOWHERE ? 'Not connected at the other end' : `${isSource ? 'To' : 'From'} the ${nameAt(state, other)}`}<small>${count} ${count === 1 ? 'mite' : 'mites'}</small></span>${button({ type: 'choose', hex: track.hexes[0] ?? track.trunk!.hex }, 'Show')}</div>`;
  }));
  if (building.facing !== undefined) {
    const turns = [turnOf(state, building, true), turnOf(state, building), { type: 'turn', building: building.id }] as const;
    parts.push(`<h2>Direction</h2><p class="quiet">Goods pass the way of its arrows. A Stockpile that touches an end needs no track.</p><div class="row">${['↺', '↻ R', 'Swap ends'].map((label, i) => ask(state, turns[i]!, label)).join('')}</div>${reasons(state, turns)}`);
  }
  const remove: w.Order = { type: 'remove', building: building.id };
  const isFluid = building.stock.brine || building.stock.steam;
  parts.push(`<div class="row">${ask(state, remove, 'Take down')}<span class="quiet">The building is lost. What is inside drops on the ground${isFluid ? `, but not the ${building.stock.brine ? 'brine' : 'steam'}` : ''}</span></div>${reasons(state, [remove])}`);
  if (!isMachine) return `${head}${parts.join('')}`;
  // With room for it, the page puts Production beside the others.
  return `<div class="machine${def.places ? ' crewed' : ''}"><div class="head">${head}</div>${crewSection(state, building)}${productionSection(state, building)}<div class="rest">${parts.join('')}</div></div>`;
}

/** Orders after which nothing is left to do in the panel of a tile, so it closes (Marcin). Machines get several in a row, so theirs stay open. */
const LAST_ORDERS: readonly w.Order['type'][] = ['gather', 'collect', 'revive', 'remove', 'lift', 'drain'];
export const closesPanel = ({ type }: w.Order): boolean => LAST_ORDERS.includes(type);

/** The panel of the chosen tile, beside that tile. Only one of it and the menu is open, and none while something is placed or drawn. */
export function tilePanel(state: w.State, view: View): string {
  const html = view.chosen && !view.menu && !view.placing && !view.route ? `${aboutTile(state, view.chosen)}${heapPart(state, view.chosen)}` : '';
  return html && `${button({ type: 'close' }, '×', { title: 'Close (Esc)', css: 'close' })}${html}`;
}

function aboutTile(state: w.State, chosen: Axial): string {
  const building = w.buildingAt(state, chosen);
  if (building) return buildingPanel(state, building);
  if (w.isSpire(chosen)) return '<h2>The Resonance Spire</h2><p>It is cracked and silent. Repairing it is why Rocky was woken.</p>';
  const track = w.trackAt(state, chosen);
  if (track) return trackPanel(state, track);
  const aqueduct = w.aqueductAt(state, chosen);
  if (aqueduct) return aqueductPanel(state, aqueduct);
  if (state.shell && equals(state.shell, chosen)) {
    return `<h2>A Rocky in its shell</h2><p class="quiet">It has slept here for ages. Revival Solvent from a Fungal Vat would soften the crust.</p>${state.discoveries.includes('revival') ? `<div class="row"><span class="grow">${chips({ solvent: 1 }, w.owned(state))}</span>${ask(state, { type: 'revive' }, 'Free it')}</div>` : `<p>Needs the discovery ${w.discoveryDef('revival').label}.</p>`}`;
  }
  if (!w.isSeen(state, chosen)) return '';
  const land = w.landOf(state.seed);
  const kind = land.findAt(chosen);
  const site = w.allJobs(state).find((j) => j.type === 'build' && w.tilesOf(j).some((h) => equals(h, chosen)));
  const gives = w.gatherable(land, chosen);
  const below = w.tunnelAt(state, chosen);
  const [title, about] = site?.type === 'build' ? [w.buildingDef(site.kind).label, 'Rocky will build it here.']
    : kind ? [w.FINDS[kind].label, w.FINDS[kind].about]
    : gives.length > 0 ? ['Shore of the brine pool', 'Soft clay lies here. It never runs out. You can also build on it.']
    : ['Bare ground', 'Room for a building.'];
  if (!site && !kind && gives.length === 0 && w.heapAt(state, chosen)) return ''; // what lies there is said below
  const signal = w.hasSignal(state, chosen) ? '' : `<p>${w.isInReach(state, chosen) ? 'No signal here. Rocky walks slowly, and nothing can be built.' : 'Too far from the signal of your base for Rocky. Every building and track carries it further.'}</p>`;
  return `<h2>${title}</h2><p class="quiet">${about}</p>${signal}${below ? `<div class="row"><span class="grow">${w.LINES[kindOfLine(state, below.id)].label} runs below</span>${button({ type: 'choose', hex: below.hexes[0]! }, 'Show')}</div>` : ''}${site ? '' : gives.map((good) => `<div class="row">${icon(good)}<span class="grow">${w.goodDef(good).label}</span>${ask(state, { type: 'gather', hex: chosen, good }, `Gather ${w.GATHER_COUNT}`)}</div>`).join('')}`;
}

/** Whether a click on a tile sends Rocky there: on open ground, with nothing to look at. */
export const isOpenGround = (state: w.State, hex: Axial): boolean => {
  // In the dark the order itself says that it is too far.
  if (!w.isSeen(state, hex)) return true;
  const land = w.landOf(state.seed);
  return w.canWalk(land, hex) && !land.findAt(hex) && w.gatherable(land, hex).length === 0 && !w.buildingAt(state, hex) && !w.trackAt(state, hex) && !w.aqueductAt(state, hex) && !w.heapAt(state, hex)
    && !(state.shell && equals(state.shell, hex)) && !w.allJobs(state).some((j) => j.type === 'build' && w.tilesOf(j).some((h) => equals(h, hex)));
};

/** The menu of a right click: in short words, what Rocky can do there. */
export function menuPanel(state: w.State, { menu: hex, copied }: View): string {
  if (!hex) return '';
  const item = (order: w.Order, label: string, more = '') => {
    const outcome = w.order(state, order);
    return button(order, `${label}${more ? `<span>${more}</span>` : ''}`, { refusal: outcome.ok ? undefined : outcome.reason, css: 'item' });
  };
  const good = (id: w.GoodId, verb: string) => `${icon(id)}<span>${verb} ${w.goodDef(id).label}</span>`;
  const plain = (label: string) => `<span>${label}</span>`;
  const ghost = w.ghostAt(state, hex);
  if (ghost) {
    return `<h2>Planned: ${nameOfGhost(ghost)}</h2>${item({ type: 'realize', ghosts: [ghost.id] }, plain('Build it'), chips(w.planPrice(state, [ghost.id])))}${item({ type: 'unplan', ghosts: [ghost.id] }, plain('Delete the plan'))}${w.isInReach(state, hex) ? item({ type: 'walk', hex }, plain('Walk here')) : ''}`;
  }
  const building = w.buildingAt(state, hex);
  const track = building ? undefined : w.trackAt(state, hex);
  const whole = track && w.wholeTrack(state, track);
  const aqueduct = building ? undefined : w.aqueductAt(state, hex);
  const land = w.landOf(state.seed);
  const hasMites = state.discoveries.includes('mites');
  const hasPaste = state.discoveries.includes('fluids');
  let title = '';
  const items: string[] = [];
  if (building) {
    const { id, kind } = building;
    const def = w.buildingDef(kind);
    title = def.label;
    const recipes = choicesOf(state, building);
    const makes = (r: w.Recipe) => w.goodsIn(r.gives)[0]![0];
    if (def.places) {
      items.push(...recipes.map((r) => `<div class="row">${icon(makes(r))}<span class="grow">${recipeName(r)}</span>${[1, 5, 10].map((count) => ask(state, { type: 'work', building: id, recipe: r.id, count }, `×${count}`)).join('')}</div>`));
      if (hasMites) items.push(item({ type: 'staff', building: id, amount: 1 }, good('worker', 'Add'), `${building.crew?.mites ?? 0} / ${def.places}`));
      if (building.crew?.mites) items.push(...(hasPaste ? ['paste', 'peat'] as const : ['peat'] as const).map((food) => item({ type: 'serve', building: id, good: food, amount: 5 }, good(food, 'Feed 5'))));
    } else if (recipes.length > 1) items.push(...recipes.map((r) => button({ type: 'recipe', building: id, recipe: r.id }, `${icon(makes(r))}<span>Make ${recipeName(r)}</span>`, { css: 'item', isOn: r.id === building.recipe })));
    if (building.recipe && w.usesOf(w.recipeDef(building.recipe)!).some((g) => !w.isFluid(g))) items.push(item({ type: 'fill', building: id }, plain(fillText(building))));
    items.push(...w.goodsIn(w.readyIn(building)).filter(([g]) => !w.isFluid(g)).map(([g, n]) => item({ type: 'take', building: id, good: g }, good(g, 'Take'), String(n))));
    if (kind === 'stockpile') items.push(...w.goodsIn(state.rocky.pack).filter(([g]) => w.stockpileRoom(building, g) > 0).map(([g, n]) => item({ type: 'stow', building: id, good: g }, good(g, 'Store'), String(n))));
    if (kind === 'stockpile' && !building.isDeep && isFound(state, 'deep')) items.push(item({ type: 'deepen', building: id }, plain(`Deepen to ${w.DEEP_ROOM}`), chips(w.DEEP_COST)));
    if (recipes.length > 1) {
      const refusal = building.recipe ? undefined : 'Choose what it makes first';
      items.push(button({ type: 'copy', building: id }, `${plain('Copy settings')}<span>Ctrl C</span>`, { css: 'item', refusal }));
      if (copied?.kind === kind) {
        const outcome = w.order(state, pasteOrder(building, copied) as w.Order);
        items.push(button({ type: 'paste', building: id }, `${plain(`Paste ${recipeName(w.recipeDef(copied.recipe)!)}`)}<span>Ctrl V</span>`, { css: 'item', refusal: outcome.ok ? undefined : outcome.reason }));
      }
    }
    if (building.facing !== undefined) items.push(item(turnOf(state, building), plain('Turn'), 'R'), item({ type: 'turn', building: id }, plain('Swap ends')));
    if (kind === 'lab') {
      const [now] = state.research;
      if (now) items.push(item({ type: 'deliver' }, plain('Bring goods'), chips(w.unpaid(state, now))));
      items.push(button({ type: 'tree' }, `${plain('Research')}<span>T</span>`, { css: 'item' }));
    }
  } else if (track && whole) {
    title = 'Stone Track';
    items.push(item({ type: 'assign', track: track.id, amount: 1 }, good('worker', 'Add'), String(w.mitesOn(whole))));
    if (w.mitesOn(whole) > 0) items.push(...(hasPaste ? ['paste', 'peat'] as const : ['peat'] as const).map((food) => item({ type: 'feed', track: track.id, good: food, amount: 5 }, good(food, 'Feed 5'))));
    if (isFound(state, 'pannier') && w.panniersOn(whole) < w.mitesOn(whole)) items.push(item({ type: 'equip', track: track.id, amount: 1 }, good('pannier', 'Add'), `${w.panniersOn(whole)} / ${w.mitesOn(whole)}`));
    const turn: w.Order = { type: 'reverse', track: track.id };
    if (w.order(state, turn).ok) items.push(item(turn, plain('Reverse')));
    items.push(button({ type: 'route', line: track.id }, plain('Change route'), { css: 'item' }));
  } else if (aqueduct) {
    title = w.LINES[aqueduct.kind ?? 'aqueduct'].label;
    items.push(button({ type: 'route', line: aqueduct.id }, plain('Change route'), { css: 'item' }));
    items.push(item({ type: 'drain', aqueduct: aqueduct.id }, plain('Take up')));
  } else {
    if (!w.isSeen(state, hex)) return '';
    const kind = land.findAt(hex);
    const gives = w.gatherable(land, hex);
    const isShell = state.shell && equals(state.shell, hex);
    if (isShell) items.push(item({ type: 'revive' }, plain('Free this Rocky'), chips({ solvent: 1 })));
    title = isShell ? 'A Rocky in its shell' : kind ? w.FINDS[kind].label : gives.length > 0 ? 'Shore' : '';
    items.push(...gives.map((g) => item({ type: 'gather', hex, good: g }, good(g, 'Gather'), String(w.GATHER_COUNT))));
  }
  if (state.other && equals(state.other.rocky.hex, hex)) items.unshift(item({ type: 'switch' }, plain(`Order Rocky ${state.other.rocky.id}`), 'Q'));
  if (w.heapAt(state, hex)) {
    if (!title) title = 'On the ground';
    items.unshift(item({ type: 'collect', hex }, plain('Pick up'), chips(w.heapAt(state, hex)!.goods)));
  }
  const grip = w.looseEndAt(state, hex);
  if (grip) items.unshift(button({ type: 'continue', hex }, plain('Continue'), { css: 'item' }));
  // A Rocky that stands there without orders helps.
  const isSite = state.other?.jobs.some((j) => j.type === 'build' && w.tilesOf(j).some((h) => equals(h, hex)));
  if (w.canWalk(land, hex)) items.push(item({ type: 'walk', hex }, plain(isSite ? 'Help to build' : 'Walk here')));
  return items.length === 0 ? '' : `${title ? `<h2>${title}</h2>` : ''}${items.join('')}`;
}

/** Why something in the build bar cannot be ordered now, wherever it would stand. */
export function buildProblem(state: w.State, tool: Tool): string | undefined {
  if (isLine(tool)) {
    const { after } = w.LINES[tool];
    if (!state.discoveries.includes(after)) return `Needs the discovery ${w.discoveryDef(after).label}`;
    const missing = w.lacks(w.forecast(state), w.lineCost(tool, 1));
    return w.goodsIn(missing).length > 0 ? `Needs ${w.inWords(missing)} more` : undefined;
  }
  const facings = w.buildingDef(tool).isLong ? [0, 1, 2, 3, 4, 5] : [0];
  const { seen, clear } = w.signalOf(state);
  const findFree = () => {
    for (let i = 0; i < clear; i++) for (const facing of facings) if (!w.siteProblem(state, seen[i]!, tool, facing)) return { hex: seen[i]!, facing };
    return undefined;
  };
  const free = findFree();
  const outcome = free && w.order(state, { type: 'build', kind: tool, ...free });
  return !outcome ? 'There is no place left for it' : outcome.ok ? undefined : outcome.reason;
}

/** What the build bar shows: all that is unlocked, and what the next discovery brings once the first is made. */
export function toolsOf(state: w.State): readonly Tool[] {
  const found = state.discoveries.filter((id) => id !== 'kiln');
  return [...w.BUILDINGS.filter(({ after }) => !after || after === 'kiln').map(({ id }) => id),
    // Each discovery adds at the end, so the keys of the others stay.
    ...found.flatMap((after): Tool[] => [...w.BUILDINGS.filter((b) => b.after === after).map(({ id }) => id), ...(['track', 'aqueduct', 'conduit'] as const).filter((line) => w.LINES[line].after === after)])];
}

/** The keys of the build bar, as they stand on the keyboard. */
export const TOOL_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];

/** What a tile and the ends of a line cost, in words: each part has its own price. */
const partsOf = (line: w.LineKind): readonly (readonly [w.Goods, string])[] => [[w.plus(w.lineCost(line, 1), w.lineCost(line, 0), -1), 'a tile'], ...(line === 'track' ? [[w.lineCost(line, 0), 'both ends'] as const] : [])];

/** What is said and asked while a line is drawn, or gets another way. */
function linePanel(state: w.State, { placing, points, route, grip }: View): string {
  if (route) {
    const way = route.ways.at(-1)!;
    const outcome = w.order(state, { type: 'reroute', line: route.line, ...way });
    const pays = w.rerouteCost(state, route.line, way);
    const price = w.goodsIn(pays).length > 0 ? `costs ${chips(pays)}` : '';
    return `<div class="row"><b>Drag any tile of it to where it should go.</b>${price ? `<span>It ${price}</span>` : ''}${button({ type: 'agree' }, 'Lay it (Enter)', { refusal: outcome.ok ? undefined : outcome.reason })}${route.ways.length > 1 ? button({ type: 'take-back' }, 'Undo (Backspace)') : ''}${button({ type: 'leave' }, 'Leave (Esc)')}</div>`;
  }
  if (!placing || !isLine(placing)) return '';
  const hint = points.length === 0 ? `Click the building where ${placing === 'track' ? 'mites load, or a tile of a track to branch off,' : placing === 'aqueduct' ? 'brine comes from' : 'steam comes from'}, or hold the button there and drag. It can begin and end on open ground too.` : `${grip ? 'It goes on from here. ' : ''}Click open ground to pin the route there, or drag from its last point tile by tile. A click or a drag on something in the way takes it underground. Click a building to end it, or double-click open ground to end it there.`;
  return `<div class="row"><b>${hint}</b>${points.length > 1 || (grip && points.length > 0) ? button({ type: 'finish' }, 'End here (Enter)') : ''}${points.length > 0 ? button({ type: 'take-back' }, 'Undo (Backspace)') : ''}</div>`;
}

/** What stands at the mouse while a line is drawn: what each part of it costs, and what is missing. `drawn` is how it goes to the mouse. */
export function costPanel(state: w.State, view: View, hover: Axial | null, drawn?: ReturnType<typeof wayTo>): string {
  const row = (text: string, goods: w.Goods) => `<div class="row"><span class="grow">${text}</span>${chips(goods)}</div>`;
  const parts = (line: w.LineKind, way: w.Way, more: number, isBranch = false) => {
    const [tiles, tunnels] = [way.hexes.length - way.under.length + more, w.tunnelsOf(way)];
    const ends = w.lineCost(line, 0, 0, isBranch ? 1 : 2);
    return [row(`${tiles} ${tiles === 1 ? 'tile' : 'tiles'}`, w.plus(w.lineCost(line, tiles), ends, -1)), ...(w.goodsIn(ends).length > 0 ? [row(isBranch ? 'Its end' : 'Both ends', ends)] : []),
      ...(tunnels > 0 ? [row(tunnels === 1 ? 'Underpass' : `${tunnels} underpasses`, w.plus({}, w.TUNNEL_COST, tunnels))] : [])].join('');
  };
  const red = (text: string) => `<p class="bad">${text}</p>`;
  const lacking = (price: w.Goods) => {
    const missing = w.lacks(w.forecast(state), price);
    return w.goodsIn(missing).length > 0 ? red(`${w.inWords(missing)} missing`) : '';
  };
  if (view.route) {
    const { line, ways, bent } = view.route;
    const way = bent ?? ways.at(-1)!;
    if (!bent && ways.length === 1) return '';
    const [pays, lost] = [w.rerouteCost(state, line, way), w.lostTiles(state, line, way)];
    return `${parts(kindOfLine(state, line), way, 0, !!state.tracks.find((t) => t.id === line)?.trunk)}${w.goodsIn(pays).length > 0 ? row('You pay', pays) : ''}${lost > 0 ? lostText(lost) : ''}${lacking(pays)}`;
  }
  const { placing, points } = view;
  if (!placing || !isLine(placing) || !hover || !drawn || equals(points[0]!, hover)) return '';
  const way = drawn;
  if (!way.isWhole) return red(way.problem!);
  if (view.grip) {
    const { line } = view.grip;
    const [pays, lost] = [w.rerouteCost(state, line, way), w.lostTiles(state, line, way)];
    return `${row(lengthOf(way), {})}${w.goodsIn(pays).length > 0 ? row('You pay', pays) : ''}${lost > 0 ? lostText(lost) : ''}${lacking(pays) || (way.problem ? red(way.problem) : '')}`;
  }
  const isBranch = placing === 'track' && !w.buildingAt(state, points[0]!) && !!w.trackAt(state, points[0]!);
  if (way.hexes.length === 0 && (way.problem || !isBranch)) return way.problem ? red(way.problem) : '';
  const price = w.priceOf(placing, way, isBranch);
  return `${parts(placing, way, 0, isBranch)}${lacking(price) || (way.problem ? red(way.problem) : '')}`;
}
const lostText = (n: number): string => `<p>${n} ${n === 1 ? 'tile goes' : 'tiles go'}, and the price of ${n === 1 ? 'it' : 'them'} is lost</p>`;

/** The tiles of a line that is dragged by hand, with the next tile under the mouse. Going back takes tiles away, and sharp corners are cut. */
export function dragTo(path: readonly Axial[], goal: Axial): readonly Axial[] {
  let all = [...path];
  while (!equals(all.at(-1)!, goal)) {
    const last = all.at(-1)!;
    const next = neighbors(last).reduce((a, b) => (distance(b, goal) < distance(a, goal) ? b : a));
    const seen = all.findIndex((h) => equals(h, next));
    if (seen >= 0) all = all.slice(0, seen);
    while (all.length > 1 && distance(all.at(-2)!, next) === 1) all.pop();
    all.push(next);
  }
  return all;
}

/** The points of a line that are marked: not the tiles between two others that were dragged. */
export const pinsOf = (points: readonly Axial[]): readonly Axial[] =>
  points.filter((hex, i) => i > 0 && !(points[i + 1] && distance(points[i - 1]!, hex) === 1 && distance(hex, points[i + 1]!) === 1));

const nameOfGhost = (ghost: w.Ghost): string => (ghost.type === 'build' ? w.buildingDef(ghost.kind).label : w.LINES[ghost.type].label);

/** The switch of the plan, and what was picked of it: what it costs, against the pack of the Rocky that would build it (D95). */
function planPart(state: w.State, { isPlan, marked, placing }: View): string {
  const toggle = button({ type: 'plan-mode' }, `<span class="grow">Plan<small>${isPlan ? 'On: nothing is paid or built' : 'Draw first, build later'}</small></span><kbd>P</kbd>`, { isOn: isPlan, css: 'plan' });
  const all = state.plan.map((g) => g.id);
  const picked = state.plan.filter((g) => marked.includes(g.id));
  const pickAll = all.length > picked.length ? button({ type: 'mark', ghosts: all }, 'Pick all') : '';
  if (picked.length === 0) {
    const hint = !isPlan ? '' : `<p class="quiet">${all.length === 0 ? 'Choose what to plan below.' : 'Click what you planned, or drag a box around it, to build or delete it.'}</p>`;
    return `${toggle}${hint}${isPlan && !placing && pickAll ? `<div class="row">${pickAll}</div>` : ''}`;
  }
  const tiles = picked.reduce((sum, g) => sum + (g.type === 'build' ? 0 : w.tilesOfGhost(g).length), 0);
  const names = [...new Set(picked.filter((g) => g.type === 'build').map(nameOfGhost))].map((name) => `${picked.filter((g) => nameOfGhost(g) === name).length} × ${name}`);
  const order: w.Order = { type: 'realize', ghosts: picked.map((g) => g.id) };
  return `${toggle}<section class="picked"><p><b>${[...names, ...(tiles > 0 ? [`${tiles} ${tiles === 1 ? 'tile' : 'tiles'} of lines`] : [])].join(', ')}</b></p>
<div class="row">${chips(w.planPrice(state, order.ghosts), state.rocky.pack)}</div><p class="quiet">Rocky${state.other ? ` ${state.rocky.id}` : ''} builds as much as the goods in the pack are enough for. The rest stays planned.</p>
<div class="row">${ask(state, order, 'Build')}${button({ type: 'unplan', ghosts: order.ghosts }, 'Delete')}${pickAll}</div>${reasons(state, [order])}</section>`;
}

export function buildPanel(real: w.State, view: View): string {
  const { placing } = view;
  const state = ground(real, view);
  const goal = goalOf(state).build ?? stepOf(state)?.build;
  const turns = placing && !isLine(placing) && w.buildingDef(placing).isLong;
  const title = turns ? `<div class="row"><b>${w.buildingDef(placing).label}: goods go in at the mouse and come out at the other end.</b>${button({ type: 'turn-ghost', by: -1 }, '↺')}${button({ type: 'turn-ghost', by: 1 }, '↻ R')}</div>` : linePanel(state, view) || '<h1>Build</h1>';
  return `${title}${planPart(real, view)}<div class="tools">${toolsOf(state).map((tool, i) => {
    const { label, cost, about } = isLine(tool) ? { ...w.LINES[tool], cost: w.lineCost(tool, 1) } : w.buildingDef(tool);
    const src = isLine(tool) ? LINE_ICONS[tool] : WASTE_ART.buildings[tool].src;
    return button({ type: 'place', kind: tool }, `<img src="${src}" alt="" /><span class="grow">${label}<small>${isLine(tool) ? partsOf(tool).map(([goods, what]) => `${chips(goods)} ${what}`).join(', ') : chips(cost)}</small></span><kbd>${TOOL_KEYS[i] ?? ''}</kbd>`, { refusal: buildProblem(state, tool), isOn: tool === placing, title: about, ...(tool === goal ? { css: 'next' } : {}) });
  }).join('')}</div>`;
}

export interface Drawn extends w.Ends, w.Way {
  readonly problem?: string;
  /** Whether it goes all the way to the last point. */
  readonly isWhole: boolean;
  /** What orders it. Undefined if it cannot end there. */
  readonly order?: w.Order;
}
/**
 * The track or aqueduct from where it begins to where the mouse is, and why it cannot be ordered like that.
 * It comes back turned if goods can only go the other way.
 */
export function wayTo(state: w.State, line: w.LineKind, drawn: readonly Axial[], last: Axial, grip: w.Grip | null = null): Drawn {
  // Back on a tile of its own it ends there.
  const again = drawn.findIndex((h, i) => (i > 0 || grip !== null) && equals(h, last));
  const points = again < 0 ? drawn : drawn.slice(0, again);
  const { way, isBelow, isTurned, ...ends } = w.lineThrough(state, line, [...points, last], grip ?? undefined);
  // While it is dragged underground it is shown as far as it lies above.
  for (let n = points.length - 1; !way && n >= Math.max(1, points.length - w.TUNNEL_TILES); n--) {
    const { way: begun, from, to, loose } = w.lineThrough(state, line, points.slice(0, n + 1), grip ?? undefined);
    if (begun && distance(points.at(-1)!, last) === 1) return { from, to, ...(loose ? { loose } : {}), ...begun, isWhole: false, problem: BELOW };
  }
  if (!way) return { ...ends, hexes: [], under: [], isWhole: false, problem: `There is no way for ${w.LINES[line].a} here. It turns by 60 degrees at most, and goes underground for ${w.TUNNEL_TILES} tiles at most` };
  if (isBelow) return { ...ends, ...way, isWhole: true };
  const order: w.Order = grip ? { type: 'reroute', line: grip.line, ...ends, ...way, ...(isTurned ? { isTurned } : {}) } : { type: line, ...ends, ...way };
  // On bare ground it may still go on, so nothing is wrong yet.
  const outcome = w.isLineEnd(state, last, line) ? w.order(state, order) : undefined;
  return { ...ends, ...way, isWhole: true, order, ...(outcome && !outcome.ok && !outcome.isPlanned ? { problem: outcome.reason } : {}) };
}
export const BELOW = `It is underground here. Go on straight to where it comes up, after ${w.TUNNEL_TILES} tiles at most`;
