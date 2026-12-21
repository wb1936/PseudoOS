// Pure app state machines for the F02 factory: timeline editor, layer photo editor, node automation flow.
// No DOM, no network, no clock, no randomness — every action is a pure state → state step.

const clone = (value) => structuredClone(value);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export const ARCHETYPES = ['timeline', 'layers', 'flow'];

export const ACTION_TYPES = {
  timeline: ['setPlayhead', 'moveClip', 'trimClip', 'addClip'],
  layers: ['setLayerVisible', 'setLayerOpacity', 'reorderLayer'],
  flow: ['setNodeConfig', 'addEdge', 'setEdgeWhen', 'removeEdge', 'runFlow'],
};

export const CONDITION_OPS = ['==', '!=', '>', '<', '>=', '<=', 'includes'];
export const NODE_TYPES = ['trigger', 'condition', 'action'];

export function readPath(root, path) {
  return String(path).split('.').reduce((value, key) => (value == null ? undefined : value[key]), root);
}

const need = (list, id, what) => {
  const found = list.find((item) => item.id === id);
  if (!found) throw new Error(`Unknown ${what}: ${id}`);
  return found;
};

export function evalCondition(when, context) {
  if (!when) return true;
  const left = readPath(context, when.field);
  const right = when.value;
  switch (when.op) {
    case '==': return left === right;
    case '!=': return left !== right;
    case '>': return isNum(left) && isNum(right) && left > right;
    case '<': return isNum(left) && isNum(right) && left < right;
    case '>=': return isNum(left) && isNum(right) && left >= right;
    case '<=': return isNum(left) && isNum(right) && left <= right;
    case 'includes': return (typeof left === 'string' || Array.isArray(left)) && left.includes(right);
    default: throw new Error(`Unsupported condition operator: ${when.op}`);
  }
}

function checkCondition(when, label, errors) {
  if (when === null || when === undefined) return;
  if (typeof when !== 'object' || Array.isArray(when)) { errors.push(`${label} must be an object or null.`); return; }
  if (typeof when.field !== 'string' || !when.field) errors.push(`${label}.field is required.`);
  if (!CONDITION_OPS.includes(when.op)) errors.push(`${label}.op must be one of ${CONDITION_OPS.join(', ')}.`);
  if (!('value' in when)) errors.push(`${label}.value is required.`);
}

function uniqueIds(list, label, errors) {
  const seen = new Set();
  for (const [i, item] of list.entries()) {
    if (!item || typeof item !== 'object') { errors.push(`${label}[${i}] must be an object.`); continue; }
    if (typeof item.id !== 'string' || !item.id) errors.push(`${label}[${i}].id is required.`);
    else if (seen.has(item.id)) errors.push(`Duplicate ${label} id: ${item.id}`);
    else seen.add(item.id);
  }
  return seen;
}

