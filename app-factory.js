// F02 app factory: prompt → researched capability plan → validated installable app package.
// Deterministic and offline: local keyword research notes and three hand-built archetype templates.
// Consumed by Studio (describe → install), Store (persist pkg), Launch (replayApp) and Agent (applyAppAction).

import {
  ARCHETYPES,
  ACTION_TYPES,
  applyAppAction,
  readPath,
  validateState,
} from './app-runtime.js';

export { ARCHETYPES, applyAppAction };

const SIGNALS = {
  timeline: /video|timeline|clip|footage|reel|montage|trim|track|podcast|film|subtitle|caption|nle|playhead|keyframe|youtube|short/gi,
  layers: /photo|photographer|image|layer|mask|retouch|opacity|blend|composite|poster|thumbnail|banner|portrait|collage|design|pixel|brush|lightroom|photoshop|graphic|editor/gi,
  flow: /automation|automate|workflow|node|n8n|zapier|webhook|trigger|pipeline|bot|conditional|integration|scheduler|cron|branch|rule|ifttt|invoice|order/gi,
};

const RESEARCH = {
  timeline: [
    'Non-linear editor model: tracks hold clips, clips carry start + duration on one shared timebase, playhead is a cursor not a cut.',
    'Meaningful edit affordances: move a clip across tracks, trim a clip duration, add a clip, scrub the playhead.',
    'Clips may overlap in a template; trimming and moving never delete media so undo is a state clone.',
  ],
  layers: [
    'Layer stack is ordered bottom → top; opacity is 0..1; visibility hides a layer without destroying it.',
    'Meaningful edit affordances: toggle visibility, set opacity, reorder the z-stack.',
    'Reordering must preserve the same layer objects, so z-order is the only thing that changes.',
  ],
  flow: [
    'Node graph: a trigger node starts a run, edges carry an optional condition, a run records the path taken.',
    'Conditions evaluate against a context object; an edge with no condition always fires.',
    'Test runs are recorded in state.runs so Studio can show the branch that was taken.',
  ],
};

const CAPABILITIES = {
  timeline: ['timeline', 'multi-track clips', 'playhead scrubbing', 'clip trim', 'cross-track move', 'add clip'],
  layers: ['layer stack', 'visibility toggle', 'opacity 0..1', 'z-order reorder', 'blend mode label'],
  flow: ['node graph', 'trigger node', 'conditional edges', 'node config edit', 'test run trace'],
};

const ACCENTS = { timeline: '#3b82f6', layers: '#10b981', flow: '#f59e0b' };
const SUFFIX = { timeline: 'Timeline', layers: 'Layer Studio', flow: 'Flow Builder' };
const DEFAULT_WORDS = { timeline: 'Rough Cut', layers: 'Retouch', flow: 'Order Router' };
const STOP = new Set(['a', 'an', 'the', 'for', 'of', 'with', 'and', 'to', 'my', 'me', 'app', 'build', 'create', 'make', 'that', 'lets', 'let', 'i', 'can', 'it', 'on', 'in', 'from', 'like', 'want', 'need', 'tool', 'simple']);

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const titleCase = (text) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase());

function significantWords(prompt) {
  return prompt.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
}

