// F03 Store: Microsoft Store-style "Add app" module.
// UI-only: generation goes through app-factory.mjs (offline, deterministic), and PseudoOS snapshot
// install/reopen is routed by the parent through callbacks. No network or model calls here.
import { planApp, createApp, validateApp } from './app-factory.js?v=mxwrwird';

export const STORAGE_KEY = 'pseudoos-studio.store.v1';
export const ARCHETYPE_META = {
  timeline: { icon: '▶', label: 'Timeline editor' },
  layers: { icon: '◫', label: 'Layer editor' },
  flow: { icon: '⚙', label: 'Flow automation' },
};

const CSS = `
.store-shell{--store-accent:#0067b8;background:#f3f3f3;color:#1b1b1b;border:1px solid #d6d6d6;border-radius:10px;padding:14px;font:14px/1.4 "Segoe UI",system-ui,sans-serif;display:grid;gap:10px}
.store-head{display:flex;align-items:center;gap:8px}.store-head h2{margin:0;font-size:18px;font-weight:700}.store-sim{margin-left:auto;font-size:10px;letter-spacing:.06em;text-transform:uppercase;background:#e6f2fb;color:#005a9e;border:1px solid #b7d9f2;border-radius:999px;padding:2px 8px}
.store-sub{margin:0;color:#555;font-size:12px}
.store-prompt-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:end}
.store-prompt{width:100%;min-height:58px;padding:8px;border:1px solid #b9b9b9;border-radius:6px;background:#fff;color:#1b1b1b;font:inherit;resize:vertical}
.store-btn{width:auto;padding:7px 14px;border:1px solid #0067b8;border-radius:6px;background:#0067b8;color:#fff;font:inherit;font-weight:650;cursor:pointer}
.store-btn:hover{background:#005a9e}.store-btn:disabled{opacity:.5;cursor:not-allowed}
.store-btn.secondary{background:#fff;color:#0067b8;border-color:#0067b8}.store-btn.secondary:hover{background:#e6f2fb}
.store-progress{list-style:none;margin:0;padding:0;display:grid;gap:2px;font-size:12px;color:#444}
.store-progress:empty{display:none}
.store-progress li{display:flex;gap:6px;align-items:center}
.store-progress li[data-status=running]{color:#005a9e}.store-progress li[data-status=done]{color:#107c10}.store-progress li[data-status=error]{color:#c42b1c}
.store-status{margin:0;min-height:18px;font-size:12px;color:#333}
.store-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
.store-card{--store-accent:#0067b8;background:#fff;border:1px solid #d6d6d6;border-radius:8px;padding:12px;display:grid;gap:8px;box-shadow:0 1px 2px #0000000d}
.store-card.bad{border-color:#c42b1c}
.store-card-top{display:flex;gap:10px;align-items:center}
.store-icon{width:42px;height:42px;flex:0 0 42px;border-radius:8px;display:grid;place-items:center;background:var(--store-accent);color:#fff;font-size:20px}
.store-card h3{margin:0;font-size:14px}.store-card small{color:#666;font-size:11px}
.store-caps{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:4px}
.store-caps li{font-size:10px;background:#f0f0f0;border-radius:999px;padding:2px 7px;color:#333}
.store-card-status{margin:0;font-size:11px;color:#555}
.store-card.bad .store-card-status{color:#c42b1c}
.store-actions{display:flex;gap:6px;flex-wrap:wrap}.store-actions .store-btn{padding:5px 10px;font-size:12px}
.store-empty{margin:0;color:#666;font-size:12px}
@media(max-width:560px){.store-prompt-row{grid-template-columns:1fr}}
`;

/** Accepts a raw package, { ok, pkg|package }, or a failed result; never throws. */
export function unpackPackage(result) {
  if (result == null || typeof result !== 'object' || Array.isArray(result)) {
    return { ok: false, errors: ['Generator must return an app package object.'] };
  }
  if (result.ok === false) {
    return { ok: false, errors: Array.isArray(result.errors) && result.errors.length ? result.errors.map(String) : ['Generation failed.'] };
  }
  const pkg = result.pkg || result.package || (result.version === 1 ? result : null);
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return { ok: false, errors: ['Generator did not return an app package.'] };
  return { ok: true, pkg, errors: [] };
}

/**
 * prompt -> planApp -> generate (createApp by default) -> validateApp.
 * options.generate(prompt, plan) may return a raw package or { ok, pkg|package, errors }.
 * options.onStep(step) is awaited after each progress update so the UI can paint.
 */