export function validateState(state) {
  const errors = [];
  if (!state || typeof state !== 'object' || Array.isArray(state)) return ['State must be an object.'];
  if (!ARCHETYPES.includes(state.type)) return [`state.type must be one of ${ARCHETYPES.join(', ')}.`];

  if (state.type === 'timeline') {
    if (!Number.isInteger(state.fps) || state.fps <= 0) errors.push('state.fps must be a positive integer.');
    if (!isNum(state.duration) || state.duration <= 0) errors.push('state.duration must be a positive number.');
    if (!isNum(state.playhead) || state.playhead < 0 || (isNum(state.duration) && state.playhead > state.duration)) errors.push('state.playhead must sit inside 0..duration.');
    if (!Array.isArray(state.tracks) || !state.tracks.length) { errors.push('state.tracks must contain at least one track.'); return errors; }
    uniqueIds(state.tracks, 'track', errors);
    const clipIds = new Set();
    for (const [ti, track] of state.tracks.entries()) {
      if (!track || typeof track !== 'object') continue;
      if (typeof track.name !== 'string' || !track.name.trim()) errors.push(`state.tracks[${ti}].name is required.`);
      if (!Array.isArray(track.clips)) { errors.push(`state.tracks[${ti}].clips must be an array.`); continue; }
      for (const [ci, clip] of track.clips.entries()) {
        const at = `state.tracks[${ti}].clips[${ci}]`;
        if (!clip || typeof clip !== 'object') { errors.push(`${at} must be an object.`); continue; }
        if (typeof clip.id !== 'string' || !clip.id) errors.push(`${at}.id is required.`);
        else if (clipIds.has(clip.id)) errors.push(`Duplicate clip id: ${clip.id}`);
        else clipIds.add(clip.id);
        if (typeof clip.label !== 'string' || !clip.label.trim()) errors.push(`${at}.label is required.`);
        if (!isNum(clip.start) || clip.start < 0) errors.push(`${at}.start must be a number >= 0.`);
        if (!isNum(clip.duration) || clip.duration <= 0) errors.push(`${at}.duration must be a positive number.`);
      }
    }
    return errors;
  }

  if (state.type === 'layers') {
    if (!Number.isInteger(state.width) || state.width <= 0) errors.push('state.width must be a positive integer.');
    if (!Number.isInteger(state.height) || state.height <= 0) errors.push('state.height must be a positive integer.');
    if (!Array.isArray(state.layers) || !state.layers.length) { errors.push('state.layers must contain at least one layer.'); return errors; }
    uniqueIds(state.layers, 'layer', errors);
    for (const [i, layer] of state.layers.entries()) {
      if (!layer || typeof layer !== 'object') continue;
      if (typeof layer.name !== 'string' || !layer.name.trim()) errors.push(`state.layers[${i}].name is required.`);
      if (typeof layer.visible !== 'boolean') errors.push(`state.layers[${i}].visible must be a boolean.`);
      if (!isNum(layer.opacity) || layer.opacity < 0 || layer.opacity > 1) errors.push(`state.layers[${i}].opacity must be 0..1.`);
      if (typeof layer.blend !== 'string' || !layer.blend.trim()) errors.push(`state.layers[${i}].blend is required.`);
    }
    return errors;
  }

  if (!Array.isArray(state.nodes) || !state.nodes.length) { errors.push('state.nodes must contain at least one node.'); return errors; }
  const nodeIds = uniqueIds(state.nodes, 'node', errors);
  for (const [i, node] of state.nodes.entries()) {
    if (!node || typeof node !== 'object') continue;
    if (!NODE_TYPES.includes(node.type)) errors.push(`state.nodes[${i}].type must be one of ${NODE_TYPES.join(', ')}.`);
    if (typeof node.label !== 'string' || !node.label.trim()) errors.push(`state.nodes[${i}].label is required.`);
    if (!node.config || typeof node.config !== 'object' || Array.isArray(node.config)) errors.push(`state.nodes[${i}].config must be an object.`);
  }
  if (!state.nodes.some((node) => node?.type === 'trigger')) errors.push('state.nodes needs a trigger node.');
  if (!state.context || typeof state.context !== 'object' || Array.isArray(state.context)) errors.push('state.context must be an object.');
  if (!Array.isArray(state.runs)) errors.push('state.runs must be an array.');
  if (!Array.isArray(state.edges)) { errors.push('state.edges must be an array.'); return errors; }
  uniqueIds(state.edges, 'edge', errors);
  for (const [i, edge] of state.edges.entries()) {
    if (!edge || typeof edge !== 'object') continue;
    if (!nodeIds.has(edge.from)) errors.push(`state.edges[${i}].from references unknown node: ${edge.from}`);
    if (!nodeIds.has(edge.to)) errors.push(`state.edges[${i}].to references unknown node: ${edge.to}`);
    if (edge.from === edge.to) errors.push(`state.edges[${i}] must not be a self-loop.`);
    checkCondition(edge.when, `state.edges[${i}].when`, errors);
  }
  return errors;
}

function timelineAction(state, action) {
  if (action.type === 'setPlayhead') {
    if (!isNum(action.time)) throw new Error('setPlayhead needs a numeric time.');
    state.playhead = clamp(action.time, 0, state.duration);
    return;
  }
  const locate = (clipId) => {
    for (const track of state.tracks) {
      const index = track.clips.findIndex((clip) => clip.id === clipId);
      if (index >= 0) return { track, index, clip: track.clips[index] };
    }
    throw new Error(`Unknown clip: ${clipId}`);
  };
  if (action.type === 'moveClip') {
    const { track, index, clip } = locate(action.clipId);
    if (!isNum(action.start)) throw new Error('moveClip needs a numeric start.');
    if (action.trackId !== undefined && action.trackId !== track.id) {
      const target = need(state.tracks, action.trackId, 'track');
      track.clips.splice(index, 1);
      target.clips.push(clip);
    }
    clip.start = Math.max(0, action.start);
    return;
  }
  if (action.type === 'trimClip') {
    const { clip } = locate(action.clipId);
    if (!isNum(action.duration) || action.duration <= 0) throw new Error('trimClip needs a positive duration.');
    clip.duration = action.duration;
    return;
  }
  if (action.type === 'addClip') {
    const track = need(state.tracks, action.trackId, 'track');
    if (typeof action.clipId !== 'string' || !action.clipId) throw new Error('addClip needs a clipId.');
    if (state.tracks.some((t) => t.clips.some((clip) => clip.id === action.clipId))) throw new Error(`Duplicate clip id: ${action.clipId}`);
    if (!isNum(action.start) || action.start < 0) throw new Error('addClip needs start >= 0.');
    if (!isNum(action.duration) || action.duration <= 0) throw new Error('addClip needs a positive duration.');
    track.clips.push({ id: action.clipId, label: String(action.label || action.clipId), start: action.start, duration: action.duration });
  }
}