const ENTITIES = {
  timeline: () => ({
    tracks: [
      { id: 'v1', name: 'V1 · Picture', clips: [
        { id: 'clip-intro', label: 'Intro slate', start: 0, duration: 4 },
        { id: 'clip-interview', label: 'Interview A-roll', start: 4, duration: 9 },
      ] },
      { id: 'v2', name: 'V2 · B-roll', clips: [{ id: 'clip-broll', label: 'B-roll · harbour', start: 6, duration: 5 }] },
      { id: 'a1', name: 'A1 · Dialogue', clips: [{ id: 'clip-dialog', label: 'Dialogue bed', start: 0, duration: 12 }] },
    ],
    actions: [
      { id: 'move-broll', label: 'Move B-roll to V1 at 9 s', type: 'moveClip', clipId: 'clip-broll', trackId: 'v1', start: 9 },
      { id: 'trim-interview', label: 'Trim interview to 6 s', type: 'trimClip', clipId: 'clip-interview', duration: 6 },
      { id: 'add-outro', label: 'Add outro card to V1 at 18 s', type: 'addClip', trackId: 'v1', clipId: 'clip-outro', label: 'Outro card', start: 18, duration: 4 },
      { id: 'scrub-to-8', label: 'Scrub playhead to 8 s', type: 'setPlayhead', time: 8 },
    ],
    replay: [{ action: 'move-broll' }, { action: 'trim-interview' }, { action: 'add-outro' }, { action: 'scrub-to-8' }],
    expect: { playhead: 8, 'tracks.0.clips.2.start': 9, 'tracks.0.clips.1.duration': 6, 'tracks.0.clips.3.id': 'clip-outro', 'tracks.1.clips.length': 0 },
  }),
  layers: () => ({
    layers: [
      { id: 'bg', name: 'Background', visible: true, opacity: 1, blend: 'normal' },
      { id: 'subject', name: 'Subject cutout', visible: true, opacity: 0.9, blend: 'normal' },
      { id: 'grade', name: 'Colour grade', visible: true, opacity: 0.35, blend: 'soft-light' },
      { id: 'type', name: 'Headline type', visible: true, opacity: 1, blend: 'normal' },
    ],
    actions: [
      { id: 'hide-grade', label: 'Hide colour grade', type: 'setLayerVisible', layerId: 'grade', visible: false },
      { id: 'fade-subject', label: 'Fade subject to 0.6', type: 'setLayerOpacity', layerId: 'subject', opacity: 0.6 },
      { id: 'raise-type', label: 'Move headline above subject', type: 'reorderLayer', layerId: 'type', toIndex: 2 },
    ],
    replay: [{ action: 'hide-grade' }, { action: 'fade-subject' }, { action: 'raise-type' }],
    expect: { 'layers.3.id': 'grade', 'layers.3.visible': false, 'layers.1.opacity': 0.6, 'layers.2.id': 'type' },
  }),
  flow: () => ({
    nodes: [
      { id: 'trigger-order', type: 'trigger', label: 'New order received', config: { source: 'webhook', path: '/orders' } },
      { id: 'check-amount', type: 'condition', label: 'Is high value?', config: { field: 'amount', op: '>', value: 150 } },
      { id: 'notify-vip', type: 'action', label: 'Notify account manager', config: { channel: '#vip-orders' } },
      { id: 'archive', type: 'action', label: 'Archive to sheet', config: { sheet: 'Orders 2025' } },
    ],
    edges: [{ id: 'e1', from: 'trigger-order', to: 'check-amount', when: null }],
    actions: [
      { id: 'wire-vip', label: 'Wire high-value branch to account manager', type: 'addEdge', edgeId: 'e2', from: 'check-amount', to: 'notify-vip', when: { field: 'vip', op: '==', value: true } },
      { id: 'wire-archive', label: 'Wire fallback to archive', type: 'addEdge', edgeId: 'e3', from: 'check-amount', to: 'archive', when: null },
      { id: 'retarget-webhook', label: 'Change trigger to /v2/orders', type: 'setNodeConfig', nodeId: 'trigger-order', config: { path: '/v2/orders' } },
      { id: 'test-run', label: 'Test run flow', type: 'runFlow' },
    ],
    replay: [{ action: 'wire-vip' }, { action: 'wire-archive' }, { action: 'retarget-webhook' }, { action: 'test-run' }],
    expect: { 'nodes.0.config.path': '/v2/orders', 'edges.length': 3, 'runs.length': 1, 'runs.0.ok': true, 'runs.0.path.2': 'notify-vip' },
  }),
};

