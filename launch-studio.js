// F06 Launch Studio: prompt → app package → cinematic OS scene timeline, plus a zip-less skill package parser.
// Deterministic and offline: no network, no model, no external deps. Pure browser + Node ESM.

import { ARCHETYPES, createApp, replayApp, validateApp } from './app-factory.js?v=mxwrwird';

export const OS_SYSTEMS = ['win11', 'win10', 'win7', 'winxp', 'mac', 'android', 'ios'];
export const CAMERAS = ['static', 'push-in', 'pull-out', 'pan-left', 'pan-right', 'focus', 'tilt-up'];
export const EFFECTS = ['caption-in', 'spotlight', 'glow', 'blur-in', 'pulse', 'shake', 'type-on'];
export const TRANSITIONS = ['cut', 'dissolve', 'slide', 'wipe'];
export const EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out'];
export const MANIFEST_FILENAME = 'launch.json';
export const SKILL_FILENAME = 'launch-skill.md';

const LAUNCH_WORDS = /\b(launch|video|trailer|promo|teaser|advert|ad|film|cinematic|reel|movie|showcase|sizzle)\b/gi;

const MOTION_PRESETS = {
  open: () => ({ camera: 'push-in', from: { scale: 1, x: 0, y: 0 }, to: { scale: 1.08, x: 0, y: -1 }, easing: 'ease-out', duration: 1800 }),
  action: (i) => (i % 2
    ? { camera: 'pan-left', from: { scale: 1.02, x: 1.5, y: 0 }, to: { scale: 1.05, x: -1.5, y: 0 }, easing: 'ease-in-out', duration: 1600 }
    : { camera: 'focus', from: { scale: 1.02, x: 0, y: 0 }, to: { scale: 1.06, x: 0, y: -1 }, easing: 'ease-in-out', duration: 1600 }),
  close: () => ({ camera: 'pull-out', from: { scale: 1.08, x: 0, y: -1 }, to: { scale: 1, x: 0, y: 0 }, easing: 'ease-out', duration: 1800 }),
};
const EFFECT_PRESETS = {
  open: () => [{ type: 'caption-in', at: 0.08, duration: 500 }, { type: 'glow', at: 0.3, duration: 1200 }],
  action: () => [{ type: 'spotlight', at: 0.1, duration: 900 }, { type: 'pulse', at: 0.55, duration: 400 }],
  close: () => [{ type: 'caption-in', at: 0.05, duration: 500 }, { type: 'glow', at: 0.4, duration: 1400 }],
};
const motionFor = (role, i) => MOTION_PRESETS[role](i);
const effectsFor = (role, i) => EFFECT_PRESETS[role](i);

function tokens(text) {
  return (String(text ?? '').toLowerCase().match(/[a-z0-9]+/g) || []).filter((t) => t.length >= 4 || /^\d+$/.test(t));
}

/** Caption is grounded when one significant word/number overlaps the state, source or title. */
export function captionGrounded(caption, state, source = '') {
  const hay = `${JSON.stringify(state ?? null)} ${source}`.toLowerCase();
  const words = tokens(caption);
  if (!words.length) return false;
  return words.some((t) => hay.includes(t.length > 4 ? t.slice(0, 4) : t));
}

function stateSummary(state) {
  if (!state || typeof state !== 'object') return 'State ready';
  if (state.type === 'timeline') {
    const clips = (state.tracks || []).reduce((n, t) => n + (t.clips?.length || 0), 0);
    return `${state.tracks?.length || 0} tracks · ${clips} clips · ${state.duration} s`;
  }
  if (state.type === 'layers') {
    const layers = state.layers || [];
    return `${layers.length} layers · ${layers.filter((l) => l.visible).length} visible`;
  }
  if (state.type === 'flow') return `${state.nodes?.length || 0} nodes · ${state.edges?.length || 0} edges · ${state.runs?.length || 0} runs`;
  return 'State ready';
}

const withOs = (state, os) => ({ ...structuredClone(state), os });
const osFor = (index) => OS_SYSTEMS.slice(0, 3)[index % 3];
const cameraFor = (os, target) => {
  const mobile = os === 'android' || os === 'ios';
  return { target, width: mobile ? 400 : 1360, height: mobile ? 590 : 540 };
};

