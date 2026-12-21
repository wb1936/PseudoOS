// F05 Agent Playground — scripted, deterministic scenarios over PseudoOS snapshots.
// No network or model calls: every action is planned from the snapshot and executed by the PseudoOS engine.
import { createOS } from './os/os.js';

export const DETERMINISTIC = true;
export const MODE = 'scripted';
export const MAX_ATTACHMENTS = 8;

export const PALETTE = { petal: '#e64444', center: '#fbb42b', stem: '#24874c' };

const round = (n) => Math.round(n * 100) / 100;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function ellipse(cx, cy, rx, ry, steps = 16) {
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const u = (Math.PI * 2 * i) / steps;
    points.push([round(cx + Math.cos(u) * rx), round(cy + Math.sin(u) * ry)]);
  }
  return points;
}

// 1000 × 600 paint canvas uses 0–100 percent coordinates on both axes.
export function flowerStrokes() {
  const strokes = [];
  const cx = 50;
  const cy = 38;
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI * 2 * i) / 6 - Math.PI / 2;
    const px = cx + Math.cos(angle) * 13;
    const py = cy + Math.sin(angle) * 13;
    const points = [];
    for (let t = 0; t <= 16; t++) {
      const u = (Math.PI * 2 * t) / 16;
      const lx = Math.cos(u) * 8;
      const ly = Math.sin(u) * 4.5;
      points.push([
        round(px + lx * Math.cos(angle) - ly * Math.sin(angle)),
        round(py + lx * Math.sin(angle) + ly * Math.cos(angle)),
      ]);
    }
    strokes.push({ color: PALETTE.petal, width: 5, points });
  }
  strokes.push({ color: PALETTE.center, width: 6, points: ellipse(cx, cy, 5, 4) });
  strokes.push({
    color: PALETTE.stem,
    width: 5,
    points: [
      [50, 45],
      [51, 56],
      [50, 68],
      [49, 80],
      [50, 94],
    ],
  });
  strokes.push({
    color: PALETTE.stem,
    width: 4,
    points: [
      [50, 68],
      [46, 64],
      [41, 63],
      [38, 67],
      [42, 70],
      [47, 70],
      [50, 68],
    ],
  });
  strokes.push({
    color: PALETTE.stem,
    width: 4,
    points: [
      [50, 76],
      [54, 72],
      [59, 71],
      [62, 75],
      [58, 78],
      [53, 78],
      [50, 76],
    ],
  });
  return strokes;
}

export const FLOWER_STROKES = flowerStrokes();

const livePhotos = (s) => s.files.filter((f) => f.art && !f.trashed);
const lastWindow = (s, app) => s.windows.findLast((w) => w.app === app);
const isFront = (s, w) => s.windows.at(-1) === w;

function ensureWindow(s, actions, app, spec) {
  const w = lastWindow(s, app);
  if (!w) {
    actions.push({ type: 'open', app, ...spec });
    return null;
  }
  if (w.minimized || !isFront(s, w)) actions.push({ type: 'focus', id: w.id });
  return w;
}

function planShowPhotos(state) {
  const photos = livePhotos(state);
  const actions = [];
  const w = ensureWindow(state, actions, 'photos', { id: 'photos', pane: '', selected: '' });
  if (w && (w.pane !== '' || w.selected !== '')) actions.push({ type: 'view', id: w.id, pane: '', selected: '' });
  return { actions, photos: photos.map((f) => f.id) };
}

function planPaintFlower(state) {
  const actions = [];
  const w = ensureWindow(state, actions, 'whiteboard', {
    id: 'whiteboard',
    selected: PALETTE.petal,
    query: '5',
  });
  const id = w?.id ?? 'whiteboard';
  if (w && (w.selected !== PALETTE.petal || w.query !== '5'))
    actions.push({ type: 'view', id, selected: PALETTE.petal, query: '5' });
  const alreadyDrawn = same(state.strokes, FLOWER_STROKES);
  const clearedStrokes = alreadyDrawn ? 0 : state.strokes.length;
  if (!alreadyDrawn) {
    if (state.strokes.length) actions.push({ type: 'clearBoard' });
    for (const stroke of FLOWER_STROKES) actions.push({ type: 'stroke', stroke: structuredClone(stroke) });
  }
  return { actions, alreadyDrawn, clearedStrokes };
}