/** Deterministic local research: keyword match scores, then archetype-specific notes. No network or model call. */
export function planApp(prompt, options = {}) {
  const forced = ARCHETYPES.includes(options.archetype) ? options.archetype : null;
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text && !forced) throw new Error('planApp needs a non-empty prompt.');
  const lower = text.toLowerCase();
  const scores = ARCHETYPES.map((archetype) => ({ archetype, hits: [...new Set(lower.match(SIGNALS[archetype]) || [])] }));
  const ranked = [...scores].sort((a, b) => b.hits.length - a.hits.length);
  const fallback = !forced && ranked[0].hits.length === 0;
  const archetype = forced || (fallback ? 'flow' : ranked[0].archetype);
  const picked = scores.find((s) => s.archetype === archetype);
  const words = significantWords(text).filter((w) => w !== archetype);
  const base = slug((words.length ? words.slice(0, 2) : DEFAULT_WORDS[archetype].split(' ')).join(' ')) || 'app';
  const label = words.length ? titleCase(words.slice(0, 2).join(' ')) : DEFAULT_WORDS[archetype];
  const title = new RegExp(SUFFIX[archetype].split(' ')[0], 'i').test(label) ? label : `${label} ${SUFFIX[archetype]}`;
  const research = [...RESEARCH[archetype]];
  const threshold = Number(lower.match(/(?:above|over|greater than|>)\s*\$?(\d{1,8}(?:\.\d{1,2})?)\b/)?.[1] ?? 150);
  const subject = archetype === 'layers' && lower.match(/\bsubject(?: cutout)?(?: opacity)?(?: at| to| of|:)?\s+(100|\d{1,2})\s*%/);
  const subjectOpacity = subject ? Number(subject[1]) / 100 : 0.9;
  if (subject) research.push(`Start the subject cutout at ${subject[1]}% opacity.`);
  if (picked.hits.length) research.push(`Matched local keywords: ${picked.hits.join(', ')}.`);
  if (fallback) research.push('No archetype keywords matched; defaulted to the flow archetype — a more specific prompt switches archetype.');
  if (/4k|1080|60\s?fps|24\s?fps|30\s?fps/.test(lower)) research.push('Prompt mentions resolution or frame rate; fps stays metadata beside second-based clip times.');
  if (/mask|cutout|retouch|background/.test(lower) && archetype === 'layers') research.push('Prompt implies cutout work; the template ships a subject cutout layer above the background.');
  if (/webhook|cron|schedul|invoice|order/.test(lower) && archetype === 'flow') research.push('Prompt implies an event source; the flow template starts at a webhook trigger with a sample order context.');
  return {
    prompt: text,
    archetype,
    title,
    id: `${archetype}-${base}`,
    accent: ACCENTS[archetype],
    ...(archetype === 'layers' ? { subjectOpacity } : {}),
    ...(archetype === 'flow' ? { threshold } : {}),
    keywords: picked.hits,
    scores: Object.fromEntries(scores.map((s) => [s.archetype, s.hits.length])),
    fallback,
    capabilities: [...CAPABILITIES[archetype]],
    research,
  };
}

function initialState(plan) {
  const template = ENTITIES[plan.archetype]();
  if (plan.archetype === 'timeline') return { type: 'timeline', fps: 30, duration: 24, playhead: 0, tracks: template.tracks };
  if (plan.archetype === 'layers') {
    template.layers.find(layer => layer.id === 'subject').opacity = plan.subjectOpacity;
    return { type: 'layers', width: 1920, height: 1080, layers: template.layers };
  }
  template.nodes.find(n => n.id === 'check-amount').config.value = plan.threshold;
  return { type: 'flow', context: { amount: 240, vip: true, region: 'eu' }, nodes: template.nodes, edges: template.edges, runs: [] };
}

/** prompt string, { prompt }, or { archetype, title?, id?, accent?, prompt? } → installable app package. */
export function createApp(input) {
  const spec = typeof input === 'string' ? { prompt: input } : input;
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('createApp needs a prompt string or spec object.');
  let plan;
  if (!spec.prompt && !ARCHETYPES.includes(spec.archetype)) throw new Error('createApp needs a prompt string or spec.archetype.');
  plan = planApp(spec.prompt, spec.archetype ? { archetype: spec.archetype } : {});
  for (const key of ['id', 'title', 'accent']) if (typeof spec[key] === 'string' && spec[key].trim()) plan[key] = spec[key].trim();
  const template = ENTITIES[plan.archetype]();
  const pkg = {
    version: 1,
    app: { id: plan.id, name: plan.title, accent: plan.accent, archetype: plan.archetype },
    plan,
    state: initialState(plan),
    actions: template.actions,
    replay: template.replay,
    expect: template.expect,
  };
  if (plan.archetype === 'flow') {
    pkg.actions.find(a => a.id === 'wire-vip').when = { ...pkg.state.nodes[1].config };
    pkg.expect['runs.0.path.2'] = pkg.state.context.amount > plan.threshold ? 'notify-vip' : 'archive';
  }
  const result = validateApp(pkg);
  if (!result.ok) throw new Error(`Invalid app package: ${result.errors.join(' ')}`);
  return pkg;
}