function layersAction(state, action) {
  const layer = need(state.layers, action.layerId, 'layer');
  if (action.type === 'setLayerVisible') {
    if (typeof action.visible !== 'boolean') throw new Error('setLayerVisible needs a boolean visible.');
    layer.visible = action.visible;
    return;
  }
  if (action.type === 'setLayerOpacity') {
    if (!isNum(action.opacity) || action.opacity < 0 || action.opacity > 1) throw new Error('setLayerOpacity needs opacity within 0..1.');
    layer.opacity = action.opacity;
    return;
  }
  if (action.type === 'reorderLayer') {
    if (!Number.isInteger(action.toIndex) || action.toIndex < 0 || action.toIndex >= state.layers.length) throw new Error(`reorderLayer needs toIndex within 0..${state.layers.length - 1}.`);
    const from = state.layers.indexOf(layer);
    state.layers.splice(from, 1);
    state.layers.splice(action.toIndex, 0, layer);
  }
}

function normalizeWhen(when) {
  if (when === null || when === undefined) return null;
  if (typeof when !== 'object' || Array.isArray(when)) throw new Error('Condition must be an object or null.');
  if (typeof when.field !== 'string' || !when.field) throw new Error('Condition needs a field.');
  if (!CONDITION_OPS.includes(when.op)) throw new Error(`Unsupported condition operator: ${when.op}`);
  if (!('value' in when)) throw new Error('Condition needs a value.');
  return { field: when.field, op: when.op, value: when.value };
}

function runFlow(state) {
  const trigger = state.nodes.find((node) => node.type === 'trigger');
  if (!trigger) throw new Error('Flow needs a trigger node.');
  const path = [trigger.id];
  const edges = [];
  const used = new Set();
  let node = trigger;
  for (let step = 0; step < state.nodes.length; step += 1) {
    const edge = state.edges.find((e) => e.from === node.id && !used.has(e.id) && evalCondition(e.when, state.context));
    if (!edge) break;
    used.add(edge.id);
    edges.push(edge.id);
    node = state.nodes.find((n) => n.id === edge.to);
    path.push(node.id);
    if (node.type === 'trigger') break;
  }
  return { id: `run-${state.runs.length + 1}`, path, edges, ok: node.type === 'action', context: clone(state.context) };
}

function flowAction(state, action) {
  if (action.type === 'setNodeConfig') {
    const node = need(state.nodes, action.nodeId, 'node');
    if (!action.config || typeof action.config !== 'object' || Array.isArray(action.config)) throw new Error('setNodeConfig needs a config object.');
    node.config = { ...node.config, ...action.config };
    return;
  }
  if (action.type === 'addEdge') {
    need(state.nodes, action.from, 'node');
    need(state.nodes, action.to, 'node');
    if (action.from === action.to) throw new Error('Edge must not be a self-loop.');
    if (typeof action.edgeId !== 'string' || !action.edgeId) throw new Error('addEdge needs an edgeId.');
    if (state.edges.some((edge) => edge.id === action.edgeId)) throw new Error(`Duplicate edge id: ${action.edgeId}`);
    state.edges.push({ id: action.edgeId, from: action.from, to: action.to, when: normalizeWhen(action.when) });
    return;
  }
  if (action.type === 'setEdgeWhen') {
    const edge = need(state.edges, action.edgeId, 'edge');
    edge.when = normalizeWhen(action.when);
    return;
  }
  if (action.type === 'removeEdge') {
    const edge = need(state.edges, action.edgeId, 'edge');
    state.edges.splice(state.edges.indexOf(edge), 1);
    return;
  }
  if (action.type === 'runFlow') state.runs.push(runFlow(state));
}

const HANDLERS = { timeline: timelineAction, layers: layersAction, flow: flowAction };

export function applyAppAction(state, action) {
  const errors = validateState(state);
  if (errors.length) throw new Error(`Invalid app state: ${errors[0]}`);
  if (!action || typeof action !== 'object') throw new Error('Action must be an object.');
  if (!ACTION_TYPES[state.type].includes(action.type)) throw new Error(`Unsupported ${state.type} action: ${action.type}`);
  const next = clone(state);
  HANDLERS[state.type](next, action);
  const after = validateState(next);
  if (after.length) throw new Error(`Action broke app state: ${after[0]}`);
  return next;
}