function planPhotoDraft(state) {
  const photos = livePhotos(state);
  // Match rule: live photos in Pictures first, then any other folder. Deterministic order.
  const ordered = [
    ...photos.filter((f) => f.folder === 'Pictures'),
    ...photos.filter((f) => f.folder !== 'Pictures'),
  ];
  const ids = ordered.map((f) => f.id);
  const attached = ids.slice(0, MAX_ATTACHMENTS);
  const selected = ids[0] ?? '';
  const pane = ordered.some((f) => f.folder === 'Pictures') ? 'Pictures' : (ordered[0]?.folder ?? 'Pictures');
  const to =
    state.contacts.find((c) => c.email)?.email ||
    state.mail.find((m) => m.folder === 'Inbox')?.from ||
    state.user.email ||
    'recipient@example.test';
  const count = ids.length;
  const subject = count ? `Photo selection: ${count} photo${count === 1 ? '' : 's'}` : 'Photo selection: no matching photos';
  const lines = ordered.map((f, i) => `${i + 1}. ${f.name} (${f.folder})`);
  const body = [
    count
      ? `I found ${count} photo${count === 1 ? '' : 's'} on this device.`
      : 'I found no matching photos on this device.',
    ...(lines.length ? ['', ...lines] : []),
    ...(count > MAX_ATTACHMENTS ? ['', `Attached the first ${MAX_ATTACHMENTS}; ${count - MAX_ATTACHMENTS} more listed above.`] : []),
  ].join('\n');

  const actions = [];
  const photosWin = ensureWindow(state, actions, 'photos', { id: 'photos', pane: '', selected });
  if (photosWin && (photosWin.pane !== '' || photosWin.selected !== selected))
    actions.push({ type: 'view', id: photosWin.id, pane: '', selected });

  const filesWin = ensureWindow(state, actions, 'files', { id: 'files', pane, selected });
  if (filesWin && (filesWin.pane !== pane || filesWin.selected !== selected))
    actions.push({ type: 'view', id: filesWin.id, pane, selected });

  for (const id of ids) if (!state.favorites.includes(id)) actions.push({ type: 'favorite', id });

  const mailWin = ensureWindow(state, actions, 'mail', { id: 'mail', pane: 'Compose' });
  if (mailWin && mailWin.pane !== 'Compose') actions.push({ type: 'view', id: mailWin.id, pane: 'Compose' });
  const draft = state.draft;
  const draftMatches =
    draft.to === to &&
    draft.subject === subject &&
    draft.body === body &&
    same(draft.attachments, attached);
  if (!draftMatches) actions.push({ type: 'draft', values: { to, subject, body, attachments: attached } });

  return { actions, ids, attached, selected, pane, to, subject, body, skippedFavorites: ids.filter((id) => state.favorites.includes(id)), draftMatches };
}

function facts(s) {
  const pick = (app) => {
    const w = lastWindow(s, app);
    return w ? { id: w.id, pane: w.pane, selected: w.selected, minimized: w.minimized } : null;
  };
  return {
    windows: s.windows.map((w) => w.app + (w.minimized ? ':min' : '')),
    photosWindow: pick('photos'),
    filesWindow: pick('files'),
    paintWindow: pick('whiteboard'),
    mailWindow: pick('mail'),
    livePhotos: livePhotos(s).map((f) => f.id),
    favorites: [...s.favorites],
    strokes: s.strokes.length,
    draft: {
      to: s.draft.to,
      subject: s.draft.subject,
      attachments: s.draft.attachments.map((a) => (typeof a === 'string' ? a : a.name)),
    },
  };
}

function describe(action) {
  switch (action.type) {
    case 'open':
      return `open ${action.app} window`;
    case 'focus':
      return `focus window ${action.id}`;
    case 'view':
      return `update window ${action.id}: ${Object.keys(action).filter((k) => !['type', 'id'].includes(k)).join(', ')}`;
    case 'clearBoard':
      return 'clear existing paint strokes';
    case 'stroke':
      return `paint ${action.stroke.color} stroke (${action.stroke.points.length} points, width ${action.stroke.width})`;
    case 'favorite':
      return `mark photo ${action.id} as favorite`;
    case 'draft':
      return `compose draft to ${action.values.to} with ${action.values.attachments.length} attachment(s)`;
    default:
      return action.type;
  }
}

const check = (id, label, pass, detail) => ({ id, label, pass: Boolean(pass), detail });