function actionFor(pkg, step) {
  const byId = pkg.actions.find((a) => a.id === step.action);
  const base = byId || { type: step.action };
  const { action: _ref, ...overrides } = step;
  return { ...base, ...overrides };
}

/** Apply pkg.replay to pkg.state. Pure: pkg is never mutated. Returns per-step states for Studio walkthroughs. */
export function replayApp(pkg) {
  if (!pkg || typeof pkg !== 'object') throw new Error('replayApp needs a package.');
  let state = structuredClone(pkg.state);
  const steps = [];
  for (const step of pkg.replay) {
    const action = actionFor(pkg, step);
    state = applyAppAction(state, action);
    steps.push({ action: action.id || action.type, type: action.type, label: action.label || action.type, state: structuredClone(state) });
  }
  return { state, steps };
}

/** Static + behavioural validation: shape, references, dry-run replay, expect paths, determinism. */
export function validateApp(pkg) {
  const errors = [];
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return { ok: false, errors: ['Package must be a JSON object.'] };
  if (pkg.version !== 1) errors.push('version must be 1.');
  const app = pkg.app;
  if (!app || typeof app !== 'object' || Array.isArray(app)) errors.push('app is required.');
  else {
    if (typeof app.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(app.id)) errors.push('app.id must be a simple identifier.');
    if (typeof app.name !== 'string' || !app.name.trim()) errors.push('app.name is required.');
    if (typeof app.accent !== 'string' || !/^#[\da-f]{6}$/i.test(app.accent)) errors.push('app.accent must be a hex colour.');
    if (!ARCHETYPES.includes(app.archetype)) errors.push(`app.archetype must be one of ${ARCHETYPES.join(', ')}.`);
  }
  for (const e of validateState(pkg.state)) errors.push(`state: ${e}`);
  if (app && ARCHETYPES.includes(app.archetype) && pkg.state?.type !== app.archetype) errors.push('state.type must match app.archetype.');
  const actions = Array.isArray(pkg.actions) ? pkg.actions : [];
  if (!actions.length) errors.push('actions must contain at least one action.');
  const actionIds = new Set();
  for (const [i, a] of actions.entries()) {
    if (!a || typeof a !== 'object') { errors.push(`actions[${i}] must be an object.`); continue; }
    if (typeof a.id !== 'string' || !a.id) errors.push(`actions[${i}].id is required.`);
    else if (actionIds.has(a.id)) errors.push(`Duplicate action id: ${a.id}`);
    else actionIds.add(a.id);
    if (typeof a.label !== 'string' || !a.label.trim()) errors.push(`actions[${i}].label is required.`);
    const allowed = ACTION_TYPES[pkg.state?.type] || [];
    if (!allowed.includes(a.type)) errors.push(`actions[${i}].type must be one of ${allowed.join(', ')}.`);
  }
  const replay = Array.isArray(pkg.replay) ? pkg.replay : [];
  if (!replay.length) errors.push('replay must contain at least one step.');
  for (const [i, step] of replay.entries()) {
    if (!step || typeof step !== 'object') { errors.push(`replay[${i}] must be an object.`); continue; }
    if (typeof step.action !== 'string' || !step.action) { errors.push(`replay[${i}].action is required.`); continue; }
    if (!actionIds.has(step.action) && !(ACTION_TYPES[pkg.state?.type] || []).includes(step.action)) errors.push(`replay[${i}].action references unknown action: ${step.action}`);
  }
  const expect = pkg.expect;
  if (!expect || typeof expect !== 'object' || Array.isArray(expect) || !Object.keys(expect).length) errors.push('expect must be a non-empty object of state paths.');
  if (errors.length) return { ok: false, errors };

  let first;
  let second;
  try {
    first = replayApp(pkg);
    second = replayApp(pkg);
  } catch (error) {
    return { ok: false, errors: [`replay failed: ${error.message}`] };
  }
  if (JSON.stringify(first.state) !== JSON.stringify(second.state)) errors.push('replay is not deterministic.');
  if (JSON.stringify(first.state) === JSON.stringify(pkg.state)) errors.push('replay left the app state unchanged.');
  for (const [path, want] of Object.entries(expect)) {
    const got = readPath(first.state, path);
    if (got === undefined) errors.push(`expect.${path} does not exist in the final state.`);
    else if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`Replay mismatch: expect.${path} is ${JSON.stringify(want)} but replay produced ${JSON.stringify(got)}.`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, errors: [] };
}