export async function buildApp(prompt, options = {}) {
  const text = String(prompt ?? '').trim();
  const steps = [];
  const emit = async (id, label, status, detail = '') => {
    const step = { id, label, status, detail };
    const at = steps.findIndex((s) => s.id === id);
    if (at >= 0) steps[at] = step; else steps.push(step);
    if (typeof options.onStep === 'function') await options.onStep({ ...step, steps: steps.map((s) => ({ ...s })) });
  };
  if (!text) {
    await emit('plan', 'Read prompt', 'error', 'Enter a prompt first.');
    return { ok: false, stage: 'plan', plan: null, pkg: null, errors: ['Enter a prompt describing the app you want.'], steps };
  }
  let plan = null;
  await emit('plan', 'Plan capabilities', 'running');
  try {
    plan = planApp(text);
    await emit('plan', 'Plan capabilities', 'done', `${plan.archetype} · ${plan.capabilities.length} capabilities${plan.fallback ? ' · fallback' : ''}`);
  } catch (error) {
    await emit('plan', 'Plan capabilities', 'error', error.message);
    return { ok: false, stage: 'plan', plan: null, pkg: null, errors: [error.message], steps };
  }
  const generate = typeof options.generate === 'function' ? options.generate : (value) => createApp(value);
  await emit('create', 'Build app package', 'running');
  let raw;
  try {
    raw = await generate(text, plan);
  } catch (error) {
    await emit('create', 'Build app package', 'error', error.message);
    return { ok: false, stage: 'create', plan, pkg: null, errors: [error.message], steps };
  }
  const unpacked = unpackPackage(raw);
  if (!unpacked.ok) {
    await emit('create', 'Build app package', 'error', unpacked.errors.join(' '));
    return { ok: false, stage: 'create', plan, pkg: null, errors: unpacked.errors, steps };
  }
  await emit('create', 'Build app package', 'done', unpacked.pkg.app?.name || unpacked.pkg.app?.id || '');
  await emit('validate', 'Validate package', 'running');
  let validation;
  try {
    validation = validateApp(unpacked.pkg);
  } catch (error) {
    validation = { ok: false, errors: [error.message] };
  }
  if (!validation?.ok) {
    const errors = validation?.errors?.length ? validation.errors.map(String) : ['Package validation failed.'];
    await emit('validate', 'Validate package', 'error', errors.join(' '));
    return { ok: false, stage: 'validate', plan, pkg: unpacked.pkg, errors, steps };
  }
  if (!plan) plan = unpacked.pkg.plan || null;
  await emit('validate', 'Validate package', 'done', 'Replay dry-run passed');
  return { ok: true, stage: 'validate', plan, pkg: unpacked.pkg, errors: [], steps };
}

function el(doc, tag, props = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'text') node.textContent = String(value);
    else if (key === 'class') node.className = String(value);
    else if (key === 'id') node.id = String(value);
    else if (key === 'disabled') node.disabled = !!value;
    else if (key === 'hidden') node.hidden = !!value;
    else if (key === 'value') node.value = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) if (child != null) node.append(child);
  return node;
}

const nextFrame = () => new Promise((resolve) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
  else Promise.resolve().then(resolve);
});

/**
 * Mount the Store UI into root.
 * options: {
 *   onInstall(payload) -> parent installs payload.pkg into the PseudoOS snapshot; return {ok, state?} or throw,
 *   onReopen(payload)  -> parent reopens an installed app (falls back to onInstall with payload.reopen = true),
 *   onGenerate(payload)-> notified after a package is generated and validated,
 *   generate(prompt, plan) -> optional generator override (default createApp),
 *   storage, document, apps: [{pkg, plan}] optional initial apps (restored as installed)
 * }
 * payload = { id, pkg, plan, source: 'store', reopen? }
 */