const SCENARIOS = [
  {
    id: 'find-photos',
    title: 'Find all photos on this device and display them on screen',
    prompt: 'find all photos on this device and display them on screen',
    deterministic: true,
    mode: MODE,
    plan: planShowPhotos,
    summary: (s, { plan }) => ({
      photos: plan.photos,
      count: plan.photos.length,
      window: facts(s).photosWindow,
      message: plan.photos.length ? `${plan.photos.length} photo(s) shown in Photos library` : 'Photos library shows its empty state',
    }),
    verify: (s, { plan }) => {
      const photos = livePhotos(s).map((f) => f.id);
      const w = lastWindow(s, 'photos');
      const library = w && w.pane === '' && w.selected === '';
      return [
        check('found-photos', 'All live photos found in snapshot', same(photos, plan.photos), `${photos.length} live photo(s): ${photos.join(', ') || 'none'}`),
        check('photos-window', 'Photos window is open and visible', Boolean(w) && !w.minimized, w ? `window ${w.id} open` : 'no photos window'),
        check('library-view', 'Photos library lists every found photo', Boolean(library), w ? `pane="${w.pane}", selected="${w.selected}"` : 'no photos window'),
        check('no-non-photos', 'Trashed files and non-photo files are excluded', photos.every((id) => s.files.find((f) => f.id === id && f.art && !f.trashed)), `${photos.length} displayed, ${s.files.filter((f) => !f.art || f.trashed).length} excluded`),
        check('empty-safe', 'Empty library state is handled', photos.length > 0 || Boolean(library), photos.length ? 'photos shown' : 'library shows "No photos in this view."'),
      ];
    },
  },
  {
    id: 'paint-flower',
    title: 'Using MS Paint draw a flower',
    prompt: 'using MS Paint draw a flower',
    deterministic: true,
    mode: MODE,
    plan: planPaintFlower,
    summary: (s, { plan }) => ({
      strokes: s.strokes.length,
      clearedStrokes: plan.clearedStrokes,
      alreadyDrawn: plan.alreadyDrawn,
      palette: PALETTE,
      window: facts(s).paintWindow,
    }),
    verify: (s, { plan, trace }) => {
      const w = lastWindow(s, 'whiteboard');
      const petals = s.strokes.filter((x) => x.color === PALETTE.petal);
      const inBounds = s.strokes.every((x) => x.points.every(([px, py]) => px >= 0 && px <= 100 && py >= 0 && py <= 100));
      const replan = planPaintFlower(s);
      const drawingActions = (list) => list.filter((a) => a.type === 'stroke' || a.type === 'clearBoard').length;
      return [
        check('paint-window', 'Paint window is open and visible', Boolean(w) && !w.minimized, w ? `window ${w.id} open` : 'no whiteboard window'),
        check('flower-strokes', 'Canvas holds the flower drawing', same(s.strokes, FLOWER_STROKES), `${s.strokes.length} stroke(s), expected ${FLOWER_STROKES.length}`),
        check('petals', 'Six red petals, yellow centre, green stem and leaves', petals.length === 6 && s.strokes.some((x) => x.color === PALETTE.center) && s.strokes.some((x) => x.color === PALETTE.stem), `${petals.length} petal strokes`),
        check('canvas-bounds', 'All stroke points stay inside the canvas', inBounds, `${s.strokes.reduce((n, x) => n + x.points.length, 0)} points checked`),
        check('palette-visible', 'Paint toolbar shows flower palette', Boolean(w) && w.selected === PALETTE.petal && w.query === '5', w ? `color=${w.selected}, width=${w.query}` : 'no whiteboard window'),
        check('prior-board-cleared', 'Any earlier scribbles were cleared before drawing', plan.clearedStrokes === 0 || trace.some((t) => t.type === 'clearBoard'), plan.clearedStrokes ? `${plan.clearedStrokes} prior stroke(s) cleared` : 'board was clean or already held the flower'),
        check('idempotent', 'Rerun on final state adds no drawing actions', drawingActions(replan.actions) === 0, `${drawingActions(replan.actions)} drawing action(s) on rerun`),
      ];
    },
  },
  {
    id: 'photo-draft',
    title: 'Find photos, select matching files and compose a draft',
    prompt: 'find photos on this device, select the matching files and compose a draft with them',
    deterministic: true,
    mode: MODE,
    plan: planPhotoDraft,
    summary: (s, { plan }) => ({
      matches: plan.ids,
      attachments: plan.attached,
      skippedFavorites: plan.skippedFavorites,
      draft: { to: plan.to, subject: plan.subject, body: plan.body, attachments: plan.attached },
      windows: facts(s),
    }),
    verify: (s, { plan, trace }) => {
      const photos = livePhotos(s);
      const ordered = [...photos.filter((f) => f.folder === 'Pictures'), ...photos.filter((f) => f.folder !== 'Pictures')];
      const ids = ordered.map((f) => f.id);
      const selected = ids[0] ?? '';
      const attached = ids.slice(0, MAX_ATTACHMENTS);
      const pw = lastWindow(s, 'photos');
      const fw = lastWindow(s, 'files');
      const mw = lastWindow(s, 'mail');
      const d = s.draft;
      return [
        check('found-photos', 'Matching photos derived from snapshot', same(ids, plan.ids), `${ids.length} match(es): ${ids.join(', ') || 'none'}`),
        check('photos-window', 'Photos window shows the first match', Boolean(pw) && !pw.minimized && pw.pane === '' && pw.selected === selected, pw ? `selected="${pw.selected}"` : 'no photos window'),
        check('files-window', 'File Explorer opens the match folder and selects a file', Boolean(fw) && !fw.minimized && fw.pane === plan.pane && fw.selected === selected, fw ? `pane="${fw.pane}", selected="${fw.selected}"` : 'no files window'),
        check('favorites-marked', 'Every match is marked in Photos favorites', ids.every((id) => s.favorites.includes(id)), `${s.favorites.length} favorite(s); already set: ${plan.skippedFavorites.join(', ') || 'none'}`),
        check('draft-composed', 'Mail draft has recipient, subject and body', d.to === plan.to && Boolean(d.to.trim()) && d.subject === plan.subject && d.body === plan.body, `to=${d.to}, subject="${d.subject}"`),
        check('draft-attachments', 'Draft attaches the matching photos', same(d.attachments, attached) && d.attachments.length <= MAX_ATTACHMENTS, `${d.attachments.length} attached${ids.length > MAX_ATTACHMENTS ? ` of ${ids.length} (capped at ${MAX_ATTACHMENTS})` : ''}`),
        check('mail-window', 'Mail window is open and visible', Boolean(mw) && !mw.minimized, mw ? `window ${mw.id} open` : 'no mail window'),
        check('cross-app', 'Photos, files and mail all reflect the same selection', Boolean(pw && fw && mw) && pw.selected === selected && fw.selected === selected && same(d.attachments, attached), `${new Set(trace.map((t) => t.type)).size} action type(s): ${[...new Set(trace.map((t) => t.type))].join(', ') || 'none'}`),
        check('empty-safe', 'Zero matches still composes a safe draft', ids.length > 0 || (d.attachments.length === 0 && Boolean(d.to.trim())), ids.length ? 'matches attached' : 'no matches; draft without attachments'),
      ];
    },
  },
];