function resolveApp(text, app) {
  if (app && typeof app === 'object' && app.state && Array.isArray(app.replay)) {
    const check = validateApp(app);
    if (!check.ok) throw new Error(`Invalid app package: ${check.errors.join(' ')}`);
    return structuredClone(app);
  }
  const clean = text.replace(LAUNCH_WORDS, ' ').replace(/\s+/g, ' ').trim();
  const spec = { prompt: clean || text };
  if (app && typeof app === 'object') {
    if (ARCHETYPES.includes(app.archetype)) spec.archetype = app.archetype;
    for (const key of ['id', 'title', 'accent']) if (typeof app[key] === 'string' && app[key].trim()) spec[key] = app[key].trim();
  } else if (typeof app === 'string' && app.trim()) spec.prompt = app.trim();
  if (!spec.prompt && !spec.archetype) throw new Error('createLaunchPlan needs a non-empty prompt.');
  return createApp(spec);
}

/** Prompt (+ optional app package or archetype spec) → launch plan with installable app package and cinematic timeline. */
export function createLaunchPlan(prompt, app) {
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  const pkg = resolveApp(text, app);
  const run = replayApp(pkg);
  const timeline = timelineFor(run, { pkg, prompt: text });
  const check = validateTimeline(timeline);
  if (!check.ok) throw new Error(`Invalid launch timeline: ${check.errors.join(' ')}`);
  return {
    version: 1,
    prompt: text,
    title: `${pkg.app.name} launch`,
    format: 'cinematic',
    app: pkg.app,
    pkg,
    skill: SKILL_FILENAME,
    manifest: MANIFEST_FILENAME,
    duration: timeline.reduce((total, scene) => total + scene.duration, 0),
    timeline,
  };
}

/** Replay run ({ state, steps }) or app package → playable OS scene timeline with motion/effects metadata. */
export function timelineFor(run, options = {}) {
  const pkg = options.pkg || (run && run.app && Array.isArray(run.replay) ? run : null);
  const source = pkg ? replayApp(pkg) : run;
  if (!source || typeof source !== 'object' || !source.state || !Array.isArray(source.steps)) {
    throw new Error('timelineFor needs a replay run ({ state, steps }) or an app package.');
  }
  const app = pkg?.app || options.app || { id: source.state.type || 'app', name: 'Workspace', archetype: source.state.type };
  const steps = source.steps.slice(0, 8);
  const startState = pkg ? pkg.state : steps[0]?.state ?? source.state;
  const finalState = source.state;
  const openOs = osFor(0);
  const scenes = [{
    id: 1,
    key: 'opening',
    title: 'Opening workspace',
    caption: `Meet ${app.name} · ${stateSummary(startState)}`,
    source: `${app.name} ${stateSummary(startState)}`,
    os: openOs,
    duration: 2400,
    transition: { type: 'cut', duration: 0 },
    motion: motionFor('open', 0),
    effects: effectsFor('open', 0),
    camera: cameraFor(openOs, app.name),
    state: withOs(startState, openOs),
  }];
  for (const [i, step] of steps.entries()) {
    const os = osFor(i + 1);
    const label = step.label || step.type || 'Action';
    const summary = stateSummary(step.state);
    scenes.push({
      id: scenes.length + 1,
      key: step.action || `step-${i + 1}`,
      title: label,
      caption: `${label} · ${summary}`,
      source: `${label} ${step.action || ''} ${summary}`,
      os,
      duration: 3000,
      transition: { type: 'dissolve', duration: 350 },
      motion: motionFor('action', i),
      effects: effectsFor('action', i),
      camera: cameraFor(os, label),
      action: { id: step.action, type: step.type, label },
      state: withOs(step.state, os),
    });
  }
  const closeOs = osFor(scenes.length);
  scenes.push({
    id: scenes.length + 1,
    key: 'closing',
    title: 'Finished result',
    caption: `${app.name} · ${stateSummary(finalState)}`,
    source: `${app.name} ${stateSummary(finalState)}`,
    os: closeOs,
    duration: 2600,
    transition: { type: 'dissolve', duration: 500 },
    motion: motionFor('close', steps.length),
    effects: effectsFor('close', steps.length),
    camera: cameraFor(closeOs, app.name),
    state: withOs(finalState, closeOs),
  });
  return scenes;
}