export function mount(root, options = {}) {
  if (!root || typeof root.append !== 'function') throw new Error('mount needs a root element.');
  const doc = options.document || root.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc) throw new Error('mount needs a document.');
  const storage = options.storage !== undefined
    ? options.storage
    : (() => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; } })();
  const state = { apps: [], prompt: '', busy: false, error: null, progress: [] };

  const make = (tag, props = {}, children = []) => el(doc, tag, props, children);
  const shell = make('section', { id: 'store-shell', class: 'store-shell', 'aria-label': 'Add apps' }, [
    make('div', { class: 'store-head' }, [
      make('h2', { id: 'store-title', text: 'Add apps' }),
      make('button', { id: 'store-clear', class: 'store-btn secondary', type: 'button', text: 'Clear generations', hidden: true }),
    ]),
    make('p', { class: 'store-sub', text: 'Choose a starting point or type a brief. Review the local template before you build.' }),
    make('div', { class: 'store-prompt-row' }, [
      make('textarea', { id: 'store-prompt', class: 'store-prompt', rows: '2', placeholder: 'e.g. a timeline video editor for a wedding film studio', 'aria-label': 'Describe the app you want' }),
      make('button', { id: 'store-generate', class: 'store-btn', type: 'button', text: 'Generate app' }),
    ]),
    make('div', { id: 'store-plan', hidden: true, style: 'border-left:3px solid #08745f;padding:9px;background:#edf7f5;color:#173d38;line-height:1.5;overflow-wrap:anywhere' }),
    make('ol', { id: 'store-progress', class: 'store-progress', 'aria-live': 'polite', 'aria-label': 'Generation progress' }),
    make('p', { id: 'store-status', class: 'store-status', role: 'status' }),
    make('div', { id: 'store-cards', class: 'store-cards' }),
  ]);
  root.append(make('style', { text: CSS }), shell);

  const promptEl = findEl(shell, 'store-prompt');
  const generateBtn = findEl(shell, 'store-generate');
  const preview = findEl(shell, 'store-plan');
  function previewPlan() {
    const text = promptEl.value.trim();
    preview.hidden = !text;
    if (!text) return;
    const plan = planApp(text);
    const brief = {
      layers: `1920 × 1080 poster · 4 layers. Start the subject at ${Math.round(plan.subjectOpacity * 100)}% opacity. Toggle the headline, adjust the grade or reorder layers.`,
      timeline: '24 seconds · 30 fps. Trim the interview, move B-roll between tracks and scrub the playhead.',
      flow: `Route orders above $${plan.threshold} to the account manager. Archive smaller or equal orders. Try “n8n orders over $300”.`,
    };
    preview.replaceChildren(make('strong', { text: `Plan · ${plan.title}` }),
      make('div', { text: plan.fallback ? 'No matching template. Try photo, timeline or automation.' : brief[plan.archetype] }),
      make('small', { text: plan.archetype === 'layers' ? 'Try adding “subject at 25%” to change the starting image.' : `Local template · ${ARCHETYPE_META[plan.archetype].label}` }));
  }
  promptEl.addEventListener('input', () => {
    if (state.busy) return;
    previewPlan();
    state.progress = [];
    renderProgress();
    setStatus('');
  });
  const progressEl = findEl(shell, 'store-progress');
  const statusEl = findEl(shell, 'store-status');
  const cardsEl = findEl(shell, 'store-cards');

  function findEl(node, id) {
    if (node.id === id) return node;
    for (const child of node.children || []) {
      if (!child || typeof child !== 'object' || !child.children) continue;
      const found = findEl(child, id);
      if (found) return found;
    }
    return null;
  }

  function setStatus(text) { statusEl.textContent = text; }
  function syncBusy() {
    generateBtn.disabled = state.busy;
    shell.setAttribute('aria-busy', state.busy ? 'true' : 'false');
  }
  function publicApp(app) {
    return { id: app.id, name: app.pkg.app.name, archetype: app.pkg.app.archetype, status: app.status, installed: app.status === 'installed', installedAt: app.installedAt || null, error: app.error || null, pkg: app.pkg, plan: app.plan };
  }
  function entryFor(pkg, plan, status) {
    return { id: pkg.app.id, pkg, plan: plan || pkg.plan || null, status, installedAt: status === 'installed' ? new Date().toISOString() : null, error: null };
  }
  function save() {
    if (!storage) return;
    try {
      const apps = state.apps.filter((a) => a.status === 'installed').map((a) => ({ pkg: a.pkg, plan: a.plan, installedAt: a.installedAt }));
      storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, apps }));
    } catch (error) { console.warn('Store save skipped:', error.message); }
  }
  function load() {
    const candidates = [];
    if (storage) {
      try {
        const stored = JSON.parse(storage.getItem(STORAGE_KEY) || 'null');
        for (const item of stored?.apps || []) candidates.push(item);
      } catch (error) { console.warn('Store restore skipped:', error.message); }
    }
    for (const item of options.apps || []) candidates.push(item);
    for (const item of candidates) {
      const unpacked = unpackPackage(item?.pkg ? item : item?.version === 1 ? { pkg: item } : null);
      if (!unpacked.ok) continue;
      const check = validateApp(unpacked.pkg);
      if (!check?.ok) continue;
      const entry = entryFor(unpacked.pkg, item.plan, 'installed');
      if (item.installedAt) entry.installedAt = item.installedAt;
      const at = state.apps.findIndex((a) => a.id === entry.id);
      if (at >= 0) state.apps[at] = entry; else state.apps.push(entry);
    }
  }

  function renderProgress() {
    progressEl.replaceChildren(...state.progress.map((step) => {
      const mark = step.status === 'done' ? '✓' : step.status === 'error' ? '✕' : '…';
      const detail = step.detail ? ' — ' + step.detail : '';
      return make('li', { id: 'store-step-' + step.id, 'data-status': step.status, text: `${mark} ${step.label}${detail}` });
    }));
  }
  const clearBtn = findEl(shell, 'store-clear');
  clearBtn.addEventListener('click', async () => {
    if (state.busy || state.apps.some(a => a.status === 'installing')) return;
    if (!confirm('Remove all generated apps from this Store, including their packages and bookmarks in the current workspace? Other files and timeline history stay intact.')) return;
    state.busy = true;
    syncBusy();
    renderCards();
    try {
      await options.onClear?.(state.apps.map(publicApp));
      storage?.removeItem(STORAGE_KEY);
      state.apps = [];
      state.progress = [];
      state.prompt = promptEl.value = '';
      state.error = null;
      preview.hidden = true;
      renderProgress();
      setStatus('Generated apps cleared.');
    } catch (error) { setStatus(`Could not clear generated apps: ${error.message}`); }
    finally { state.busy = false; syncBusy(); renderCards(); }
  });
  function renderCards() {
    clearBtn.hidden = !state.apps.length;
    clearBtn.disabled = state.busy || state.apps.some(a => a.status === 'installing');
    if (!state.apps.length) {
      cardsEl.replaceChildren(make('p', { id: 'store-empty', class: 'store-empty', text: 'No apps yet. Describe an app above and select Generate app.' }));
      return;
    }
    cardsEl.replaceChildren(...state.apps.map((app) => {
      const meta = ARCHETYPE_META[app.pkg.app.archetype] || { icon: '▦', label: app.pkg.app.archetype };
      const caps = (app.plan?.capabilities || app.pkg.plan?.capabilities || []).slice(0, 5);
      const statusText = app.status === 'installed'
        ? `Installed${app.installedAt ? ' · ' + app.installedAt.slice(11, 16) + ' UTC' : ''} · bookmarked in Browser`
        : app.status === 'installing' ? 'Installing into PseudoOS…'
          : app.status === 'error' ? `Install failed: ${app.error || 'unknown error'}`
            : 'Ready to install';
      const installBtn = make('button', {
        id: 'store-install-' + app.id, class: 'store-btn' + (app.status === 'installed' ? ' secondary' : ''), type: 'button',
        text: app.status === 'installed' ? 'Reinstall' : app.status === 'installing' ? 'Installing…' : 'Install',
        disabled: app.status === 'installing' || state.busy,
        onClick: () => install(app.id),
      });
      const actions = [installBtn];
      if (app.status === 'installed') {
        actions.push(make('button', { id: 'store-reopen-' + app.id, class: 'store-btn', type: 'button', disabled: state.busy, text: 'Reopen', onClick: () => reopen(app.id) }));
      }
      return make('article', {
        id: 'store-card-' + app.id, class: 'store-card' + (app.status === 'error' ? ' bad' : ''), 'data-app': app.id, 'data-status': app.status,
        style: `--store-accent:${app.pkg.app.accent}`,
      }, [
        make('div', { class: 'store-card-top' }, [
          make('div', { class: 'store-icon', 'aria-hidden': 'true', text: meta.icon }),
          make('div', {}, [
            make('h3', { text: app.pkg.app.name }),
            make('small', { text: `${meta.label} · ${app.pkg.app.id}` }),
          ]),
        ]),
        caps.length ? make('ul', { class: 'store-caps', 'aria-label': 'Capabilities' }, caps.map((cap) => make('li', { text: cap }))) : null,
        make('p', { id: 'store-card-status-' + app.id, class: 'store-card-status', text: statusText }),
        make('div', { class: 'store-actions' }, actions),
      ]);
    }));
  }

  async function generate(promptArg = promptEl.value) {
    if (state.busy) return { ok: false, errors: ['Store is already generating an app.'] };
    const text = String(promptArg ?? '').trim();
    state.prompt = text;
    if (promptEl.value !== text) promptEl.value = text;
    if (!text) {
      state.error = 'Enter a prompt describing the app you want.';
      setStatus(state.error);
      if (typeof promptEl.focus === 'function') promptEl.focus();
      return { ok: false, errors: [state.error] };
    }
    previewPlan();
    if (planApp(text).fallback) {
      state.error = 'No matching template. Choose a video editor, photo editor or automation.';
      setStatus(state.error);
      return { ok: false, errors: [state.error] };
    }
    state.busy = true;
    state.error = null;
    state.progress = [];
    renderProgress();
    renderCards();
    syncBusy();
    setStatus('Planning and building the app offline…');
    try {
      const result = await buildApp(text, {
        generate: options.generate,
        onStep: (step) => {
          state.progress = step.steps;
          renderProgress();
          return nextFrame();
        },
      });
      if (!result.ok) {
        state.error = result.errors.join(' ');
        setStatus(`Could not build app: ${state.error}`);
        return result;
      }
      const entry = entryFor(result.pkg, result.plan, 'ready');
      const at = state.apps.findIndex((a) => a.id === entry.id);
      if (at >= 0) state.apps[at] = entry; else state.apps.unshift(entry);
      renderCards();
      setStatus(`Built ${entry.pkg.app.name}. Select Install to add it to PseudoOS.`);
      if (typeof options.onGenerate === 'function') {
        try { await options.onGenerate({ prompt: text, plan: entry.plan, pkg: entry.pkg, app: publicApp(entry) }); }
        catch (error) { console.warn('Store onGenerate skipped:', error.message); }
      }
      return { ok: true, app: publicApp(entry), pkg: entry.pkg, plan: entry.plan };
    } finally {
      state.busy = false;
      syncBusy();
      renderCards();
    }
  }

  async function install(id) {
    const app = state.apps.find((a) => a.id === id);
    if (!app) return { ok: false, errors: ['Unknown app: ' + id] };
    if (app.status === 'installing') return { ok: false, errors: ['Install already running.'] };
    app.status = 'installing';
    app.error = null;
    renderCards();
    setStatus(`Installing ${app.pkg.app.name} into PseudoOS…`);
    try {
      const payload = { id: app.id, pkg: typeof structuredClone === 'function' ? structuredClone(app.pkg) : app.pkg, plan: app.plan, source: 'store' };
      const result = typeof options.onInstall === 'function' ? await options.onInstall(payload) : { ok: true };
      if (result && result.ok === false) throw new Error((result.errors?.length ? result.errors : ['Install refused by Studio.']).join(' '));
      app.status = 'installed';
      app.installedAt = new Date().toISOString();
      save();
      renderCards();
      setStatus(`Installed ${app.pkg.app.name}. Reopen it here or from its bookmark in PseudoOS Browser.`);
      return { ok: true, app: publicApp(app), result };
    } catch (error) {
      app.status = 'error';
      app.error = error.message;
      renderCards();
      setStatus(`Install failed: ${error.message}`);
      return { ok: false, errors: [error.message], app: publicApp(app) };
    }
  }

  async function reopen(id) {
    const app = state.apps.find((a) => a.id === id);
    if (!app) return { ok: false, errors: ['Unknown app: ' + id] };
    if (app.status !== 'installed') {
      setStatus('Install the app before reopening it.');
      return { ok: false, errors: ['Install the app before reopening it.'] };
    }
    const route = typeof options.onReopen === 'function' ? options.onReopen : options.onInstall;
    if (typeof route !== 'function') {
      setStatus('No reopen handler is connected.');
      return { ok: false, errors: ['No reopen handler is connected.'] };
    }
    try {
      const payload = { id: app.id, pkg: app.pkg, plan: app.plan, source: 'store', reopen: true };
      const result = await route(payload);
      if (result && result.ok === false) throw new Error((result.errors?.length ? result.errors : ['Reopen refused by Studio.']).join(' '));
      setStatus(`Reopened ${app.pkg.app.name} in PseudoOS.`);
      return { ok: true, app: publicApp(app), result };
    } catch (error) {
      setStatus(`Reopen failed: ${error.message}`);
      return { ok: false, errors: [error.message] };
    }
  }

  generateBtn.addEventListener('click', () => generate());
  promptEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      generate();
    }
  });
  promptEl.addEventListener('input', () => { state.prompt = promptEl.value; });

  load();
  renderCards();
  renderProgress();
  syncBusy();

  return {
    root: shell,
    generate,
    install,
    reopen,
    getApp: (id) => { const app = state.apps.find((a) => a.id === id); return app ? publicApp(app) : null; },
    getState: () => ({ prompt: state.prompt, busy: state.busy, error: state.error, progress: state.progress.map((s) => ({ ...s })), apps: state.apps.map(publicApp) }),
    destroy: () => { shell.remove?.(); },
  };
}
