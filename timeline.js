// Global Parallel Universes timeline recorder for PseudoOS Studio.
// Pure logic: no DOM, no timers, no PseudoOS import. Parent subscribes the live OS:
//   const rec = createRecorder({ getState: () => os.snapshot(), restoreState: (s) => os.load(s), onChange });
//   const off = os.subscribe((state, actions) => rec.record(state, actions));
// restoreState must be synchronous; PseudoOS load publishes an empty-action revision that record() ignores.
// shortcut: entries are unbounded and snapshots are structured clones; add a cap if a long session holds too much memory.

const clone = (value) => (value === undefined ? undefined : structuredClone(value));

function equal(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((value, i) => equal(value, b[i]));
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

function diff(a, b, path = '', out = []) {
  if (equal(a, b)) return out;
  const both = a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b);
  if (!both) {
    if (a === undefined) out.push({ path, b: clone(b) });
    else if (b === undefined) out.push({ path, a: clone(a) });
    else out.push({ path, a: clone(a), b: clone(b) });
    return out;
  }
  const keys = Array.isArray(a)
    ? Array.from({ length: Math.max(a.length, b.length) }, (_, i) => String(i))
    : [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const key of keys) {
    const next = Array.isArray(a) ? `${path}[${key}]` : path ? `${path}.${key}` : key;
    diff(a[key], b[key], next, out);
  }
  return out;
}

function activeApp(state) {
  if (state.locked) return 'lock';
  if (state.mobileHome) return 'home';
  const win = Array.isArray(state.windows) ? state.windows.findLast((w) => w && !w.minimized) : null;
  return win?.app || 'desktop';
}

function changedFields(prev, next) {
  if (!prev) return [];
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  return [...keys].filter((key) => !equal(prev[key], next[key])).sort();
}

function actionLabel(action) {
  switch (action?.type) {
    case 'system': return `Switch OS → ${action.os}`;
    case 'open': return `Open ${action.app}`;
    case 'close': return `Close ${action.app}`;
    case 'cell': return `${action.id} ${action.address} = ${action.value}`;
    case 'draft': return 'Update draft';
    case 'task': return `Task ${action.task?.title || action.task?.id || ''}`.trim();
    case 'write': return `Write ${action.id}`;
    default: return String(action?.type || 'action');
  }
}

export function createRecorder({ getState, restoreState, onChange } = {}) {
  if (typeof restoreState !== 'function') throw TypeError('createRecorder needs restoreState(state)');
  if (getState !== undefined && typeof getState !== 'function') throw TypeError('getState must be a function');
  if (onChange !== undefined && typeof onChange !== 'function') throw TypeError('onChange must be a function');

  const entries = [];
  let live = true;
  let cursor = null;
  let parkedLive = null;
  let suspended = false;

  const status = () => ({ live, cursor, count: entries.length });
  const emit = () => onChange?.(status());
  const meta = (entry) => ({ index: entry.index, label: entry.label, os: entry.os, app: entry.app, changed: [...entry.changed], actions: clone(entry.actions) });

  function append(state, actions) {
    const prev = entries.at(-1)?.state ?? null;
    const entry = {
      index: entries.length,
      label: actions.length ? actions.map(actionLabel).join(' + ') : prev ? 'External state load' : 'Initial state',
      os: state.os ?? null,
      app: activeApp(state),
      changed: changedFields(prev, state),
      actions,
      state,
    };
    entries.push(entry);
    return entry;
  }

  function restore(state) {
    suspended = true;
    try { restoreState(clone(state)); } finally { suspended = false; }
  }

  // The live OS state at the moment we leave live; falls back to the last recorded snapshot.
  function currentLive() {
    const state = typeof getState === 'function' ? getState() : entries.at(-1)?.state;
    return state == null ? null : clone(state);
  }

  if (typeof getState === 'function') {
    const initial = getState();
    if (initial != null) append(clone(initial), []);
  }

  return {
    // state: PseudoOS snapshot; action: one action, an action array, or nothing for a non-action revision.
    record(state, action) {
      if (suspended || state == null || !live) return null;
      const actions = (action == null ? [] : Array.isArray(action) ? action : [action]).map(clone);
      const next = clone(state);
      const last = entries.at(-1);
      if (last && !actions.length && equal(last.state, next)) return null;
      const entry = append(next, actions);
      emit();
      return meta(entry);
    },

    list() { return entries.map(meta); },

    seek(index) {
      const entry = Number.isInteger(index) ? entries[index] : null;
      if (!entry) throw Error(`Timeline index out of range: ${index}`);
      const parked = live ? currentLive() : parkedLive;
      restore(entry.state);
      parkedLive = parked;
      cursor = index;
      live = false;
      emit();
      return status();
    },

    // Restores every recorded snapshot from the first entry to the last, then stays on the last entry.
    replay() {
      if (!entries.length) return status();
      const parked = live ? currentLive() : parkedLive;
      let restored = -1;
      try {
        for (let i = 0; i < entries.length; i++) {
          restore(entries[i].state);
          restored = i;
        }
      } finally {
        if (restored >= 0) {
          parkedLive = parked;
          cursor = restored;
          live = false;
          emit();
        }
      }
      return status();
    },

    compare(indexA, indexB) {
      if (!Number.isInteger(indexA) || !entries[indexA]) throw Error(`Timeline index out of range: ${indexA}`);
      if (!Number.isInteger(indexB) || !entries[indexB]) throw Error(`Timeline index out of range: ${indexB}`);
      const changes = diff(entries[indexA].state, entries[indexB].state);
      return { indexA, indexB, same: changes.length === 0, changes };
    },

    returnLive() {
      if (live) return status();
      if (parkedLive != null) restore(parkedLive);
      parkedLive = null;
      cursor = null;
      live = true;
      emit();
      return status();
    },
  };
}