function validateMotion(motion, at, errors) {
  if (!motion || typeof motion !== 'object' || Array.isArray(motion)) { errors.push(`${at}.motion must be an object.`); return; }
  if (!CAMERAS.includes(motion.camera)) errors.push(`${at}.motion.camera must be one of ${CAMERAS.join(', ')}.`);
  if (!EASINGS.includes(motion.easing)) errors.push(`${at}.motion.easing must be one of ${EASINGS.join(', ')}.`);
  for (const end of ['from', 'to']) {
    const p = motion[end];
    if (!p || typeof p !== 'object' || !Number.isFinite(p.scale) || p.scale <= 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      errors.push(`${at}.motion.${end} must have positive scale and numeric x, y.`);
    }
  }
  if (motion.duration !== undefined && (!Number.isFinite(motion.duration) || motion.duration < 0 || motion.duration > 10000)) errors.push(`${at}.motion.duration must be 0..10000 ms.`);
}

/** Static validation for a playable timeline: shape, presets, and captions grounded in each scene state. */
export function validateTimeline(input) {
  const errors = [];
  const list = Array.isArray(input) ? input : Array.isArray(input?.timeline) ? input.timeline : Array.isArray(input?.scenes) ? input.scenes : null;
  if (!list) return { ok: false, errors: ['Timeline must be an array of scenes.'] };
  if (!list.length) errors.push('Timeline needs at least one scene.');
  const ids = new Set();
  for (const [i, s] of list.entries()) {
    const at = `scenes[${i}]`;
    if (!s || typeof s !== 'object' || Array.isArray(s)) { errors.push(`${at} must be an object.`); continue; }
    if (s.id === undefined || s.id === null || s.id === '') errors.push(`${at}.id is required.`);
    else if (ids.has(s.id)) errors.push(`Duplicate scene id: ${s.id}`);
    else ids.add(s.id);
    if (typeof s.caption !== 'string' || !s.caption.trim()) errors.push(`${at}.caption is required.`);
    else if (s.caption.length > 160) errors.push(`${at}.caption must be 160 characters or fewer.`);
    if (!Number.isFinite(s.duration) || s.duration < 600 || s.duration > 20000) errors.push(`${at}.duration must be 600..20000 ms.`);
    if (!OS_SYSTEMS.includes(s.os)) errors.push(`${at}.os must be one of ${OS_SYSTEMS.join(', ')}.`);
    if (!s.state || typeof s.state !== 'object' || Array.isArray(s.state)) errors.push(`${at}.state is required.`);
    else {
      if (s.state.os !== undefined && s.state.os !== s.os) errors.push(`${at}.state.os must match scene.os.`);
      if (typeof s.caption === 'string' && s.caption.trim() && !captionGrounded(s.caption, s.state, `${s.source || ''} ${s.title || ''}`)) {
        errors.push(`${at}.caption is not grounded in its state: ${s.caption}`);
      }
    }
    validateMotion(s.motion, at, errors);
    if (!Array.isArray(s.effects) || !s.effects.length) errors.push(`${at}.effects must be a non-empty array.`);
    else for (const [ei, e] of s.effects.entries()) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) { errors.push(`${at}.effects[${ei}] must be an object.`); continue; }
      if (!EFFECTS.includes(e.type)) errors.push(`${at}.effects[${ei}].type must be one of ${EFFECTS.join(', ')}.`);
      if (e.at !== undefined && (!Number.isFinite(e.at) || e.at < 0 || e.at > 1)) errors.push(`${at}.effects[${ei}].at must be 0..1.`);
      if (e.duration !== undefined && (!Number.isFinite(e.duration) || e.duration < 0 || e.duration > 5000)) errors.push(`${at}.effects[${ei}].duration must be 0..5000 ms.`);
    }
    if (s.transition !== undefined) {
      if (!s.transition || typeof s.transition !== 'object' || Array.isArray(s.transition)) errors.push(`${at}.transition must be an object.`);
      else {
        if (!TRANSITIONS.includes(s.transition.type)) errors.push(`${at}.transition.type must be one of ${TRANSITIONS.join(', ')}.`);
        if (s.transition.duration !== undefined && (!Number.isFinite(s.transition.duration) || s.transition.duration < 0 || s.transition.duration > 2000)) errors.push(`${at}.transition.duration must be 0..2000 ms.`);
      }
    }
    if (s.camera !== undefined && (!s.camera || typeof s.camera !== 'object' || !Number.isFinite(s.camera.width) || !Number.isFinite(s.camera.height) || s.camera.width <= 0 || s.camera.height <= 0)) {
      errors.push(`${at}.camera must have positive width and height.`);
    }
  }
  return { ok: !errors.length, errors };
}