export const scenarios = SCENARIOS.map(({ id, title, prompt, deterministic, mode }) => ({ id, title, prompt, deterministic, mode }));

export function runScenario(id, state, { dispatch } = {}) {
  const scenario = SCENARIOS.find((s) => s.id === id);
  if (!scenario) throw Error(`Unknown scenario: ${id}. Known: ${SCENARIOS.map((s) => s.id).join(', ')}`);
  if (dispatch != null && typeof dispatch !== 'function') throw Error('dispatch must be a function');
  const os = createOS(state ?? {});
  const initial = os.snapshot();
  const plan = scenario.plan(initial);
  const actions = plan.actions;
  const trace = [];
  for (const action of actions) {
    const before = facts(os.getState());
    dispatch?.(action);
    os.dispatch(action);
    trace.push({
      step: trace.length + 1,
      type: action.type,
      action,
      effect: describe(action),
      before,
      after: facts(os.getState()),
    });
  }
  const finalState = os.snapshot();
  const checks = scenario.verify(finalState, { initial, plan, trace, actions });
  return {
    id: scenario.id,
    title: scenario.title,
    prompt: scenario.prompt,
    deterministic: true,
    mode: MODE,
    actions,
    trace,
    result: {
      summary: scenario.summary(finalState, { initial, plan, trace }),
      finalState,
    },
    verification: { passed: checks.every((c) => c.pass), checks },
  };
}