// shortcut: stored (uncompressed) zip entries only; add central-directory + inflate when uploads arrive deflated.
function readZipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries = [];
  let i = 0;
  while (i + 30 <= bytes.length && view.getUint32(i, true) === 0x04034b50) {
    const method = view.getUint16(i + 8, true);
    const size = view.getUint32(i + 18, true);
    const nameLen = view.getUint16(i + 26, true);
    const extraLen = view.getUint16(i + 28, true);
    const name = decoder.decode(bytes.subarray(i + 30, i + 30 + nameLen));
    const start = i + 30 + nameLen + extraLen;
    if (method !== 0) throw new Error(`Zip entry ${name} is compressed (method ${method}); unzip it and pass files JSON instead.`);
    if (start + size > bytes.length) throw new Error(`Zip entry ${name} is truncated.`);
    entries.push({ name, content: decoder.decode(bytes.subarray(start, start + size)) });
    i = start + size;
  }
  if (!entries.length) throw new Error('No stored zip entries found; unzip the package and pass files JSON instead.');
  return entries;
}

function collectFiles(input) {
  let source = input;
  if (source && typeof source === 'object' && !Array.isArray(source) && !(source instanceof Uint8Array) && !(source instanceof ArrayBuffer) && source.files) source = source.files;
  if (source instanceof ArrayBuffer) source = new Uint8Array(source);
  if (source instanceof Uint8Array) return readZipEntries(source);
  if (typeof source === 'string') {
    if (source.trim().startsWith('{')) return [{ name: MANIFEST_FILENAME, content: source }];
    throw new Error('Pass a zip (Uint8Array), a files array, a files object or launch.json text.');
  }
  if (Array.isArray(source)) {
    return source.map((item, i) => {
      if (Array.isArray(item)) return { name: String(item[0]), content: String(item[1] ?? '') };
      if (!item || typeof item !== 'object') throw new Error(`files[${i}] must be { name, content } or [name, content].`);
      const name = item.name || item.path || item.filename;
      if (!name) throw new Error(`files[${i}].name is required.`);
      const content = item.content ?? item.text ?? item.data ?? '';
      return { name: String(name), content: typeof content === 'string' ? content : JSON.stringify(content) };
    });
  }
  if (source && typeof source === 'object') {
    if (Array.isArray(source.screens) && Array.isArray(source.states)) return [{ name: MANIFEST_FILENAME, content: JSON.stringify(source) }];
    return Object.entries(source).map(([name, content]) => ({ name, content: typeof content === 'string' ? content : JSON.stringify(content) }));
  }
  throw new Error('parseSkillPackage needs a zip, files array, files object or launch.json text.');
}

function pickManifest(entries) {
  const named = entries.find((e) => /^(launch|manifest|skill)\.json$/i.test(e.name.split('/').pop() || ''));
  if (named) return named;
  for (const e of entries) {
    if (!/\.json$/i.test(e.name)) continue;
    try {
      if (Array.isArray(JSON.parse(e.content).screens)) return e;
    } catch { /* not JSON, keep looking */ }
  }
  return null;
}

function validateManifest(m) {
  const errors = [];
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { ok: false, errors: ['Manifest must be a JSON object.'], timeline: null };
  if (m.version !== 1) errors.push('version must be 1.');
  if (typeof m.title !== 'string' || !m.title.trim()) errors.push('title is required.');
  if (m.app !== undefined) {
    if (!m.app || typeof m.app !== 'object' || Array.isArray(m.app)) errors.push('app must be an object.');
    else {
      if (m.app.id !== undefined && (typeof m.app.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(m.app.id))) errors.push('app.id must be a simple identifier.');
      if (m.app.name !== undefined && (typeof m.app.name !== 'string' || !m.app.name.trim())) errors.push('app.name must be a non-empty string.');
      if (m.app.accent !== undefined && (typeof m.app.accent !== 'string' || !/^#[\da-f]{6}$/i.test(m.app.accent))) errors.push('app.accent must be a hex colour.');
    }
  }
  const states = Array.isArray(m.states) ? m.states : [];
  if (!states.length) errors.push('states must contain at least one state.');
  const stateMap = new Map();
  for (const [i, s] of states.entries()) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) { errors.push(`states[${i}] must be an object.`); continue; }
    if (typeof s.id !== 'string' || !s.id) errors.push(`states[${i}].id is required.`);
    else if (stateMap.has(s.id)) errors.push(`Duplicate state id: ${s.id}`);
    else stateMap.set(s.id, s.state);
    if (!s.state || typeof s.state !== 'object' || Array.isArray(s.state)) errors.push(`states[${i}].state must be an object.`);
  }
  const screens = Array.isArray(m.screens) ? m.screens : [];
  if (!screens.length) errors.push('screens must contain at least one screen.');
  const screenIds = new Set();
  const timeline = [];
  for (const [i, sc] of screens.entries()) {
    const at = `screens[${i}]`;
    if (!sc || typeof sc !== 'object' || Array.isArray(sc)) { errors.push(`${at} must be an object.`); continue; }
    if (typeof sc.id !== 'string' || !sc.id) errors.push(`${at}.id is required.`);
    else if (screenIds.has(sc.id)) errors.push(`Duplicate screen id: ${sc.id}`);
    else screenIds.add(sc.id);
    if (typeof sc.title !== 'string' || !sc.title.trim()) errors.push(`${at}.title is required.`);
    if (typeof sc.caption !== 'string' || !sc.caption.trim()) errors.push(`${at}.caption is required.`);
    let state = null;
    if (typeof sc.state === 'string') {
      if (!stateMap.has(sc.state)) errors.push(`${at}.state references unknown state: ${sc.state}`);
      else state = structuredClone(stateMap.get(sc.state));
    } else if (sc.state && typeof sc.state === 'object' && !Array.isArray(sc.state)) state = structuredClone(sc.state);
    else errors.push(`${at}.state must reference a state id or be an inline state object.`);
    const os = sc.os === undefined ? 'win11' : sc.os;
    if (!OS_SYSTEMS.includes(os)) errors.push(`${at}.os must be one of ${OS_SYSTEMS.join(', ')}.`);
    const duration = sc.duration === undefined ? 3000 : sc.duration;
    if (!Number.isFinite(duration) || duration < 600 || duration > 20000) errors.push(`${at}.duration must be 600..20000 ms.`);
    timeline.push({
      id: i + 1,
      key: sc.id,
      title: sc.title,
      caption: sc.caption,
      source: `${sc.source || ''} ${sc.title || ''}`.trim(),
      os,
      duration,
      transition: sc.transition === undefined ? { type: 'dissolve', duration: 350 } : sc.transition,
      motion: sc.motion === undefined ? motionFor('action', i) : sc.motion,
      effects: sc.effects === undefined ? effectsFor('action', i) : sc.effects,
      camera: sc.camera === undefined ? cameraFor(os, sc.title || 'Screen') : sc.camera,
      state: state ? { ...state, os } : state,
    });
  }
  if (errors.length) return { ok: false, errors, timeline: null };
  const check = validateTimeline(timeline);
  errors.push(...check.errors);
  if (errors.length) return { ok: false, errors, timeline: null };
  return {
    ok: true,
    errors: [],
    timeline,
    manifest: { version: m.version, title: m.title.trim(), app: m.app || null, states: states.length, screens: screens.length },
  };
}

/** Uploaded zip bytes, files JSON ({ name: content } or [{ name, content }]) or launch.json text → validated manifest + timeline. */
export function parseSkillPackage(input) {
  let entries;
  try {
    entries = collectFiles(input);
  } catch (error) {
    return { ok: false, errors: [error.message], manifest: null, timeline: null, files: [] };
  }
  const files = entries.map((e) => ({ name: e.name, size: e.content.length }));
  const entry = pickManifest(entries);
  if (!entry) return { ok: false, errors: [`No ${MANIFEST_FILENAME} manifest found in the package.`], manifest: null, timeline: null, files };
  let raw;
  try {
    raw = JSON.parse(entry.content);
  } catch (error) {
    return { ok: false, errors: [`${entry.name} is not valid JSON: ${error.message}`], manifest: null, timeline: null, files };
  }
  const result = validateManifest(raw);
  return {
    ok: result.ok,
    errors: result.errors,
    manifest: result.manifest || null,
    timeline: result.timeline || null,
    files,
    manifestFile: entry.name,
  };
}
