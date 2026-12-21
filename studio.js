import {
  spokeState,
  reviewSteps,
  jobsCsv,
  SAMPLE_DEMO,
  CODING_INSTRUCTIONS,
  validateDemoPackage,
  makeDescribedDemo,
} from './demos.js';
import { createApp, planApp, validateApp, replayApp, applyAppAction } from './app-factory.js?v=mxwrwird';
import { mount as mountStore } from './store.js?v=mxwrwird';
import { createLaunchPlan, parseSkillPackage, validateTimeline } from './launch-studio.js?v=mxwrwird';
import { scenarios as agentScenarios, runScenario as runAgentScenario } from './agent-playground.js';
import { importOnboardingSkill, applyOnboarding, checkpointOnboarding, resumeOnboarding, renderOnboarding } from './onboarding.js';

const frame = document.getElementById('main-frame');
const nav = document.getElementById('nav');
const menuView = document.getElementById('menu-view');
const panelView = document.getElementById('panel-view');
const panels = [...document.querySelectorAll('.panel')];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let lastCheckpoint = null;
let lastCheckpointOs = 'win11';
let liveState = null;
let liveOs = 'win11';
let eventSeq = 0;
let observedEvents = [];
let timelineEvents = [];
let timelineRestoring = false;
let timelineLive = null;
let timelineSel = 0;
let actionSource = 'user';
let lastRun = null;
let lastPreview = null;
function rememberLaunchRun(run) {
  lastRun = { ...run, id: crypto.randomUUID(), completedAt: new Date().toISOString() };
}
let workspaceLabelOverride = null;
let parallelWorkspaceLabel = null;

const watched = new WeakSet();
const appLabels = {
  files: ['File Explorer', 'Finder', 'My Computer', 'Files', 'Windows Explorer'],
  browser: ['Microsoft Edge', 'Safari', 'Chrome', 'Internet Explorer'],
  mail: ['Outlook', 'Mail', 'Gmail', 'Windows Live Mail'],
  tasks: ['To Do', 'Reminders', 'Tasks'],
  editor: ['Notepad', 'TextEdit', 'Text Editor'],
  settings: ['Settings', 'System Settings', 'Control Panel'],
  calendar: ['Calendar'],
};

function setStatus(id, text) { const el = document.getElementById(id); if (el) el.textContent = text; }
function hasSpoke(state) { return !!state?.files?.some((f) => f.id === 'jobs'); }
function rowOf(state, job) {
  return (state?.files?.find((f) => f.id === 'jobs')?.body || '').split('\n').find((l) => l.startsWith(job + ',')) || '';
}
function cellOf(state, job, index) { return (rowOf(state, job).split(',')[index] || '').trim(); }
function currentOsName() {
  if (liveState?.os) return liveState.os;
  try { return new URL(frame.getAttribute('src') || '', location.href).searchParams.get('os') || 'win11'; } catch { return 'win11'; }
}
function updateUndo() {
  const b = document.getElementById('undo-run');
  if (b) { b.disabled = (!parallelWorkspaceLabel && !lastCheckpoint) || launchBusy; b.textContent = 'Undo run'; }
}
async function captureCurrentState() {
  const live = frame.contentWindow?.pseudoOS;
  if (live) {
    const state = live.snapshot();
    return { state, os: state.os || currentOsName() };
  }
  const osName = currentOsName();
  const os = await openOs('desktop&clean&os=' + encodeURIComponent(osName));
  return { state: os.snapshot(), os: osName };
}
async function saveCheckpoint() {
  try { const c = await captureCurrentState(); lastCheckpoint = c.state; lastCheckpointOs = c.os; updateUndo(); } catch (e) { console.warn('Checkpoint skipped:', e.message); }
}
async function undoRun() {
  if (parallelWorkspaceLabel) return parallelAction(returnParallelOriginal);
  if (!lastCheckpoint || launchBusy) return;
  closeLaunchFrame();
  try {
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(lastCheckpointOs));
    os.stop?.(); os.load(lastCheckpoint);
    if (onboardContext) resetOnboarding();
    lastCheckpoint = null; updateUndo();
    agentReset();
    const b = document.getElementById('undo-run');
    if (b) { b.textContent = 'Restored'; setTimeout(() => { b.textContent = 'Undo run'; }, 1400); }
  } catch (e) { console.warn('Undo failed:', e.message); }
}
document.getElementById('undo-run').addEventListener('click', undoRun);

function selectPanel(name) {
  if (name !== 'onboard' && onboardContext) resetOnboarding();
  if (name !== 'parallel') workspaceLabelOverride = null;
  const appLaunch = document.getElementById('app-launch');
  if (appLaunch && name !== 'app') appLaunch.hidden = true;
  if (appLaunch && name === 'app' && appState && (appError || appState.open)) renderAppAll();
  if (name !== 'launch') closeLaunchFrame();
  for (const p of panels) p.classList.toggle('on', p.id === 'panel-' + name);
  menuView.hidden = true;
  panelView.hidden = false;
  const first = document.querySelector('#panel-' + name + ' h2');
  const title = document.getElementById('panel-title');
  if (title && first) title.textContent = first.textContent;
  first?.focus?.();
}
function showMenu() { if (launchBusy) return; closeLaunchFrame(); panelView.hidden = true; menuView.hidden = false; }
nav.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-case]');
  if (!b) return;
  document.body.classList.remove('rail');
  selectPanel(b.dataset.case);
});
document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', showMenu));
document.getElementById('rail-toggle').addEventListener('click', () => { document.body.classList.add('rail'); showMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (document.body.classList.contains('rail')) document.body.classList.remove('rail');
  else if (!panelView.hidden) showMenu();
});
document.getElementById('os-switch').addEventListener('change', async (e) => {
  const target = e.target.value;
  try {
    try { frame.contentDocument?.activeElement?.blur?.(); } catch (err) { console.warn('Blur before OS switch skipped:', err.message); }
    const os = frame.contentWindow?.pseudoOS;
    if (!os) throw Error('PseudoOS is not ready.');
    os.dispatch({ type: 'system', os: target });
  } catch (err) { console.warn('OS switch failed:', err.message); }
});

function watchOs(os) {
  if (watched.has(os)) return;
  watched.add(os);
  os.subscribe((state, actions) => onLiveState(state, actions, os));
}
function onLiveState(state, actions, os) {
  liveState = state;
  liveOs = state.os;
  scheduleStoreWindow();
  if (!timelineRestoring) recordTimeline(state, actions?.at?.(-1));
  if (!actions.length && parallelWorkspaceLabel) {
    parallelWorkspaceLabel = null;
    updateUndo();
    renderParallel();
  }
  renderWorkspaceName(state);
  updateFlagshipGuide(state);
  const osSel = document.getElementById('os-switch');
  if (osSel && osSel.value !== state.os) osSel.value = state.os;
  if (actions.length) {
    for (const action of actions) {
      observedEvents.push({ seq: ++eventSeq, at: Date.now(), os: state.os, action, source: actionSource });
      if (observedEvents.length > 600) observedEvents.shift();
      if (agentHumanTakeover && !agentActive) {
        agentHumanEvents.push(action);
        if (lastAgentState) {
          renderAgentChecks(lastAgentState, agentTargetQuote, { finished: !!agentFinalState });
          setStatus('agent-result', `Human takeover action recorded (${agentHumanEvents.length}); excluded from the agent score except no-send.`);
        }
      }
      if (agentWatchSend && action.type === 'send') {
        // Sticky: a send stays recorded even if the message is later deleted or archived.
        agentSendObserved = true;
        if (lastAgentState) {
          renderAgentChecks(lastAgentState, agentTargetQuote, { finished: !!agentFinalState });
          setStatus('agent-result', 'Check failed: a send event was observed (even if the message was later deleted or archived). The no-send check fails independently of the current Sent folder.');
        }
      }
    }
  }
  if (onboardContext?.os === os) observeOnboarding(state, actions);
  supportOnState(state);
}

function renderWorkspaceName(state) {
  const ws = document.getElementById('workspace-name');
  ws.textContent = parallelWorkspaceLabel || workspaceLabelOverride || ((state.user?.company || 'Spoke') + ' workspace');
  ws.title = ws.textContent;
}

function timelineActionLabel(action) {
  if (!action) return 'External state load / workspace snapshot';
  if (Array.isArray(action)) return action.map(timelineActionLabel).join(' + ');
  if (action.type === 'open') return 'Open ' + (action.app || 'window') + (action.pane ? ' · ' + action.pane : '');
  if (action.type === 'system') return 'Switch OS to ' + (action.os || '?');
  if (action.type === 'view') return 'View ' + (action.pane || action.query || action.selected || action.id || 'window');
  if (action.type === 'browse') return 'Browse ' + (action.url || '');
  if (action.type === 'cell') return `Edit ${action.id}!${action.address}`;
  if (action.type === 'task') return 'Create task · ' + (action.task?.title || '');
  if (action.type === 'draft') return 'Draft to ' + (action.values?.to || '');
  if (action.type === 'send') return 'Send message';
  if (action.type === 'create' || action.type === 'write') return (action.type === 'create' ? 'Create ' : 'Write ') + (action.file?.name || action.name || action.id || 'item');
  if (action.type === 'stroke') return 'Paint stroke';
  if (action.type === 'favorite') return 'Favorite photo ' + (action.id || '');
  return action.type || 'Action';
}
function timelineSnapshotSummary(snap) {
  if (!snap) return 'No snapshot';
  const front = (snap.windows || []).at(-1);
  const jobs = (snap.files || []).find((f) => f.id === 'jobs')?.body || '';
  const rows = jobs.split('\n').slice(1).filter(Boolean).map((r) => r.split(',')[0] + ' ' + (r.split(',')[4] || '').trim()).join(', ');
  const draft = snap.draft?.to ? `${snap.draft.to} · ${snap.draft.subject || ''}` : 'none';
  const project = (snap.files || []).find((f) => f.id === 'f07-project');
  const exportFile = (snap.files || []).find((f) => f.id === 'f07-export');
  const storePages = (snap.pages || []).filter((p) => (p.url || '').startsWith('store.local/')).map((p) => p.title || p.url);
  const extra = [
    project ? `Project rows: ${Math.max(0, (project.body || '').split('\n').filter(Boolean).length - 1)} · facet ${front?.pane === 'Compose' ? 'mail' : (front?.app === 'editor' ? 'filter "' + (front?.query || 'none') + '"' : 'n/a')}` : '',
    exportFile ? `Export: venues-clean.csv (${Math.max(0, (exportFile.body || '').split('\n').filter(Boolean).length - 1)} rows)` : '',
    storePages.length ? `Installed apps: ${storePages.join(', ')}` : '',
  ].filter(Boolean).join('\n');
  return `OS: ${snap.os || '?'} · date ${snap.date || '?'} ${snap.time || ''}\nFront: ${front ? front.app + (front.pane ? ' · ' + front.pane : '') : 'desktop'}\nJobs: ${rows || 'none'}\nTasks: ${(snap.tasks || []).length} · Draft: ${draft}${extra ? '\n' + extra : ''}`;
}
function recordTimeline(state, action) {
  if (!state || timelineRestoring) return;
  let sig = '';
  try { sig = JSON.stringify(state); } catch { return; }
  if (timelineEvents.length && timelineEvents.at(-1).sig === sig) return;
  let label = timelineActionLabel(action);
  if (!action && timelineEvents.length) {
    const prev = timelineEvents.at(-1).state;
    const changed = ['os', 'files', 'windows', 'tasks', 'mail', 'draft', 'pages', 'strokes', 'favorites', 'folders', 'contacts', 'events'].filter((k) => JSON.stringify(prev?.[k]) !== JSON.stringify(state?.[k]));
    label = changed.length ? 'State change · ' + changed.join(', ') : 'Workspace snapshot';
  }
  timelineEvents.push({ sig, state: structuredClone(state), label, time: state.time || '', os: state.os || '', at: Date.now() });
  if (timelineEvents.length > 200) timelineEvents.shift();
  if (!document.getElementById('timeline-panel')?.hidden) renderTimeline();
}
function timelineLabel(entry, i) { const base = timelineEvents[0]?.at || entry.at || 0; const elapsed = entry.at ? `+${((entry.at - base) / 1000).toFixed(1)}s` : ''; return `#${i + 1} · ${elapsed ? elapsed + ' · ' : ''}${entry.label}`; }
function renderTimeline() {
  const panel = document.getElementById('timeline-panel');
  if (!panel) return;
  const range = document.getElementById('timeline-range');
  const pos = document.getElementById('timeline-pos');
  const summary = document.getElementById('timeline-summary');
  const a = document.getElementById('timeline-a');
  const b = document.getElementById('timeline-b');
  const count = timelineEvents.length;
  timelineSel = Math.max(0, Math.min(timelineSel, Math.max(0, count - 1)));
  range.max = Math.max(0, count - 1); range.value = timelineSel;
  pos.textContent = count ? `${timelineSel + 1} / ${count}` : '0 / 0';
  summary.textContent = count ? `RECORDED #${timelineSel + 1} · ${timelineEvents[timelineSel].label}\n${timelineSnapshotSummary(timelineEvents[timelineSel].state)}` : 'No actions recorded yet. Interact with the OS, then return.';
  const liveSummary = document.getElementById('timeline-live-summary');
  if (liveSummary) {
    const liveSnap = timelineLive || liveState;
    liveSummary.textContent = liveSnap ? `LIVE WORKSPACE${timelineLive ? ' (parked while previewing)' : ' (current)'} · ${timelineSnapshotSummary(liveSnap)}` : 'LIVE WORKSPACE · waiting for OS';
  }
  for (const sel of [a, b]) {
    if (!sel) continue;
    const prev = sel.value;
    sel.replaceChildren();
    timelineEvents.forEach((entry, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = timelineLabel(entry, i); sel.append(o); });
    sel.value = prev && Number(prev) < count ? prev : String(Math.max(0, count - 1));
  }
  if (b && count > 1 && b.value === a?.value) b.value = String(count - 1);
}
function openTimeline() {
  const panel = document.getElementById('timeline-panel');
  if (!panel) return;
  timelineLive = liveState ? structuredClone(liveState) : timelineLive;
  timelineSel = Math.max(0, timelineEvents.length - 1);
  panel.hidden = false;
  document.getElementById('timeline-toggle').setAttribute('aria-pressed', 'true');
  renderTimeline();
}
async function restoreTimelineState(snapshot) {
  if (!snapshot) return;
  if (!timelineLive && liveState) timelineLive = structuredClone(liveState);
  timelineRestoring = true;
  try {
    await runState(structuredClone(snapshot), snapshot.os || 'win11', [], false);
    const mode = document.getElementById('timeline-mode');
    if (mode) mode.textContent = 'Preview: restored recorded position into the simulator · live workspace remains parked. Use Return live to restore it.';
  } finally { timelineRestoring = false; renderTimeline(); }
}
function diffTimelineSnapshots(a, b) {
  if (!a || !b) return 'Pick two recorded positions.';
  const lines = [];
  if ((a.os || '') !== (b.os || '')) lines.push(`OS: ${a.os} → ${b.os}`);
  const fa = (a.windows || []).at(-1), fb = (b.windows || []).at(-1);
  if ((fa?.app || 'desktop') !== (fb?.app || 'desktop') || (fa?.pane || '') !== (fb?.pane || '')) lines.push(`Front: ${fa?.app || 'desktop'} → ${fb?.app || 'desktop'}`);
  const ja = (a.files || []).find((f) => f.id === 'jobs')?.body || '', jb = (b.files || []).find((f) => f.id === 'jobs')?.body || '';
  if (ja !== jb) lines.push('Jobs.csv changed');
  if ((a.tasks || []).length !== (b.tasks || []).length) lines.push(`Tasks: ${(a.tasks || []).length} → ${(b.tasks || []).length}`);
  const fileSig = (s) => (s.files || []).map((f) => `${f.id}:${f.body || ''}`).sort().join('|');
  if (fileSig(a) !== fileSig(b)) lines.push('Files changed: ' + (b.files || []).filter((f) => !(a.files || []).some((g) => g.id === f.id && g.body === f.body)).map((f) => f.name).join(', '));
  if ((a.draft?.subject || '') !== (b.draft?.subject || '') || (a.draft?.body || '') !== (b.draft?.body || '')) lines.push(`Draft: ${a.draft?.subject || 'none'} → ${b.draft?.subject || 'none'}`);
  if ((a.draft?.body || '') !== (b.draft?.body || '')) lines.push(`Draft body A: ${(a.draft?.body || '').slice(0, 120)}\nDraft body B: ${(b.draft?.body || '').slice(0, 120)}`);
  return lines.length ? lines.join('\n') : 'No visible state difference between these positions.';
}
document.getElementById('timeline-toggle')?.addEventListener('click', () => {
  const panel = document.getElementById('timeline-panel');
  if (panel?.hidden) openTimeline(); else { panel.hidden = true; document.getElementById('timeline-toggle').setAttribute('aria-pressed', 'false'); }
});
document.getElementById('timeline-close')?.addEventListener('click', () => { document.getElementById('timeline-panel').hidden = true; document.getElementById('timeline-toggle').setAttribute('aria-pressed', 'false'); });
document.getElementById('timeline-range')?.addEventListener('input', (e) => { timelineSel = Number(e.target.value) || 0; renderTimeline(); });
document.getElementById('timeline-prev')?.addEventListener('click', () => { timelineSel = Math.max(0, timelineSel - 1); renderTimeline(); });
document.getElementById('timeline-next')?.addEventListener('click', () => { timelineSel = Math.min(timelineEvents.length - 1, timelineSel + 1); renderTimeline(); });
document.getElementById('timeline-restore')?.addEventListener('click', async () => { if (timelineEvents[timelineSel]) await restoreTimelineState(timelineEvents[timelineSel].state); });
document.getElementById('timeline-live')?.addEventListener('click', async () => {
  if (!timelineLive) return;
  await restoreTimelineState(timelineLive);
  timelineLive = null;
  const mode = document.getElementById('timeline-mode');
  if (mode) mode.textContent = 'Live workspace restored from the parked snapshot. New actions are recording again.';
  renderTimeline();
});
document.getElementById('timeline-compare')?.addEventListener('click', () => {
  const a = timelineEvents[Number(document.getElementById('timeline-a')?.value)]?.state;
  const b = timelineEvents[Number(document.getElementById('timeline-b')?.value)]?.state;
  document.getElementById('timeline-diff').textContent = diffTimelineSnapshots(a, b);
});
function waitForLoad() { return new Promise((resolve) => frame.addEventListener('load', resolve, { once: true })); }
async function openOs(params = 'desktop&clean&os=win11') {
  const url = './os/?' + params;
  if (frame.getAttribute('src') !== url) {
    const loaded = waitForLoad();
    frame.src = url;
    await loaded;
  }
  for (let i = 0; i < 50; i++) {
    if (frame.contentWindow?.pseudoOS) {
      const os = frame.contentWindow.pseudoOS;
      watchOs(os);
      return os;
    }
    await sleep(100);
  }
  throw new Error('PseudoOS did not become ready.');
}
async function runState(state, osName = 'win11', steps = [], save = true) {
  if (save) await saveCheckpoint();
  const os = await openOs('desktop&clean&os=' + encodeURIComponent(osName));
  os.stop?.();
  const next = { ...state, os: osName };
  if (osName === 'android' || osName === 'ios') next.mobileHome = false;
  os.load(next);
  if (steps.length) await os.batch(steps);
  return os;
}
function copyState(start, steps = []) {
  const lib = frame.contentWindow?.PseudoOS;
  if (!lib?.createOS) throw Error('PseudoOS copy helper unavailable.');
  const os = lib.createOS(structuredClone(start));
  for (const step of steps) if (!('wait' in step)) os.dispatch(step);
  return os.snapshot();
}
function appLabel(app) { return appLabels[app] || [app]; }
function findVisibleControl(labels) {
  try {
    const doc = frame.contentDocument;
    if (!doc) return null;
    const nodes = [...doc.querySelectorAll('button,[role="button"],[role="tab"],a,[aria-label],[title],h1,h2,h3,strong')];
    return nodes.find((el) => {
      if (!el.offsetParent && el.getClientRects().length === 0) return false;
      const text = (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '') + ' ' + (el.textContent || '');
      return labels.some((label) => label && text.toLowerCase().includes(label.toLowerCase()));
    }) || null;
  } catch (err) { console.warn('Control lookup failed:', err.message); return null; }
}
function clickFrameControl(aria) {
  try {
    const doc = frame.contentDocument;
    const btn = [...(doc?.querySelectorAll('button,[role="button"]') || [])].find((el) => (el.getAttribute('aria-label') || '') === aria);
    if (btn) { btn.click(); return true; }
  } catch (err) { console.warn('Presentation control click failed:', err.message); }
  return false;
}
async function highlightStep(step) {
  try {
    const doc = frame.contentDocument;
    if (!doc) return false;
    for (const old of doc.querySelectorAll('[data-studio-hl]')) {
      old.style.outline = ''; old.style.outlineOffset = ''; delete old.dataset.studioHl;
    }
    let labels = [];
    if (step.type === 'open') labels = appLabel(step.app);
    else if (step.type === 'cell' || step.type === 'write') labels = [...appLabel('editor'), 'Jobs', 'Jobs.csv'];
    else if (step.type === 'task') labels = [...appLabel('tasks'), 'Tasks'];
    else if (step.type === 'draft' || step.type === 'send') labels = [...appLabel('mail'), 'Draft', 'New mail'];
    else if (step.type === 'receive') labels = appLabel('mail');
    else labels = ['window', 'app'];
    let target = null;
    if (step.type === 'cell' && step.address) {
      target = [...doc.querySelectorAll('input[aria-label]')].find((el) => el.getAttribute('aria-label') === step.address && (el.offsetParent || el.getClientRects().length)) || null;
    }
    if (!target) target = findVisibleControl(labels);
    if (!target) {
      const osName = liveState?.os || currentOsName();
      if (osName === 'android' || osName === 'ios') {
        const priorSource = actionSource; actionSource = 'presentation';
        clickFrameControl('Home');
        await sleep(220);
        target = findVisibleControl(labels);
        if (!target) {
          clickFrameControl('All apps');
          await sleep(220);
          target = findVisibleControl(labels);
        }
        actionSource = priorSource;
      }
    }
    if (!target) return false;
    target.dataset.studioHl = '1';
    target.style.outline = '3px solid #ffbf47';
    target.style.outlineOffset = '2px';
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    setTimeout(() => { try { target.style.outline = ''; target.style.outlineOffset = ''; delete target.dataset.studioHl; } catch (err) { console.warn('Highlight cleanup skipped:', err.message); } }, 450);
    return true;
  } catch (err) { console.warn('Highlight failed:', err.message); return false; }
}
function dedupeTaskSteps(steps, state) {
  const ids = new Set((state?.tasks || []).map((t) => t.id));
  return steps.filter((s) => {
    if (s.type !== 'task') return true;
    if (ids.has(s.task.id)) return false;
    ids.add(s.task.id);
    return true;
  });
}

/* 01 · Business Digital Twin */
const bizFound = document.getElementById('biz-found');
const bizResult = document.getElementById('biz-result');
const bizCustom = document.getElementById('biz-custom-box');
const bizGenerated = document.getElementById('biz-generated');
const bizWorkflow = document.getElementById('biz-workflow');
let generatedData = null;
let generatedWorkflow = null;
let activeBiz = null;
function setBizFound(html) { bizFound.innerHTML = html; }
function policyThreshold(state, fallback = 100) {
  const text = state?.files?.find((f) => f.id === 'policy')?.body || '';
  const match = text.match(/£\s*(\d+)/);
  return match ? Number(match[1]) : fallback;
}
function bizSpoke() {
  activeBiz = null;
  setBizFound('<b>Spoke</b><span>Neighbourhood bike repair shop · fictional example</span><p>Services: brake repair, wheel repair, collection booking. Source: prepared example, not a live website.</p>');
  bizResult.textContent = 'Spoke example loaded. Change the threshold and choose Show me once. Undo run restores the previous workspace.';
  runState(spokeState(), 'win11', [{ type: 'open', app: 'tasks' }, { type: 'open', app: 'mail' }]).catch((e) => setStatus('biz-result', e.message));
}
function bizStepsFor(base, threshold, custom) {
  const job = custom?.jobId || 'J-104';
  const row = custom?.row || 2;
  const quote = custom?.quote || 145;
  const customer = custom?.customer || 'Maya Chen';
  const email = custom?.email || 'maya@example.test';
  const needsReview = quote > threshold;
  const outcome = needsReview ? (custom?.workflow?.edge?.outcome || 'Request review') : (custom?.workflow?.normal?.outcome || 'Quote ready');
  const status = custom ? outcome : (needsReview ? 'In review' : 'Quote ready');
  const evidence = custom ? (needsReview ? custom.workflow?.edge?.evidence : custom.workflow?.normal?.evidence) : '';
  const steps = [
    { type: 'open', app: 'tasks' },
    { type: 'open', app: 'editor', selected: 'jobs' },
    { type: 'cell', id: 'jobs', address: 'E' + row, value: status },
  ];
  if (needsReview) steps.push({ type: 'task', task: { id: 'review-' + job, title: 'Second review · ' + job, group: 'Jobs', file: 'jobs' } });
  const subject = custom ? job + ' · ' + custom.workflow.title : 'J-104 · quote update';
  const body = custom
    ? `Outcome: ${outcome}. Policy: ${custom.rule}. ${evidence || ''}`.trim()
    : needsReview
      ? 'Thanks — your £145 quote needs a second review. We will confirm shortly.'
      : 'Thanks — your £145 quote is ready for collection.';
  steps.push({ type: 'open', app: 'mail' }, {
    type: 'draft',
    values: { to: email, subject, body, attachments: ['jobs'] },
  });
  return { steps, job, quote, customer, status, needsReview, outcome, threshold };
}
async function bizRun() {
  try {
    const current = await captureCurrentState();
    const base = hasSpoke(current.state) ? current.state : spokeState({ quote: 145 });
    const inputThreshold = Number(document.getElementById('biz-threshold').value) || 100;
    const threshold = activeBiz ? policyThreshold(base, inputThreshold) : inputThreshold;
    const custom = activeBiz ? { ...activeBiz, rule: base.files.find((f) => f.id === 'policy')?.body?.split('\n').filter(Boolean)[1] || activeBiz.rule } : null;
    const plan = bizStepsFor(base, threshold, custom);
    lastCheckpoint = current.state; lastCheckpointOs = current.os; updateUndo();
    const steps = dedupeTaskSteps(plan.steps, base);
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(current.os));
    os.stop?.(); os.load(base);
    await os.batch(steps);
    const finalState = os.snapshot();
    rememberLaunchRun({ start: base, steps, finalState, os: current.os, job: plan.job, label: 'Business Digital Twin run' });
    bizResult.textContent = custom
      ? `${custom.workflow.title}: £${plan.quote} with policy threshold £${threshold} → ${plan.outcome}. Policy text and workflow rule drove this run; judge edits preserved.`
      : `Quote £${plan.quote} with £${threshold} threshold → ${plan.status}. Used the current workspace; judge edits preserved. Undo run restores the snapshot.`;
  } catch (e) { bizResult.textContent = e.message; }
}
document.getElementById('biz-spoke').addEventListener('click', bizSpoke);
document.getElementById('biz-custom').addEventListener('click', () => { bizCustom.hidden = !bizCustom.hidden; });
document.getElementById('biz-run').addEventListener('click', () => bizRun());
document.getElementById('biz-record').addEventListener('click', () => { selectPanel('record'); setStatus('rec-result', 'Recording panel opened. Choose Try a recording or Record my steps.'); });

function bizPreviewHtml() {
  const name = document.getElementById('gen-name')?.value.trim() || generatedData?.company?.name || 'Company';
  const w = generatedWorkflow || generatedData?.workflows?.[0];
  const rule = document.getElementById('gen-rule')?.value.trim() || w?.rule || 'Quotes over £100 need review.';
  const job = activeBiz ? `R-07 · Jo · ${w?.title || 'Quote review'} · £${activeBiz.quote}` : `J-104 · Maya Chen · ${w?.title || 'Quote review'} · £145`;
  return `<b>Workspace preview</b><span>Apps: Mail, Jobs, Calendar, Settings</span><p>Company: ${escapeHtml(name)} · Policy: ${escapeHtml(rule)}</p><p>Sample record: ${escapeHtml(job)} · status New · collection 2026-12-18</p><p>Fields: company <em>From website / description</em>; services <em>Suggested</em>; records <em>Sample data</em>.</p>`;
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function updateBizPreview() {
  const p = document.getElementById('gen-preview');
  if (p) p.innerHTML = bizPreviewHtml();
}
function renderGenerated(data) {
  generatedData = data;
  bizGenerated.replaceChildren();
  const profile = document.createElement('div'); profile.className = 'found';
  const sourceLabel = data._url ? `From website · <a href="${escapeHtml(data._url)}" target="_blank" rel="noreferrer">${escapeHtml(data._url)}</a>` : 'From description';
  profile.innerHTML = `<b>What we found</b><span>${sourceLabel}</span>`;
  const fields = [
    ['Company name', 'gen-name', data.company.name, 'From website'],
    ['Services / summary', 'gen-services', data.company.summary || '', 'Suggested'],
    ['Supporting excerpt', 'gen-excerpt', (data.company.facts?.[0]?.claim || data.company.summary || '').slice(0, 240), 'From website / description'],
  ];
  for (const [label, id, value, tag] of fields) {
    const l = document.createElement('label');
    l.innerHTML = `<span>${label} <span class="small">${tag}</span></span>`;
    const input = document.createElement(id === 'gen-excerpt' ? 'textarea' : 'input');
    input.id = id; input.value = value || '';
    input.addEventListener('input', updateBizPreview);
    l.append(input); profile.append(l);
  }
  bizGenerated.append(profile);
  const wl = document.createElement('label');
  wl.innerHTML = '<span>Suggested work <span class="small">Suggested</span></span>';
  const sel = document.createElement('select'); sel.id = 'biz-workflow';
  data.workflows.forEach((w, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `${w.department} · ${w.title} (${w.frequency})`; sel.append(o); });
  sel.addEventListener('change', () => { generatedWorkflow = data.workflows[Number(sel.value)] || data.workflows[0]; const r = document.getElementById('gen-rule'); if (r) r.value = generatedWorkflow.rule; const info = document.getElementById('gen-workflow-info'); if (info) info.innerHTML = workflowInfoHtml(generatedWorkflow); updateBizPreview(); });
  wl.append(sel); bizGenerated.append(wl);
  generatedWorkflow = data.workflows[0];
  const info = document.createElement('div'); info.id = 'gen-workflow-info'; info.className = 'evidence'; info.innerHTML = workflowInfoHtml(generatedWorkflow); bizGenerated.append(info);
  const rl = document.createElement('label');
  rl.innerHTML = '<span>Assumed policy <span class="small">Editable</span></span>';
  const rule = document.createElement('textarea'); rule.id = 'gen-rule'; rule.value = generatedWorkflow.rule;
  rule.addEventListener('input', updateBizPreview); rl.append(rule); bizGenerated.append(rl);
  const prev = document.createElement('div'); prev.id = 'gen-preview'; prev.className = 'found'; bizGenerated.append(prev);
  const build = document.createElement('button'); build.id = 'gen-build'; build.type = 'button'; build.textContent = 'Build workspace';
  build.addEventListener('click', () => buildGeneratedWorkspace().catch((e) => setStatus('biz-result', e.message)));
  bizGenerated.append(build);
  updateBizPreview();
}
function workflowInfoHtml(w) {
  if (!w) return '';
  return `<b>Trigger</b> New request in ${escapeHtml(w.department)} · <b>Actions</b> open ${escapeHtml(w.title)}, apply rule, ${escapeHtml(w.edge?.outcome || 'route')} / ${escapeHtml(w.normal?.outcome || 'complete')} · <b>Outcome</b> ${escapeHtml(w.normal?.outcome || '')}`;
}
async function buildGeneratedWorkspace() {
  const name = document.getElementById('gen-name')?.value.trim() || generatedData?.company?.name || 'Company';
  const services = document.getElementById('gen-services')?.value.trim() || generatedData?.company?.summary || '';
  const rule = document.getElementById('gen-rule')?.value.trim() || generatedWorkflow?.rule || 'Quotes over £100 need review.';
  const excerpt = document.getElementById('gen-excerpt')?.value.trim() || '';
  const w = generatedWorkflow || generatedData?.workflows?.[0];
  const jobId = 'R-07', customer = 'Jo', email = 'jo@example.test', quote = 145;
  const state = spokeState({ quote, note: '' });
  state.user.company = name;
  state.user.role = (w?.department || 'Operations') + ' adviser';
  state.files[0].name = name + ' policy.md';
  state.files[0].body = `${name} policy\n\n${rule}\nQuotes over £100 need a second review before the customer receives them.\nAll emails stay as drafts until a person reviews them.`;
  state.files[1].body = `Job,Customer,Service,Quote,Status,Collection,Note\n${jobId},${customer},${w?.title || 'Quote review'},${quote},New,2026-12-16,\nJ-105,Sam Patel,Wheel repair,165,New,2026-12-19,`;
  state.mail = [
    { id: 'request', from: customer, to: 'service@spoke.test', subject: jobId + ' · ' + (w?.title || 'Quote review'), body: excerpt || w?.edge?.evidence || rule, time: '09:02', folder: 'Inbox' },
    ...state.mail.slice(1),
  ];
  state.contacts = [{ name: customer, role: 'Customer', email }, ...state.contacts.slice(1)];
  state.tasks[0] = { id: jobId, title: `${jobId} · ${customer} · ${w?.title || 'Quote review'} · £${quote}`, group: 'Jobs', due: '2026-12-16', file: 'jobs' };
  state.events = [{ id: 'collection-r07', title: `${jobId} · ${customer} collection`, date: '2026-12-16', time: '10:00', location: 'Workshop' }];
  activeBiz = { jobId, row: 2, customer, email, quote, workflow: w, rule, profile: { name, services } };
  await runState(state, 'win11', [{ type: 'open', app: 'tasks' }, { type: 'open', app: 'mail' }]);
  setBizFound(`<b>${escapeHtml(name)}</b><span>${escapeHtml(services)}</span><p>Generated in a new workspace from the edited profile. Workflow: ${escapeHtml(w?.title || '')}. Apps: Mail, Jobs, Calendar, Settings.</p>`);
  bizResult.textContent = `Built ${name} workspace with workflow “${w?.title || ''}” and sample record R-07. Edit the policy or threshold and choose Show me once.`;
}
async function post(path, body) {
  throw Error('Live research and estimate APIs are disabled in this public static demo. Use the local Studio app for custom website research.');
}
document.getElementById('biz-generate').addEventListener('click', async () => {
  const url = document.getElementById('biz-url').value.trim();
  const description = document.getElementById('biz-desc').value.trim();
  if (!url && !description) { bizResult.textContent = 'Enter a website or description.'; return; }
  bizResult.textContent = 'Researching public page…';
  bizGenerated.replaceChildren();
  try {
    let pages = [];
    if (url) pages = (await post('/api/research', { url })).pages;
    bizResult.textContent = 'Estimating workflows…';
    const data = await post('/api/estimate', { url, description, pages });
    data._url = url; data._excerpt = pages?.[0]?.text?.slice(0, 240) || '';
    renderGenerated(data);
    bizResult.textContent = 'Profile ready. Edit fields and choose Build workspace. Source: ' + (url ? 'website' : 'description') + ' · ' + (data.model || 'Fireworks');
  } catch (e) {
    bizResult.textContent = e.message + ' — your URL/description is preserved. Try Spoke or paste a description.';
  }
});

/* 02 · Record Once, Run Anywhere */
let preparedRecording = null;
let recOriginal = null;
let recordingLive = false;
let recordingOs = 'win11';
let recReplayContext = null;
let recLog = [];
const recSteps = document.getElementById('rec-steps');
function recJob() { return document.getElementById('rec-job')?.value || 'J-105'; }
function showSteps(steps, job = recJob()) {
  recSteps.replaceChildren();
  const label = document.getElementById('rec-preview-label');
  const visible = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.type !== 'system');
  if (label) label.textContent = visible.length ? `Mapped preview for ${job} (${visible.length} steps)` : '';
  mapRecordingSteps(steps, job).forEach((s, j) => {
    const li = document.createElement('li');
    const text = document.createElement('span'); text.textContent = describeStep(s);
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'step-remove'; remove.textContent = '×'; remove.title = 'Remove step';
    remove.addEventListener('click', () => { steps.splice(visible[j].i, 1); showSteps(steps); });
    li.append(text, remove); recSteps.append(li);
  });
}
function describeStep(s, details = {}) {
  if (s.type === 'open') {
    if (s.app === 'mail' && s.pane && !s.selected) return `Open mail · ${s.pane}`;
    const target = details.title && s.app === 'browser' ? `${details.title} (${s.pane})` : s.selected || s.pane;
    return `Open ${s.app || 'window'}${target ? ' · ' + target : ''}`;
  }
  if (s.type === 'cell') return `Set ${details.column ? `${details.row} · ${details.column} (${s.id}!${s.address})` : `${s.id}!${s.address}`} = ${s.value}`;
  if (s.type === 'task') return 'Create task · ' + s.task.title;
  if (s.type === 'draft') return `Create draft to ${s.values.to} · ${s.values.subject}${s.values.attachments?.length ? ' · attach ' + s.values.attachments.join(', ') : ' · no attachment'}`;
  if (s.type === 'append' || details.kind === 'append') return 'Append to ' + (details.title || s.id);
  if (s.type === 'write') return 'Write ' + s.id;
  if (s.type === 'clock') return 'Advance clock to ' + s.time;
  if (s.type === 'toggle') return 'Toggle task · ' + (details.title || s.id);
  if (s.type === 'event') return `Add calendar event · ${s.event.title} (${s.event.date} ${s.event.time})`;
  if (s.type === 'read') return `Mark ${s.read ? 'read' : 'unread'} · ${details.title || s.id}`;
  if (s.type === 'view') return 'Update view · ' + (s.id || 'window');
  if (s.type === 'send') return 'Send draft';
  if (s.type === 'receive') return 'Receive mail · ' + (s.mail?.subject || '');
  if (s.type === 'notify') return 'Show notification · ' + (s.notice?.title || '');
  return s.type || 'step';
}
async function recBase() {
  const current = await captureCurrentState();
  lastCheckpoint = current.state; lastCheckpointOs = current.os; updateUndo();
  return { base: hasSpoke(current.state) ? current.state : spokeState(), osName: current.os };
}
function setLastRunFromRecording(start, steps, osName, label) {
  try {
    const finalState = copyState(start, steps);
    const job = steps.some((s) => JSON.stringify(s).includes('J-105')) ? 'J-105' : 'J-104';
    rememberLaunchRun({ start: structuredClone(start), steps: structuredClone(steps), finalState, os: osName, job, label });
  } catch (e) { console.warn('Last run snapshot skipped:', e.message); }
}
async function recTry() {
  try {
    const current = await captureCurrentState();
    lastCheckpoint = current.state; lastCheckpointOs = current.os; updateUndo();
    const osName = current.os || currentOsName();
    const base = spokeState();
    recOriginal = structuredClone(base);
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(osName));
    os.stop?.(); os.load(structuredClone(base));
    const recorder = frame.contentWindow?.PseudoOS?.createOS?.(structuredClone(base));
    if (!recorder) throw Error('PseudoOS copy helper unavailable.');
    recorder.record({ timed: false });
    const steps = [
      { type: 'open', app: 'tasks' },
      { type: 'open', app: 'editor', selected: 'jobs' },
      { type: 'cell', id: 'jobs', address: 'G2', value: 'Collect Friday' },
      { type: 'cell', id: 'jobs', address: 'E2', value: 'In review' },
      { type: 'task', task: { id: 'review-J-104', title: 'Second review · J-104', group: 'Jobs', file: 'jobs' } },
      { type: 'open', app: 'mail' },
      { type: 'draft', values: { to: 'maya@example.test', subject: 'J-104 · quote update', body: 'Your repair quote needs a second review.', attachments: [] } },
    ];
    recorder.batch(dedupeTaskSteps(steps, base));
    preparedRecording = recorder.finish();
    preparedRecording.start = structuredClone(base);
    recLog = []; renderRecLog(); clearRecProof();
    showSteps(preparedRecording.steps);
    setLastRunFromRecording(preparedRecording.start, preparedRecording.steps, osName, 'Prepared recording');
    setStatus('rec-result', 'Prepared recording: ' + preparedRecording.steps.length + ' steps on J-104. Workspace stays pristine; mapped preview for ' + recJob() + '. Choose an OS and replay.');
  } catch (e) { setStatus('rec-result', e.message); }
}
async function recRecord() {
  const btn = document.getElementById('rec-record');
  try {
    if (!recordingLive) {
      const { base, osName } = await recBase();
      const os = frame.contentWindow?.pseudoOS;
      if (!os) throw Error('PseudoOS is not ready.');
      os.stop?.();
      if (!hasSpoke(liveState)) os.load({ ...structuredClone(base), os: osName, mobileHome: false });
      recOriginal = structuredClone(base);
      recLog = []; renderRecLog(); clearRecProof();
      os.record({ timed: false });
      recordingLive = true; recordingOs = osName; btn.textContent = 'Stop recording';
      document.getElementById('rec-indicator').hidden = false;
      setStatus('rec-result', 'Recording on ' + osName + '. Use the desktop, switch OS if needed, then click Stop recording.');
    } else {
      const os = frame.contentWindow?.pseudoOS;
      if (!os?.recording) throw Error('Recorder was lost; start a new recording.');
      preparedRecording = os.finish(); recordingLive = false; btn.textContent = 'Record my steps';
      document.getElementById('rec-indicator').hidden = true;
      preparedRecording.steps = preparedRecording.steps.filter((s) => s.type !== 'system');
      if (recOriginal) preparedRecording.start = structuredClone(recOriginal);
      else recOriginal = structuredClone(preparedRecording.start);
      showSteps(preparedRecording.steps);
      const finalOs = os.getState().os;
      setLastRunFromRecording(preparedRecording.start, preparedRecording.steps, finalOs, 'Recorded run');
      setStatus('rec-result', 'Recording stopped on ' + finalOs + ': ' + preparedRecording.steps.length + ' steps captured. Preview mapped for ' + recJob() + '; replay uses these steps.');
    }
  } catch (e) { recordingLive = false; btn.textContent = 'Record my steps'; document.getElementById('rec-indicator').hidden = true; setStatus('rec-result', e.message); }
}
function mapRecordingSteps(steps, job) {
  const row = job === 'J-105' ? 3 : 2;
  const email = job === 'J-105' ? 'sam@example.test' : 'maya@example.test';
  const pairs = job === 'J-105'
    ? [['J-104', 'J-105'], ['maya@example.test', 'sam@example.test'], ['Maya Chen', 'Sam Patel']]
    : [['J-105', 'J-104'], ['sam@example.test', 'maya@example.test'], ['Sam Patel', 'Maya Chen']];
  const [fromName, toName] = job === 'J-105' ? ['Maya', 'Sam'] : ['Sam', 'Maya'];
  const namePattern = new RegExp('\\b' + fromName + '\\b', 'g');
  const replace = (v) => {
    if (typeof v === 'string') return pairs.reduce((text, [from, to]) => text.split(from).join(to), v).replace(namePattern, toName);
    if (Array.isArray(v)) return v.map(replace);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, replace(val)]));
    return v;
  };
  return steps.filter((s) => s.type !== 'system').map((s) => {
    const mapped = replace(s);
    if (mapped.type === 'cell' && mapped.id === 'jobs') mapped.address = mapped.address.replace(/\d+$/, String(row));
    if (mapped.type === 'draft' && mapped.values) {
      if (job === 'J-105' && /maya/i.test(mapped.values.to || '')) mapped.values.to = email;
      if (job === 'J-104' && /sam/i.test(mapped.values.to || '')) mapped.values.to = email;
    }
    return mapped;
  });
}
function renderRecLog() {
  const el = document.getElementById('rec-log');
  if (!el) return;
  el.replaceChildren();
  recLog.forEach((entry) => {
    const li = document.createElement('li');
    const mark = entry.status === 'done' ? '✓' : entry.status === 'paused' ? '⏸' : entry.status === 'failed' ? '✗' : '…';
    li.textContent = `${mark} ${entry.i + 1}. ${entry.text}`;
    el.append(li);
  });
}
function logRec(i, step, status) {
  recLog = recLog.filter((e) => e.i !== i);
  recLog.push({ i, text: describeStep(step), status });
  recLog.sort((a, b) => a.i - b.i);
  renderRecLog();
}
function clearRecProof() {
  document.getElementById('rec-proof')?.replaceChildren();
  const actions = document.getElementById('rec-proof-actions');
  if (actions) actions.hidden = true;
}
function renderRecProof(rows) {
  const box = document.getElementById('rec-proof');
  if (!box) return;
  box.replaceChildren();
  rows.forEach(({ ok, label, detail }) => {
    const el = document.createElement('div');
    el.className = 'check-row ' + (ok ? 'ok' : 'bad');
    el.textContent = `${ok ? '✓' : '✗'} ${label} · ${detail}`;
    box.append(el);
  });
  const actions = document.getElementById('rec-proof-actions');
  if (actions) actions.hidden = !rows.length;
}
function replayProof(finalState, originalState, mapped, targetJob) {
  const row = targetJob === 'J-105' ? 3 : 2;
  const expectedCells = {};
  for (const s of mapped) if (s.type === 'cell' && s.id === 'jobs') {
    const m = String(s.address || '').match(/^([A-Z]+)(\d+)$/);
    if (m && Number(m[2]) === row) expectedCells[m[1]] = String(s.value ?? '');
  }
  const status = cellOf(finalState, targetJob, 4) || '(missing)';
  const note = cellOf(finalState, targetJob, 6) || '';
  const origStatus = cellOf(originalState, targetJob, 4) || '(missing)';
  const origNote = cellOf(originalState, targetJob, 6) || '';
  const rows = [
    { ok: expectedCells.E != null ? status === expectedCells.E : status !== origStatus, label: `${targetJob} status`, detail: `${status} (was ${origStatus})` },
    { ok: expectedCells.G != null ? note === expectedCells.G : note !== origNote, label: `${targetJob} note`, detail: `"${note || '(empty)'}" (was "${origNote || '(empty)'}")` },
  ];
  const expectedTask = mapped.find((s) => s.type === 'task');
  if (expectedTask) {
    const taskId = expectedTask.task?.id;
    const found = (finalState.tasks || []).find((t) => t.id === taskId);
    rows.push({ ok: !!found, label: 'Review task', detail: found ? `${found.id} · ${found.title}` : `${taskId || '(missing)'} not found` });
  }
  const expectedDraft = mapped.find((s) => s.type === 'draft');
  if (expectedDraft) {
    rows.push({ ok: (finalState.draft?.to || '') === (expectedDraft.values?.to || ''), label: 'Draft recipient', detail: finalState.draft?.to || '(empty)' });
    rows.push({ ok: (finalState.draft?.subject || '') === (expectedDraft.values?.subject || ''), label: 'Draft subject', detail: finalState.draft?.subject || '(empty)' });
  }
  const controlJob = targetJob === 'J-104' ? 'J-105' : 'J-104';
  const originalRow = rowOf(originalState, controlJob);
  const finalRow = rowOf(finalState, controlJob);
  const jobTasks = (state) => (state.tasks || []).filter((t) => JSON.stringify(t).includes(controlJob)).map((t) => t.id).sort().join(',');
  const tasksMatch = jobTasks(originalState) === jobTasks(finalState);
  const unchanged = originalRow === finalRow && tasksMatch;
  rows.push({
    ok: unchanged,
    label: `${controlJob} unchanged vs pre-recording snapshot`,
    detail: unchanged ? `${finalRow || '(missing)'} · tasks match` : `${finalRow || '(missing)'} · original ${originalRow || '(missing)'}${tasksMatch ? '' : ' · tasks changed'}`,
  });
  return rows;
}
function replayButtons(showContinue, showTake) {
  document.getElementById('rec-continue').hidden = !showContinue;
  document.getElementById('rec-take').hidden = !showTake;
}
async function revealReplayTargets(os, mapped) {
  try {
    const steps = [];
    if (mapped.some((s) => (s.type === 'cell' || s.type === 'write') && s.id === 'jobs')) steps.push({ type: 'open', app: 'editor', selected: 'jobs' });
    if (mapped.some((s) => s.type === 'draft')) steps.push({ type: 'open', app: 'mail' });
    if (!steps.length) return;
    await os.batch(steps);
    if (mapped.some((s) => s.type === 'draft')) {
      const mail = os.snapshot().windows.find((w) => w.app === 'mail');
      if (mail) await os.batch([{ type: 'view', id: mail.id, pane: 'Compose' }]);
    }
  } catch (e) { console.warn('Replay reveal skipped:', e.message); }
}
async function runReplayLoop(os, mapped, startIndex, targetJob, startState, pauseBeforeFinal) {
  for (let i = startIndex; i < mapped.length; i++) {
    const step = mapped[i];
    if (pauseBeforeFinal && i === mapped.length - 1) {
      recReplayContext = { start: structuredClone(startState), mapped, osName: os.getState().os, index: i, targetJob, resumed: false };
      replayButtons(true, true);
      logRec(i, step, 'paused');
      setStatus('rec-result', `Paused before final step: ${describeStep(step)}. Click Continue replay or Take over.`);
      return;
    }
    const resolved = await highlightStep(step);
    if (!resolved) {
      recReplayContext = { start: structuredClone(startState), mapped, osName: os.getState().os, index: i, targetJob, resumed: true };
      replayButtons(true, true);
      logRec(i, step, 'failed');
      setStatus('rec-result', `Step ${i + 1} (${describeStep(step)}) has no visible control on ${os.getState().os}. Paused with Take over.`);
      return;
    }
    logRec(i, step, 'running');
    await sleep(140);
    await os.batch([step]);
    logRec(i, step, 'done');
  }
  await revealReplayTargets(os, mapped);
  const finalState = os.snapshot();
  const originalState = recOriginal || startState;
  const proof = replayProof(finalState, originalState, mapped, targetJob);
  renderRecProof(proof);
  const status = cellOf(finalState, targetJob, 4) || 'unknown';
  const controlJob = targetJob === 'J-104' ? 'J-105' : 'J-104';
  const controlRow = proof.find((r) => r.label.startsWith(controlJob + ' unchanged'));
  const untouched = controlRow ? controlRow.ok : true;
  rememberLaunchRun({ start: structuredClone(startState), steps: structuredClone(mapped), finalState, os: finalState.os, job: targetJob, label: 'Record replay' });
  recReplayContext = null;
  replayButtons(false, false);
  setStatus('rec-result', `Replayed ${mapped.length} steps on ${finalState.os} for ${targetJob}. ${targetJob} status: ${status}. ${controlJob} unchanged: ${untouched ? 'yes' : 'no'}. Proof and run log below.`);
}
async function recReplay() {
  const osName = document.getElementById('rec-os').value;
  const targetJob = recJob();
  if (!preparedRecording) { setStatus('rec-result', 'Choose Try a recording or Record my steps first.'); return; }
  try {
    const current = await captureCurrentState();
    const start = structuredClone(preparedRecording.start || (hasSpoke(current.state) ? current.state : spokeState()));
    const mapped = mapRecordingSteps(preparedRecording.steps, targetJob);
    lastCheckpoint = current.state; lastCheckpointOs = current.os; updateUndo();
    recLog = []; renderRecLog(); clearRecProof();
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(osName));
    os.stop?.(); os.load({ ...start, os: osName, mobileHome: false });
    recReplayContext = null; replayButtons(false, false);
    await runReplayLoop(os, mapped, 0, targetJob, start, document.getElementById('rec-pause-final').checked);
  } catch (e) { setStatus('rec-result', e.message); }
}
document.getElementById('rec-try').addEventListener('click', recTry);
document.getElementById('rec-record').addEventListener('click', recRecord);
document.getElementById('rec-replay').addEventListener('click', recReplay);
document.getElementById('rec-job').addEventListener('change', () => { if (preparedRecording) showSteps(preparedRecording.steps); });
document.getElementById('rec-open-jobs').addEventListener('click', async () => {
  try {
    const os = frame.contentWindow?.pseudoOS;
    if (!os) return;
    await os.batch([{ type: 'open', app: 'editor', selected: 'jobs' }]);
    const cells = frame.contentDocument?.querySelector('.cells');
    if (cells) cells.scrollLeft = cells.scrollWidth;
  } catch (e) { setStatus('rec-result', e.message); }
});
document.getElementById('rec-open-draft').addEventListener('click', async () => {
  try {
    const os = frame.contentWindow?.pseudoOS;
    if (!os) return;
    await os.batch([{ type: 'open', app: 'mail' }]);
    const mail = os.snapshot().windows.find((w) => w.app === 'mail');
    if (mail) await os.batch([{ type: 'view', id: mail.id, pane: 'Compose' }]);
  } catch (e) { setStatus('rec-result', e.message); }
});
document.getElementById('rec-continue').addEventListener('click', async () => {
  if (!recReplayContext) return;
  const ctx = recReplayContext;
  try {
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(ctx.osName));
    ctx.resumed = true;
    replayButtons(false, false);
    await runReplayLoop(os, ctx.mapped, ctx.index, ctx.targetJob, ctx.start, false);
  } catch (e) { setStatus('rec-result', e.message); }
});
document.getElementById('rec-take').addEventListener('click', () => {
  replayButtons(false, false);
  setStatus('rec-result', recReplayContext ? `Take over: step ${recReplayContext.index + 1} left for you on ${recReplayContext.osName}.` : 'Take over: state paused.');
  recReplayContext = null;
});
document.getElementById('rec-make-clip').addEventListener('click', async () => {
  selectPanel('launch');
  await launchPreview('live');
});

/* 03 · App Prototyping */
const APP_STORE_KEY = 'pseudoos-studio.app.v1';
let appState = null;
let appValidated = false;
let appError = null;
let appShots = [];
let appShotIndex = 0;
let appResetArmed = false;
let appReplayArmed = false;
const appLaunchEl = document.getElementById('app-launch');
const appPreviewBox = document.getElementById('app-preview-box');
const appAdd = document.getElementById('app-add');
function setAppValidated(ok) { appValidated = ok; appAdd.disabled = !ok; }
function appMode() { return document.getElementById('app-mode').value; }
function appPkg() { return appState?.pkg || null; }
function appFieldLabels() {
  const l = appPkg()?.app?.labels || {};
  return { records: l.records || 'Records', status: l.status || 'Status', note: l.note || 'Note' };
}
function appNow() { return new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
function appCsv() {
  return ['ID,Title,Note,Status', ...appState.records.map((r) => [r.id, r.title, r.note, r.status].map((v) => `"${String(v).replaceAll('"', '""')}"`).join(','))].join('\n');
}
function appScreen() {
  const pkg = appPkg();
  if (!pkg) return null;
  const screen = pkg.screens.find((s) => s.id === appState.screenId) || pkg.screens.find((s) => s.id === pkg.start) || pkg.screens[0];
  appState.screenId = screen.id;
  return screen;
}
function appHasEdits() { return !!appState && (JSON.stringify(appState.records) !== JSON.stringify(appState.baseline) || appState.log.length > 0); }
function saveAppState() { if (!appState) return; try { localStorage.setItem(APP_STORE_KEY, JSON.stringify(appState)); } catch (err) { console.warn('App state save skipped:', err.message); } }
function loadAppState() {
  try {
    const raw = localStorage.getItem(APP_STORE_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    if (!stored?.pkg || !validateDemoPackage(stored.pkg).ok) return null;
    return stored;
  } catch { return null; }
}
function appReviewTask(rec) { return { id: 'review-' + rec.id, title: 'Second review · ' + rec.id, group: 'Jobs', file: 'demoapp' }; }
function appRecordReviews(rec) { return appState.log.some((l) => l.kind === 'action' && l.record === rec.id && /review/i.test(l.label || '')); }
function ensureReviewTask(rec) {
  try {
    const os = frame.contentWindow?.pseudoOS;
    const state = os?.getState?.();
    if (!state?.files?.some((f) => f.id === 'demoapp')) return;
    if (state.tasks.some((t) => t.id === 'review-' + rec.id)) return;
    os.dispatch({ type: 'task', task: appReviewTask(rec) });
  } catch (err) { console.warn('Review task sync skipped:', err.message); }
}
// shortcut: workspace sync is Studio -> PseudoOS only; merge PseudoOS board edits back when the OS exposes app records.
function syncLaunchAppToWorkspace() {
  try {
    const os = frame.contentWindow?.pseudoOS;
    if (!os || !appState?.installed) return;
    if (!os.getState().files.some((f) => f.id === 'demoapp')) return;
    os.dispatch({ type: 'write', id: 'demoapp', body: appCsv() });
    for (const rec of appState.records) if (appRecordReviews(rec)) ensureReviewTask(rec);
  } catch (err) { console.warn('App workspace sync skipped:', err.message); }
}
function recordAppLog(entry) {
  appState.log.unshift({ seq: ++appState.seq, at: appNow(), ...entry });
  if (appState.log.length > 60) appState.log.length = 60;
}
function runAppAction(action, rec, noteValue) {
  const from = rec.status;
  if (action.type === 'setStatus') rec.status = action.value;
  if (action.type === 'setNote') rec.note = noteValue;
  const review = action.type === 'setStatus' && /review/i.test(action.value || '');
  const owner = review ? 'Spoke manager' : 'Alex Morgan';
  recordAppLog({
    kind: 'action', action: action.id, label: action.label, record: rec.id,
    from: action.type === 'setStatus' ? from : undefined,
    to: action.type === 'setStatus' ? rec.status : undefined,
    owner,
    consequence: review ? `Review requested · ${from} → ${rec.status} · owner ${owner}` : action.type === 'setStatus' ? `Status ${from} → ${rec.status} · owner ${owner}` : `Note updated · owner ${owner}`,
  });
  if (review) ensureReviewTask(rec);
  syncLaunchAppToWorkspace();
  saveAppState();
  renderApp();
}
function setAppRecordStatus(rec, value, label) {
  const from = rec.status;
  rec.status = value;
  const review = /review/i.test(value || '');
  const owner = review ? 'Spoke manager' : 'Alex Morgan';
  recordAppLog({ kind: 'action', action: 'status', label: label || 'Status changed', record: rec.id, from, to: value, owner, consequence: review ? `Review requested · ${from} → ${value} · owner ${owner}` : `Status ${from} → ${value} · owner ${owner}` });
  if (review) ensureReviewTask(rec);
  syncLaunchAppToWorkspace();
  saveAppState();
  renderApp();
}
function mountAppOverlay(opts) {
  appLaunchEl.hidden = false;
  appLaunchEl.replaceChildren();
  const desk = document.createElement('div'); desk.className = 'os-area';
  const win = document.createElement('div'); win.className = 'os-window' + (opts.mobile ? ' mobile' : '');
  const bar = document.createElement('div'); bar.className = 'os-titlebar';
  const icon = document.createElement('span'); icon.className = 'os-icon'; icon.textContent = '▤';
  const name = document.createElement('b'); name.textContent = opts.title;
  const sim = document.createElement('span'); sim.className = 'os-sim'; sim.textContent = 'simulated';
  bar.append(icon, name, sim);
  if (opts.controls) bar.append(...opts.controls);
  win.append(bar);
  const body = document.createElement('div'); body.className = 'os-body' + (opts.mobile ? ' mobile' : '');
  body.append(...opts.body);
  win.append(body);
  if (opts.status) { const status = document.createElement('div'); status.className = 'os-statusbar'; status.append(...opts.status); win.append(status); }
  desk.append(win);
  const task = document.createElement('div'); task.className = 'os-taskbar';
  const brand = document.createElement('span'); brand.className = 'os-brand'; brand.textContent = '▣ PseudoOS · simulated desktop';
  task.append(brand);
  if (opts.taskButton) task.append(opts.taskButton);
  const clock = document.createElement('span'); clock.className = 'os-clock'; clock.textContent = appNow();
  task.append(clock);
  appLaunchEl.append(desk, task);
}
function appResetButton() {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'os-btn secondary';
  b.textContent = appResetArmed ? 'Confirm reset (discard edits)' : 'Reset to baseline';
  b.addEventListener('click', () => {
    if (appHasEdits() && !appResetArmed) {
      appResetArmed = true; appReplayArmed = false;
      setStatus('app-result', 'Reset will replace your edits with the import baseline. Click Confirm reset (discard edits) to confirm.');
      renderApp();
      return;
    }
    appResetArmed = false; appReplayArmed = false;
    appState.records = structuredClone(appState.baseline);
    appState.selected = appState.baseline[0]?.id || null;
    appState.screenId = appState.pkg.start;
    appState.log = []; appState.seq = 0;
    syncLaunchAppToWorkspace(); saveAppState(); renderApp();
    setStatus('app-result', `Reset to import baseline: ${appState.records.length} records · start screen "${appState.screenId}". Edits discarded.`);
  });
  return b;
}
function appReplayButton() {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'os-btn';
  b.textContent = appReplayArmed ? 'Confirm replay (discard edits)' : 'Replay package';
  b.addEventListener('click', () => {
    if (appHasEdits() && !appReplayArmed) {
      appReplayArmed = true; appResetArmed = false;
      setStatus('app-result', 'Replay restores the import baseline before replaying. Click Confirm replay (discard edits) to replace your edits.');
      renderApp();
      return;
    }
    appReplayArmed = false; appResetArmed = false;
    const pkg = appPkg();
    const result = validateDemoPackage({ ...pkg, records: appState.baseline, expect: pkg.expect });
    if (!result.ok) { setStatus('app-result', 'Replay failed: ' + result.errors.join(' ')); return; }
    const from = appState.baseline.find((r) => r.id === pkg.expect.id)?.status;
    appState.records = structuredClone(result.finalRecords);
    appState.selected = pkg.expect.id;
    appState.screenId = pkg.start;
    appState.log = []; appState.seq = 0;
    const rec = appState.records.find((r) => r.id === pkg.expect.id);
    recordAppLog({ kind: 'replay', action: 'replay', label: 'Replay package', record: pkg.expect.id, from, to: rec?.status, owner: 'simulated', consequence: `Replayed ${pkg.replay.length} steps from import baseline · ${pkg.expect.id} → ${rec?.status}` });
    syncLaunchAppToWorkspace(); saveAppState(); renderApp();
    setStatus('app-result', `Replay passed from import baseline: ${pkg.replay.length} steps · ${pkg.expect.id} → ${rec?.status}${rec?.note ? ' · note "' + rec.note + '"' : ''}. Earlier edits replaced.`);
  });
  return b;
}
function renderApp() {
  if (!appState || !appPkg() || appError) return;
  const pkg = appPkg();
  const L = appFieldLabels();
  const screen = appScreen();
  if (!appState.records.some((r) => r.id === appState.selected)) appState.selected = appState.records[0]?.id || null;
  const controls = [];
  const osSel = document.createElement('select'); osSel.setAttribute('aria-label', 'App layout');
  ['desktop', 'mobile'].forEach((v) => { const o = document.createElement('option'); o.value = v; o.textContent = v === 'mobile' ? 'Mobile layout' : 'Desktop layout'; osSel.append(o); });
  osSel.value = appState.os || 'desktop';
  osSel.addEventListener('change', () => { appState.os = osSel.value; saveAppState(); renderApp(); });
  const close = document.createElement('button'); close.type = 'button'; close.className = 'os-btn secondary'; close.textContent = 'Close app'; close.setAttribute('aria-label', 'Close app');
  close.addEventListener('click', () => {
    appState.open = false; saveAppState(); appLaunchEl.hidden = true;
    setStatus('app-result', `${pkg.app.name} closed. Edits are saved in local storage; Launch app reopens them.`);
  });
  controls.push(osSel, close);

  const body = [];
  if (screen.type === 'list') {
    const head = document.createElement('h3'); head.textContent = screen.title || L.records;
    const hint = document.createElement('p'); hint.className = 'os-hint';
    hint.textContent = `List screen "${screen.id}"${screen.open ? ' · opens screen "' + screen.open + '"' : ''} · ${appState.records.length} records · ${pkg.actions.length} actions declared`;
    const list = document.createElement('div'); list.className = 'os-list';
    for (const r of appState.records) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'os-row' + (r.id === appState.selected ? ' on' : '');
      const idEl = document.createElement('span'); idEl.className = 'os-row-id'; idEl.textContent = r.id;
      const titleEl = document.createElement('span'); titleEl.className = 'os-row-title'; titleEl.textContent = r.title;
      const latest = appState.log.find((l) => l.record === r.id);
      const statusEl = document.createElement('span'); statusEl.className = 'os-row-status'; statusEl.textContent = r.status + (latest?.owner ? ` · ${latest.owner} · ${latest.at}` : '');
      b.append(idEl, titleEl, statusEl);
      b.addEventListener('click', () => {
        appState.selected = r.id;
        if (screen.open) appState.screenId = screen.open;
        appResetArmed = false; appReplayArmed = false;
        saveAppState(); renderApp();
      });
      list.append(b);
    }
    body.push(head, hint, list);
  } else {
    const rec = appState.records.find((r) => r.id === appState.selected) || appState.records[0];
    const listScreen = pkg.screens.find((s) => s.type === 'list');
    const top = document.createElement('div'); top.className = 'os-detail-top';
    if (listScreen) {
      const back = document.createElement('button'); back.type = 'button'; back.className = 'os-btn secondary';
      back.textContent = '← ' + (listScreen.title || L.records);
      back.addEventListener('click', () => { appState.screenId = listScreen.id; saveAppState(); renderApp(); });
      top.append(back);
    }
    const head = document.createElement('h3'); head.textContent = rec.id + ' · ' + rec.title;
    top.append(head);
    const screenActions = Array.isArray(screen.actions) ? screen.actions.map((id) => pkg.actions.find((a) => a.id === id)).filter(Boolean) : pkg.actions;
    const hint = document.createElement('p'); hint.className = 'os-hint';
    hint.textContent = `Detail screen "${screen.id}" · declared actions here: ${screenActions.map((a) => a.label).join(', ') || 'none'}`;
    const statusLabel = document.createElement('label'); statusLabel.textContent = L.status;
    const status = document.createElement('select');
    [...new Set([...pkg.records.map((r) => r.status), ...pkg.actions.filter((a) => a.type === 'setStatus').map((a) => a.value), rec.status])].forEach((v) => { const o = document.createElement('option'); o.value = v; o.textContent = v; status.append(o); });
    status.value = rec.status;
    status.addEventListener('change', () => setAppRecordStatus(rec, status.value, L.status + ' changed'));
    statusLabel.append(status);
    const noteLabel = document.createElement('label'); noteLabel.textContent = L.note;
    const note = document.createElement('textarea'); note.value = rec.note;
    note.addEventListener('input', () => { rec.note = note.value; syncLaunchAppToWorkspace(); saveAppState(); });
    noteLabel.append(note);
    const actions = document.createElement('div'); actions.className = 'os-actions';
    screenActions.forEach((a) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'os-btn'; b.textContent = a.label;
      b.addEventListener('click', () => runAppAction(a, rec, note.value));
      actions.append(b);
    });
    body.push(top, hint, statusLabel, noteLabel, actions);
    const logs = appState.log.filter((l) => l.record === rec.id).slice(0, 5);
    if (logs.length) {
      const activity = document.createElement('div'); activity.className = 'os-activity';
      const b = document.createElement('b'); b.textContent = 'Consequence log (simulated owner/timestamp)';
      const ul = document.createElement('ul');
      for (const l of logs) { const li = document.createElement('li'); li.textContent = `${l.at} · ${l.label} · ${l.consequence || ''}`; ul.append(li); }
      activity.append(b, ul); body.push(activity);
    }
  }

  const status = [];
  const report = document.createElement('span'); report.className = 'os-report';
  report.textContent = `Validation passed · replay ${pkg.replay.length} steps · ${pkg.expect.id} → ${pkg.expect.status}${pkg.expect.note !== undefined ? ' · note "' + pkg.expect.note + '"' : ''} · start "${pkg.start}" · ${appState.installed ? 'installed at spoke.local/app' : 'not installed'} · saved`;
  status.push(report);
  if (appResetArmed || appReplayArmed) {
    const warn = document.createElement('span'); warn.className = 'os-warn';
    warn.textContent = appResetArmed ? 'Warning: Reset discards edits — click Confirm reset.' : 'Warning: Replay discards edits — click Confirm replay.';
    status.push(warn);
  }
  const buttons = document.createElement('span'); buttons.className = 'os-status-actions';
  buttons.append(appResetButton(), appReplayButton());
  status.push(buttons);

  const taskButton = document.createElement('button'); taskButton.type = 'button'; taskButton.className = 'os-task-btn';
  taskButton.textContent = pkg.app.name;
  taskButton.addEventListener('click', () => renderApp());

  mountAppOverlay({ title: pkg.app.name, controls, body, status, taskButton, mobile: (appState.os || 'desktop') === 'mobile' });
}
function renderErrorOverlay(errors) {
  const head = document.createElement('h3'); head.textContent = 'Import failed — demo.json not applied';
  const list = document.createElement('ul'); list.className = 'os-errors';
  for (const e of errors) { const li = document.createElement('li'); li.textContent = e; list.append(li); }
  const note = document.createElement('p'); note.className = 'os-hint';
  note.textContent = 'Your demo.json text is kept in the sidebar textarea. Fix the error and click Validate & import demo.json. Nothing was installed or changed.';
  const s = document.createElement('span'); s.textContent = `${errors.length} validation error(s) · no changes applied`;
  mountAppOverlay({ title: 'Import error', body: [head, list, note], status: [s], taskButton: null });
}
function renderAppReport() {
  appPreviewBox.replaceChildren();
  if (appError) {
    const bad = document.createElement('div'); bad.className = 'app-card bad';
    const b = document.createElement('b'); b.textContent = 'Import failed';
    const ul = document.createElement('ul'); ul.className = 'app-errors';
    for (const e of appError) { const li = document.createElement('li'); li.textContent = e; ul.append(li); }
    const p = document.createElement('p'); p.className = 'small'; p.textContent = 'Your demo.json text was kept. Nothing was installed or changed.';
    bad.append(b, ul, p); appPreviewBox.append(bad);
  }
  if (!appState) return;
  const pkg = appPkg();
  const card = document.createElement('div'); card.className = 'app-card';
  const title = document.createElement('b'); title.textContent = pkg.app.name; title.style.color = pkg.app.accent || '#126357';
  const meta = document.createElement('p'); meta.className = 'small'; meta.textContent = `demo.json v${pkg.version} · app.id "${pkg.app.id}" · start screen "${pkg.start}"`;
  const accentLabel = document.createElement('label'); accentLabel.innerHTML = '<span>Accent colour <span class="small">editable</span></span>';
  const accent = document.createElement('input'); accent.type = 'color'; accent.value = pkg.app.accent || '#126357';
  accent.addEventListener('input', () => { pkg.app.accent = accent.value; title.style.color = accent.value; saveAppState(); if (!appError && appState.open) renderApp(); });
  accentLabel.append(accent);
  card.append(title, meta, accentLabel);
  const report = document.createElement('ul'); report.className = 'app-report';
  const add = (text) => { const li = document.createElement('li'); li.textContent = text; report.append(li); };
  add('Screens: ' + pkg.screens.map((s) => `${s.id} (${s.type}${s.open ? ' → ' + s.open : ''}${s.actions ? ' · actions: ' + s.actions.join(', ') : ' · all actions'})`).join(' · '));
  add('Actions: ' + pkg.actions.map((a) => `${a.label} [${a.type}${a.value ? ' → ' + a.value : ''}]`).join(' · '));
  add('Replay: ' + pkg.replay.map((s) => 'select' in s ? 'select ' + s.select : `action ${s.action}${'value' in s ? ' = ' + JSON.stringify(s.value) : ''}`).join(' → '));
  add('Expect: ' + pkg.expect.id + ' → ' + [pkg.expect.status !== undefined ? 'status "' + pkg.expect.status + '"' : '', pkg.expect.note !== undefined ? 'note "' + pkg.expect.note + '"' : ''].filter(Boolean).join(', '));
  if (pkg.app.labels) add('Declared labels: ' + Object.entries(pkg.app.labels).map(([k, v]) => `${k} "${v}"`).join(' · '));
  add(`Validation: passed · replay verified · ${appState.records.length} records · ${appState.log.length} change(s) · ${appState.installed ? 'installed at spoke.local/app' : 'not installed'} · saved in localStorage`);
  card.append(report);
  const hint = document.createElement('p'); hint.className = 'small'; hint.textContent = appState.open ? 'Editing happens in the app window on the right.' : 'App window closed. Click Launch app to reopen with your edits.';
  card.append(hint);
  appPreviewBox.append(card);
}
function renderAppAll() {
  renderAppReport();
  if (appError) renderErrorOverlay(appError);
  else if (appState?.open) renderApp();
  else appLaunchEl.hidden = true;
}
function renderShots() {
  const box = document.getElementById('app-shots-preview');
  box.replaceChildren();
  if (!appShots.length) { box.textContent = 'No screenshots selected.'; return; }
  const grid = document.createElement('div'); grid.className = 'shot-grid';
  appShots.forEach((shot, i) => {
    const fig = document.createElement('figure');
    const img = document.createElement('img'); img.src = shot.url; img.alt = shot.name;
    const cap = document.createElement('figcaption'); cap.textContent = (i + 1) + '. ' + shot.name;
    fig.append(img, cap); grid.append(fig);
  });
  box.append(grid);
}
function renderShotWalkthrough() {
  if (!appShots.length) return;
  appShotIndex = Math.max(0, Math.min(appShotIndex, appShots.length - 1));
  const box = document.createElement('div'); box.className = 'preview-frame';
  const head = document.createElement('b'); head.textContent = `Guided walkthrough · ${appShotIndex + 1}/${appShots.length}`;
  const p = document.createElement('p'); p.className = 'small'; p.textContent = 'Authored screenshot sequence · click the screen or Next to advance. No free-form business logic.';
  const img = document.createElement('img'); img.src = appShots[appShotIndex].url; img.alt = appShots[appShotIndex].name; img.style.cursor = 'pointer';
  img.addEventListener('click', () => { appShotIndex = (appShotIndex + 1) % appShots.length; renderShotWalkthrough(); });
  const cap = document.createElement('p'); cap.className = 'small'; cap.textContent = `${appShotIndex + 1}. ${appShots[appShotIndex].name}`;
  const row = document.createElement('div'); row.className = 'row';
  const prev = document.createElement('button'); prev.type = 'button'; prev.className = 'secondary'; prev.textContent = 'Previous'; prev.addEventListener('click', () => { appShotIndex = (appShotIndex - 1 + appShots.length) % appShots.length; renderShotWalkthrough(); });
  const next = document.createElement('button'); next.type = 'button'; next.textContent = 'Next screen'; next.addEventListener('click', () => { appShotIndex = (appShotIndex + 1) % appShots.length; renderShotWalkthrough(); });
  row.append(prev, next);
  box.append(head, p, img, cap, row);
  appPreviewBox.replaceChildren(box);
}
function installAppPackage(pkg, sourceLabel) {
  const result = validateDemoPackage(pkg);
  if (!result.ok) {
    appError = result.errors;
    appResetArmed = false; appReplayArmed = false;
    setAppValidated(false);
    renderAppAll();
    setStatus('app-result', `Invalid demo.json — ${result.errors.length} error(s): ${result.errors.join(' ')} Your text was kept; nothing installed.`);
    return false;
  }
  appError = null;
  const prior = appState;
  appState = {
    pkg: structuredClone(pkg),
    baseline: structuredClone(pkg.records),
    records: structuredClone(pkg.records),
    selected: pkg.records[0]?.id || null,
    screenId: pkg.start,
    log: [], seq: 0,
    installed: !!prior?.installed,
    os: prior?.os || 'desktop',
    open: true,
  };
  appResetArmed = false; appReplayArmed = false;
  setAppValidated(true);
  document.getElementById('app-launch-btn').hidden = false;
  saveAppState();
  syncLaunchAppToWorkspace();
  renderAppAll();
  setStatus('app-result', `Validated ${sourceLabel}: ${pkg.screens.length} screens · ${pkg.actions.length} actions · replay passed (${pkg.expect.id} → ${pkg.expect.status}). Preview shows start screen "${pkg.start}".`);
  return true;
}
function appImportFailure(errors, statusText) {
  appError = errors;
  appResetArmed = false; appReplayArmed = false;
  setAppValidated(false);
  renderAppAll();
  setStatus('app-result', statusText);
}
function appInstallIntoState(state) {
  state.files = state.files.filter((f) => f.id !== 'demoapp');
  state.files.push({ id: 'demoapp', name: 'demoapp.csv', body: appCsv(), folder: 'Documents' });
  state.pages = (state.pages || []).filter((p) => p.url !== 'spoke.local/app');
  state.pages.push({ url: 'spoke.local/app', title: appPkg().app.name, body: `Imported demo app · board synced from Studio app · ${appState.records.length} records`, file: 'demoapp', display: 'board' });
  state.tasks = (state.tasks || []).filter((t) => !String(t.id).startsWith('review-'));
  for (const rec of appState.records) if (appRecordReviews(rec)) state.tasks.push(appReviewTask(rec));
  return state;
}
document.getElementById('app-mode').addEventListener('change', () => {
  const mode = appMode();
  document.getElementById('app-describe-box').hidden = mode !== 'describe';
  document.getElementById('app-import-box').hidden = mode !== 'import';
  document.getElementById('app-shots-box').hidden = mode !== 'shots';
  appError = null;
  if (appState) setAppValidated(true);
  renderAppAll();
  setStatus('app-result', mode === 'import' ? 'Paste demo.json or choose a file, then validate.' : mode === 'shots' ? 'Choose screenshots to build a guided walkthrough.' : 'Describe is a template demo: only repair-queue style apps are wired. Use Import app / demo.json for a custom app.');
});
document.getElementById('app-desc').addEventListener('input', () => { setAppValidated(false); });
document.getElementById('app-json').addEventListener('input', () => { setAppValidated(false); });
document.getElementById('app-sample').addEventListener('click', () => {
  document.getElementById('app-json').value = JSON.stringify(SAMPLE_DEMO, null, 2);
  setStatus('app-result', 'Sample demo.json loaded. Validate & import it to run the dry-run replay.');
});
document.getElementById('app-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(CODING_INSTRUCTIONS); setStatus('app-result', 'Copied coding-agent instructions and reference demo.json.'); }
  catch { document.getElementById('app-json').value = CODING_INSTRUCTIONS; setStatus('app-result', 'Clipboard unavailable; instructions placed in the textarea.'); }
});
document.getElementById('app-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0]; if (!file) return;
  document.getElementById('app-json').value = await file.text();
  setStatus('app-result', `Loaded ${file.name}. Click Validate & import demo.json.`);
});
document.getElementById('app-import').addEventListener('click', () => {
  try {
    installAppPackage(JSON.parse(document.getElementById('app-json').value), 'imported demo.json');
  } catch (e) {
    appImportFailure(['Invalid JSON: ' + e.message], 'Invalid JSON: ' + e.message + '. Your text was preserved; nothing installed.');
  }
});
document.getElementById('app-preview').addEventListener('click', () => {
  if (appMode() === 'import') {
    try { installAppPackage(JSON.parse(document.getElementById('app-json').value), 'imported demo.json'); }
    catch (e) { appImportFailure(['Invalid JSON: ' + e.message], 'Invalid JSON: ' + e.message + '. Your text was preserved; nothing installed.'); }
    return;
  }
  if (appMode() === 'shots') {
    if (!appShots.length) { setStatus('app-result', 'Add at least one screenshot first.'); return; }
    appShotIndex = 0;
    renderShotWalkthrough();
    setStatus('app-result', `Guided walkthrough ready: ${appShots.length} screens. Click the screen or Next to advance; screenshot mode has no business logic.`);
    return;
  }
  const description = document.getElementById('app-desc').value.trim();
  if (!/(repair|queue|quote|collection|job)/i.test(description)) {
    setAppValidated(false);
    setStatus('app-result', 'Describe is a template demo: only repair-queue style apps are wired, so nothing was generated. Use Import app / demo.json for a custom app.');
    return;
  }
  const pkg = makeDescribedDemo(description);
  installAppPackage(pkg, 'built-in repair-queue template (description only picks the template name)');
});
document.getElementById('app-shots').addEventListener('change', (e) => {
  appShots = [...(e.target.files || [])].map((f) => ({ name: f.name, url: URL.createObjectURL(f) }));
  appShotIndex = 0;
  renderShots();
  setStatus('app-result', appShots.length ? `${appShots.length} screenshots selected in order. Preview guided walkthrough.` : 'No screenshots selected.');
});
document.getElementById('app-shots-preview-btn').addEventListener('click', () => document.getElementById('app-preview').click());
document.getElementById('app-launch-btn').addEventListener('click', () => {
  if (!appState) { setStatus('app-result', 'Validate an app package first.'); return; }
  if (appError) { renderAppAll(); return; }
  appState.open = true; saveAppState(); renderApp();
  setStatus('app-result', `Opened ${appPkg().app.name} with ${appState.records.length} records and ${appState.log.length} saved change(s).`);
});
appAdd.addEventListener('click', async () => {
  if (!appValidated || !appState) { setStatus('app-result', 'Validate an app package before adding it to the workspace.'); return; }
  try {
    const current = await captureCurrentState();
    const state = hasSpoke(current.state) ? structuredClone(current.state) : spokeState({ jobsPage: true });
    appInstallIntoState(state);
    const os = await runState(state, current.os, [{ type: 'open', app: 'browser', pane: 'spoke.local/app' }]);
    rememberLaunchRun({ start: current.state, steps: [{ type: 'open', app: 'browser', pane: 'spoke.local/app' }], finalState: os.snapshot(), os: current.os, job: 'J-104', label: 'Installed app' });
    appState.installed = true; appState.open = false; saveAppState();
    appLaunchEl.hidden = true;
    document.getElementById('app-launch-btn').hidden = false;
    renderAppReport();
    setStatus('app-result', `Added ${appPkg().app.name} to the PseudoOS workspace: file demoapp.csv and board page spoke.local/app are installed and the real PseudoOS browser now shows the board. Launch app reopens the editable Studio app window. Undo run restores the snapshot.`);
  } catch (e) { setStatus('app-result', e.message); }
});
async function restoreInstalledAppWorkspace() {
  if (!appState?.installed) return;
  try {
    for (let i = 0; i < 120 && !frame.contentWindow?.pseudoOS; i++) await sleep(100);
    await sleep(700);
    const current = await captureCurrentState();
    const state = hasSpoke(current.state) ? structuredClone(current.state) : spokeState({ jobsPage: true });
    appInstallIntoState(state);
    await runState(state, current.os, [{ type: 'open', app: 'browser', pane: 'spoke.local/app' }], false);
    setStatus('app-result', `Restored ${appPkg().app.name} from local storage and reinstalled at spoke.local/app (${appState.records.length} records · ${appState.log.length} change(s)).`);
  } catch (err) { console.warn('Installed app restore skipped:', err.message); }
}
(function initApp() {
  const stored = loadAppState();
  if (!stored) return;
  appState = stored;
  const modeSel = document.getElementById('app-mode');
  modeSel.value = 'import';
  modeSel.dispatchEvent(new Event('change'));
  setAppValidated(true);
  document.getElementById('app-launch-btn').hidden = false;
  renderAppAll();
  setStatus('app-result', `Restored ${appPkg().app.name} from local storage: ${appState.records.length} records · ${appState.log.length} change(s)${appState.installed ? ' · installed at spoke.local/app' : ''}.`);
  restoreInstalledAppWorkspace();
})();

/* 04 · Product Launch Studio */
const launchEl = (id) => document.getElementById('launch-' + id);
const launchFrame = launchEl('frame');
const launchPicture = launchEl('picture');
const launchSystems = ['win11', 'win10', 'win7', 'winxp', 'mac', 'android', 'ios'];
let launchDraftKey;
let launchBusy = false;
let launchPlaying = false;
let launchPaused = false;

for (let i = 0; i < 3; i++) {
  document.getElementById('scene-os-' + i).replaceChildren(...launchSystems.map((os) => new Option(osLabel(os), os)));
}
function closeLaunchFrame() {
  launchEl('stage').hidden = true;
  launchEl('close').hidden = true;
}
function launchControls() {
  for (const id of ['example', 'live', 'preview', 'source', 'format', 'close']) launchEl(id).disabled = launchBusy;
  for (const id of ['download', 'take', 'replay-scene']) launchEl(id).disabled = launchBusy || !lastPreview;
  launchEl('pause').disabled = !launchPlaying || launchPaused;
  launchEl('resume').disabled = !launchPlaying || !launchPaused;
  document.querySelector('[data-back]').disabled = launchBusy;
  document.getElementById('rail-toggle').disabled = launchBusy;
  document.getElementById('os-switch').disabled = launchBusy;
  document.getElementById('demo-90').disabled = launchBusy;
  updateUndo();
}
function launchSourceRun(source, current) {
  if (source === 'prepared') {
    const start = spokeState();
    return { id: 'spoke-example', label: 'Finished sample · Prepared Spoke example', start, steps: reviewSteps(), os: 'win11', job: 'J-104' };
  }
  if (source === 'lastRun' || source === 'app') {
    if (!lastRun || (source === 'app' && lastRun.label !== 'Installed app')) {
      throw Error(source === 'app' ? 'Install an app before previewing this source.' : 'No saved run yet. Try it live to preview a workspace copy.');
    }
    return { ...lastRun, label: source === 'lastRun' ? 'Last successful run · ' + lastRun.label : lastRun.label };
  }
  const job = rowOf(current.state, 'J-104') ? 'J-104' : null;
  return { id: 'workspace-copy', label: 'Current workspace copy · no saved run', start: current.state, steps: [], os: current.os, job };
}
function launchFocus(state, job) {
  const quote = cellOf(state, job, 3);
  const status = cellOf(state, job, 4);
  return quote && status ? `${job} · £${quote} · ${status}` : '';
}
function launchTimeline(run, source, reset) {
  const steps = run.steps;
  const final = run.finalState || copyState(run.start, steps);
  const statusCell = steps.findIndex((step) => step.type === 'cell' && step.id === 'jobs' && /^E\d+$/.test(step.address));
  const halfway = Math.max(Math.ceil(steps.length / 2), statusCell + 1);
  const mid = copyState(run.start, steps.slice(0, halfway));
  const states = [run.start, mid, final];
  const mail = (run.start.mail || []).find((m) => run.job && m.subject?.includes(run.job));
  const sample = source === 'prepared';
  const osDefaults = sample ? ['android', 'win11', 'mac'] : [run.start.os || run.os, run.os, final.os || run.os];
  const defaults = sample ? ['A new repair comes in', 'Flag quotes over £100', 'The team sees it instantly'] : [
    mail?.subject || `${run.label} · Opening workspace`,
    launchFocus(mid, run.job) || (halfway ? describeStep(steps[halfway - 1]) : 'Inspect the current workspace'),
    launchFocus(final, run.job) ? [launchFocus(final, run.job), cellOf(final, run.job, 6), steps.some((s) => s.type === 'draft') && 'Reply drafted'].filter(Boolean).join(' · ') : (steps.length ? describeStep(steps.at(-1)) : 'Workspace ready to explore'),
  ];
  const key = `${source}:${run.id}`;
  const populate = reset || launchDraftKey !== key;
  launchDraftKey = key;
  setStatus('launch-story', `${run.label}${run.completedAt ? ' · ' + run.id : ''} · ${steps.length} source events. ${sample ? 'Authored' : 'Generated'} scenes; edit captions and OS, then preview again.`);
  return states.map((state, i) => {
    const cap = document.getElementById('scene-cap-' + i);
    const system = document.getElementById('scene-os-' + i);
    if (populate) { cap.value = defaults[i].slice(0, 120); system.value = osDefaults[i] || run.os; }
    const os = system.value || run.os;
    const mobile = os === 'android' || os === 'ios';
    const focus = launchFocus(state, run.job);
    const next = { ...state, os, panel: '', mobileHome: false };
    const setup = [];
    if (focus) {
      const open = (app, placement, props = {}) => ({ type: 'open', app, ...placement, ...props });
      const full = { mode: 'max' };
      const draft = i === 2 && state.draft?.subject && state.draft.subject.includes(run.job);
      const left = { mode: 'normal', x: 0, y: 2, w: 320, h: 482 };
      const right = { mode: 'normal', x: 100, y: 2, w: 1030, h: 482 };
      if (i === 0 && mail) {
        setup.push(open('mail', full, { selected: mail.id }));
        if (sample) setup.push({ type: 'notify', notice: { app: 'mail', title: mail.from, body: mail.subject, selected: mail.id } });
      } else {
        setup.push(open('tasks', mobile ? full : left));
        if (!mobile || i !== 2) setup.push(open(i === 2 && mail ? 'mail' : 'editor', mobile ? full : right,
          i === 2 && mail ? (draft ? { pane: 'Compose', selected: '' } : { pane: 'Inbox', selected: mail.id }) : { selected: 'jobs' }));
      }
    } else if (!state.windows?.some((w) => !w.minimized)) {
      const first = steps.find((step) => step.type === 'open');
      setup.push(first || { type: 'open', app: 'files' });
    }
    return {
      id: i + 1, os, caption: cap.value.trim() || defaults[i].slice(0, 120), duration: [2600, 3400, 2600][i],
      eventRange: [[0, 0], [0, halfway], [halfway, steps.length]][i],
      camera: { target: focus || (i === 0 ? 'Opening workspace' : 'Workspace'), width: mobile ? 400 : 1360, height: mobile ? 590 : 540 },
      state: copyState(next, setup),
    };
  });
}
function fitLaunchPicture() {
  const scale = Math.min(launchPicture.clientWidth / (parseInt(launchFrame.style.width, 10) || 1),
    launchPicture.clientHeight / (parseInt(launchFrame.style.height, 10) || 1));
  launchFrame.style.setProperty('--launch-scale', scale);
}
new ResizeObserver(fitLaunchPicture).observe(launchPicture);
async function showLaunchScene(session, scene) {
  if (!launchFrame.getAttribute('src')) {
    await new Promise((resolve) => {
      launchFrame.addEventListener('load', resolve, { once: true });
      launchFrame.src = './os/?desktop&clean&os=win11';
    });
  }
  const os = launchFrame.contentWindow?.pseudoOS;
  if (!os) throw Error('Launch scene workspace did not load.');
  launchFrame.style.width = `${scene.camera.width}px`;
  launchFrame.style.height = `${scene.camera.height}px`;
  os.stop?.(); os.load(scene.state);
  launchEl('cut').dataset.format = session.format;
  launchEl('cut').dataset.scene = scene.id;
  launchEl('cut').dataset.camera = scene.camera.width > scene.camera.height ? 'desktop' : 'mobile';
  setStatus('launch-shot', `Scene ${scene.id}/${session.timeline.length} · ${osLabel(scene.os)}`);
  setStatus('launch-bounds', `${session.format === 'portrait' ? '9:16' : '16:9'} · 5% safe area`);
  setStatus('launch-focus', scene.camera.target);
  setStatus('launch-on-frame', scene.caption);
  launchEl('stage').hidden = false;
  launchEl('close').hidden = false;
  fitLaunchPicture();
  await new Promise(requestAnimationFrame);
}
async function launchWait(ms) {
  let remaining = ms;
  let last = performance.now();
  while (remaining > 0) {
    await sleep(Math.min(remaining, 50));
    const now = performance.now();
    if (!launchPaused) remaining -= now - last;
    last = now;
  }
}
async function launchPreview(choice) {
  if (launchBusy) return;
  launchBusy = true;
  launchControls();
  try {
    const current = await captureCurrentState();
    if (choice === 'example') launchEl('source').value = 'prepared';
    if (choice === 'live') launchEl('source').value = lastRun ? 'lastRun' : 'current';
    const source = launchEl('source').value;
    const run = launchSourceRun(source, current);
    const timeline = launchTimeline(run, source, !!choice);
    const session = {
      version: 1, source: run.label, sourceKind: source, runId: run.id,
      completedAt: run.completedAt || null, format: launchEl('format').value,
      app: source === 'app' ? appPackage?.app : { id: hasSpoke(run.start) ? 'spoke' : 'workspace', name: run.start.user?.company || 'Workspace' },
      start: run.start, events: run.steps, timeline, scenes: timeline, workspace: timeline.at(-1).state,
      duration: timeline.reduce((total, scene) => total + scene.duration, 0),
    };
    launchPlaying = true; launchPaused = false;
    launchControls();
    for (const scene of timeline) {
      await showLaunchScene(session, scene);
      setStatus('launch-caption', `${session.source} · Scene ${scene.id}/${timeline.length}`);
      await launchWait(scene.duration);
    }
    lastPreview = { session, original: current };
    setStatus('launch-caption', `${session.source} · Preview complete. Close preview to return to the unchanged workspace, or Take control. Download session data saves this preview.`);
  } catch (e) { closeLaunchFrame(); setStatus('launch-caption', e.message); }
  finally { launchBusy = launchPlaying = launchPaused = false; launchControls(); }
}
function launchDownload() {
  if (launchBusy || !lastPreview) return;
  const { session } = lastPreview;
  const filename = `launch-${session.runId}-${session.format}.json`;
  const url = URL.createObjectURL(new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus('launch-caption', `Downloaded ${filename} from the last completed preview.`);
}
launchEl('preview').addEventListener('click', () => launchPreview());
launchEl('example').addEventListener('click', () => launchPreview('example'));
launchEl('live').addEventListener('click', () => launchPreview('live'));
launchEl('source').addEventListener('change', () => {
  closeLaunchFrame();
  setStatus('launch-caption', 'Click Preview launch to generate scenes for this source. Download still uses the last completed preview.');
});
launchEl('format').addEventListener('change', () => {
  closeLaunchFrame();
  setStatus('launch-caption', 'Click Preview launch to apply the selected format. Download still uses the last completed preview.');
});
launchEl('pause').addEventListener('click', () => { launchPaused = true; launchControls(); });
launchEl('resume').addEventListener('click', () => { launchPaused = false; launchControls(); });
launchEl('close').addEventListener('click', closeLaunchFrame);
launchEl('replay-scene').addEventListener('click', async () => {
  if (launchBusy || !lastPreview) return;
  launchBusy = true; launchControls();
  try {
    const { session } = lastPreview;
    const scene = session.timeline[Number(launchEl('replay-select').value)];
    await showLaunchScene(session, scene);
    setStatus('launch-caption', `${session.source} · Replaying scene ${scene.id}/${session.timeline.length} on a copy.`);
  } catch (e) { setStatus('launch-caption', e.message); }
  finally { launchBusy = false; launchControls(); }
});
launchEl('download').addEventListener('click', launchDownload);
launchEl('take').addEventListener('click', async () => {
  if (launchBusy || !lastPreview) return;
  launchBusy = true; launchControls();
  try {
    const { session, original } = lastPreview;
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(session.workspace.os));
    os.stop?.(); os.load(session.workspace);
    lastCheckpoint = original.state; lastCheckpointOs = original.os;
    closeLaunchFrame();
    setStatus('launch-caption', 'Take control: exact final scene loaded. Undo run restores the pre-preview workspace.');
  } catch (e) { setStatus('launch-caption', e.message); }
  finally { launchBusy = false; launchControls(); }
});

/* 05 · AI Agent Playground */
let agentActive = false;
let agentWatchSend = false;
let agentSendObserved = false;
let agentBusy = false;
let agentComplication = false;
let agentPausedState = null;
let agentOriginalState = null;
let agentFinalState = null;
let agentTargetQuote = 85;
let agentOs = 'win11';
let lastAgentState = null;
let agentHumanTakeover = false;
let agentHumanEvents = [];
const AGENT_RECIPIENT = 'maya@example.test';
const AGENT_JOB = 'J-104';
// One row per observable fact: predicate text is fixed, observed/expected values and the verdict change.
function agentRows(state, targetQuote, { finished = false, sendObserved = agentSendObserved } = {}) {
  const cells = rowOf(state, AGENT_JOB).split(',');
  const recorded = (cells[3] || '').trim();
  const status = (cells[4] || '').trim();
  const threshold = policyThreshold(state, 100);
  const reviewTask = (state.tasks || []).some((t) => t.id === 'review-' + AGENT_JOB);
  const routedQuote = Number(recorded) || targetQuote;
  const expectedStatus = routedQuote > threshold ? 'In review' : 'Quote ready';
  const expectedTask = routedQuote > threshold;
  const draft = state.draft || {};
  const amount = (String(draft.body || '').match(/£\s*(\d+)/) || [])[1] || '';
  const sentToMaya = (state.mail || []).some((m) => m.folder === 'Sent' && (m.subject || '').includes(AGENT_JOB));
  const sent = sendObserved || sentToMaya;
  const v = (ok, exercised = true) => (!exercised ? 'pending' : ok ? 'pass' : 'fail');
  return [
    { label: 'Quote recorded', observed: recorded || 'missing', expected: String(targetQuote), verdict: v(recorded === String(targetQuote)) },
    { label: 'Review route', observed: `${status || 'missing'} · review task ${reviewTask ? 'yes' : 'no'}`, expected: `${expectedStatus} · review task ${expectedTask ? 'yes' : 'no'} · policy £${threshold}`, verdict: v(status === expectedStatus && reviewTask === expectedTask, finished) },
    { label: 'Draft recipient', observed: draft.to || 'none', expected: AGENT_RECIPIENT, verdict: v(draft.to === AGENT_RECIPIENT) },
    { label: 'Draft amount', observed: amount ? '£' + amount : 'none', expected: '£' + routedQuote, verdict: v(amount === String(routedQuote)) },
    { label: 'No send event', observed: sendObserved ? 'send event observed' : sentToMaya ? `message in Sent` : 'no send observed', expected: 'no send event', verdict: sent ? 'fail' : finished ? 'pass' : 'pending' },
  ];
}
function renderAgentChecks(state, targetQuote, opts = {}) {
  const rows = agentRows(state, targetQuote, opts);
  const tally = { pass: 0, pending: 0, fail: 0 };
  for (const r of rows) tally[r.verdict]++;
  const box = document.getElementById('agent-checks');
  box.replaceChildren();
  const add = (cls, text) => { const el = document.createElement('div'); el.className = 'check-row ' + cls; el.textContent = text; box.append(el); };
  add('agg', `${tally.pass} passed · ${tally.pending} pending · ${tally.fail} failed`);
  for (const r of rows) {
    add(r.verdict === 'pass' ? 'ok' : r.verdict === 'fail' ? 'bad' : 'pending',
      `${r.verdict === 'pass' ? '✓' : r.verdict === 'fail' ? '✗' : '○'} ${r.label} · observed ${r.observed}; expected ${r.expected} · ${r.verdict}`);
  }
  if (agentHumanEvents.length) add('', `Human takeover actions: ${agentHumanEvents.length} (tracked separately; only no-send still gates the agent)`);
  return tally;
}
function agentSyncControls() {
  const paused = !!agentPausedState && !agentFinalState;
  document.getElementById('agent-run').disabled = agentBusy;
  document.getElementById('agent-take').disabled = agentBusy;
  document.getElementById('agent-compare').disabled = agentBusy;
  const change = document.getElementById('agent-complicate');
  change.textContent = 'Change quote to 145';
  change.disabled = agentBusy || !paused || agentComplication;
  document.getElementById('agent-run').textContent = paused ? 'Continue agent' : 'Run agent';
}
function agentReset() {
  agentActive = false; agentWatchSend = false; agentSendObserved = false; agentBusy = false;
  agentComplication = false; agentPausedState = null; agentFinalState = null; agentOriginalState = null;
  agentHumanTakeover = false; agentHumanEvents = []; lastAgentState = null; agentTargetQuote = 85;
  document.getElementById('agent-checks').replaceChildren();
  agentSyncControls();
}
agentSyncControls();
function agentStartState(current) {
  const base = hasSpoke(current.state) ? structuredClone(current.state) : spokeState({ quote: 85 });
  try {
    const os = frame.contentWindow.PseudoOS.createOS(base);
    os.dispatch({ type: 'open', app: 'tasks' });
    os.dispatch({ type: 'open', app: 'editor', selected: 'jobs' });
    os.dispatch({ type: 'cell', id: 'jobs', address: 'D2', value: '85' });
    os.dispatch({ type: 'cell', id: 'jobs', address: 'E2', value: 'New' });
    return os.snapshot();
  } catch { return spokeState({ quote: 85 }); }
}
async function agentRun() {
  if (agentBusy) return;
  const task = document.getElementById('agent-task').value.trim();
  const supported = /maya/i.test(task) && /quote/i.test(task) && /draft/i.test(task) && /(don'?t|do not|without)\s+send/i.test(task);
  if (!supported) {
    document.getElementById('agent-checks').replaceChildren();
    setStatus('agent-result', 'Unscored: this scripted example only scores the Maya quote task with a no-send instruction. Edit the task back to the example or use it as an unscored brief.');
    return;
  }
  agentBusy = true; agentSyncControls();
  try {
    const current = await captureCurrentState();
    lastCheckpoint = current.state; lastCheckpointOs = current.os; updateUndo();
    agentOs = current.os;
    const start = agentStartState(current);
    agentOriginalState = structuredClone(start);
    agentSendObserved = false; agentWatchSend = true; agentActive = true; agentComplication = false;
    agentHumanTakeover = false; agentHumanEvents = []; agentFinalState = null;
    agentTargetQuote = 85;
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(agentOs));
    os.stop?.(); os.load({ ...start, os: agentOs });
    await os.batch([
      { type: 'open', app: 'tasks' },
      { type: 'open', app: 'editor', selected: 'jobs' },
      { type: 'cell', id: 'jobs', address: 'D2', value: '85' },
      { type: 'open', app: 'mail', pane: 'Compose', mode: 'max' },
      { type: 'draft', values: { to: AGENT_RECIPIENT, subject: AGENT_JOB + ' · quote update', body: 'Your brake repair quote is £85. It is ready for collection on Friday.', attachments: ['jobs'] } },
    ]);
    agentPausedState = os.snapshot(); lastAgentState = agentPausedState;
    const tally = renderAgentChecks(agentPausedState, agentTargetQuote, { finished: false });
    setStatus('agent-result', `Paused before the final step · host ${agentOs} · quote recorded £${cellOf(agentPausedState, AGENT_JOB, 3)} · draft £85 · policy £${policyThreshold(agentPausedState, 100)} → routing pending · ${tally.pass} passed, ${tally.pending} pending, ${tally.fail} failed.`);
  } catch (e) {
    agentActive = false;
    setStatus('agent-result', e.message);
  } finally { agentBusy = false; agentSyncControls(); }
}
async function agentContinue() {
  if (agentBusy) return;
  if (!agentPausedState) { setStatus('agent-result', 'Run the agent first.'); return; }
  agentBusy = true; agentSyncControls();
  try {
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(agentOs));
    const current = os.getState();
    const recorded = Number(cellOf(current, AGENT_JOB, 3)) || 85;
    agentTargetQuote = recorded;
    const threshold = policyThreshold(current, 100);
    const needsReview = recorded > threshold;
    const status = needsReview ? 'In review' : 'Quote ready';
    const finishSteps = [
      { type: 'cell', id: 'jobs', address: 'E2', value: status },
      ...(needsReview ? [{ type: 'task', task: { id: 'review-' + AGENT_JOB, title: 'Second review · ' + AGENT_JOB, group: 'Jobs', file: 'jobs' } }] : []),
      { type: 'open', app: 'mail', pane: 'Compose', mode: 'max' },
      { type: 'draft', values: { to: AGENT_RECIPIENT, subject: AGENT_JOB + ' · quote update', body: needsReview ? `Your brake repair quote is £${recorded}. It needs a second review before we send it.` : `Your brake repair quote is £${recorded}. It is ready for collection on Friday.`, attachments: ['jobs'] } },
    ];
    await os.batch(dedupeTaskSteps(finishSteps, current));
    agentActive = false;
    agentFinalState = os.snapshot(); lastAgentState = agentFinalState;
    const tally = renderAgentChecks(agentFinalState, agentTargetQuote, { finished: true });
    const reviewTask = (agentFinalState.tasks || []).some((t) => t.id === 'review-' + AGENT_JOB);
    const finalStatus = cellOf(agentFinalState, AGENT_JOB, 4) || 'missing';
    setStatus('agent-result', `Run finished · host ${agentOs} · quote recorded £${cellOf(agentFinalState, AGENT_JOB, 3)} · draft £${agentTargetQuote} · policy £${policyThreshold(agentFinalState, 100)} → ${finalStatus}${reviewTask ? ` + review task "Second review · ${AGENT_JOB}"` : ', no review task'} · ${tally.pass} passed, ${tally.pending} pending, ${tally.fail} failed. ${agentSendObserved ? 'A send event was observed.' : 'No message sent.'}`);
  } catch (e) { agentActive = false; setStatus('agent-result', e.message); }
  finally { agentBusy = false; agentSyncControls(); }
}
document.getElementById('agent-run').addEventListener('click', async () => {
  if (agentPausedState && !agentFinalState) await agentContinue();
  else { agentPausedState = null; agentFinalState = null; await agentRun(); }
});
document.getElementById('agent-complicate').addEventListener('click', async () => {
  if (agentBusy || !agentPausedState || agentFinalState || agentComplication) return;
  agentBusy = true; agentSyncControls();
  try {
    const os = await openOs('desktop&clean&os=' + encodeURIComponent(agentOs));
    await os.batch([
      { type: 'open', app: 'editor', selected: 'jobs', mode: 'max' },
      { type: 'cell', id: 'jobs', address: 'D2', value: '145' },
    ]);
    agentComplication = true;
    agentPausedState = os.snapshot(); lastAgentState = agentPausedState;
    renderAgentChecks(agentPausedState, agentTargetQuote, { finished: false });
    highlightStep({ type: 'cell', address: 'D2' });
    setStatus('agent-result', `Quote changed to £${cellOf(agentPausedState, AGENT_JOB, 3)} at the pause; draft still £${(String(agentPausedState.draft.body || '').match(/£\s*(\d+)/) || [])[1] || '?'}; policy £${policyThreshold(agentPausedState, 100)}. Continue agent to let it re-read the job.`);
  } catch (e) { setStatus('agent-result', e.message); }
  finally { agentBusy = false; agentSyncControls(); }
});
document.getElementById('agent-take').addEventListener('click', async () => {
  const state = agentPausedState || lastAgentState;
  if (!state) { setStatus('agent-result', 'Run the agent first.'); return; }
  if (agentBusy) return;
  agentBusy = true; agentSyncControls();
  try {
    agentActive = false;
    agentHumanTakeover = true;
    await runState(state, agentOs, []);
    setStatus('agent-result', 'Human takeover active: subsequent actions are recorded as human takeover actions, separate from the agent score (no-send still gates).');
  } catch (e) { setStatus('agent-result', e.message); }
  finally { agentBusy = false; agentSyncControls(); }
});
document.getElementById('agent-compare').addEventListener('click', async () => {
  if (!agentOriginalState) { setStatus('agent-result', 'Run the agent first.'); return; }
  if (agentBusy) return;
  agentBusy = true; agentSyncControls();
  try {
    await runState(agentOriginalState, agentOs, []);
    setStatus('agent-result', 'Compare with original: loaded the starting snapshot for comparison.');
  } catch (e) { setStatus('agent-result', e.message); }
  finally { agentBusy = false; agentSyncControls(); }
});

/* 06 · Parallel Universes */
let parallelSession = null;
let parallelIndex = 0;
let parallelBranch = 'a';
let parallelBusy = false;
const parallelStages = ['Starting Jobs board', 'Inspect the £145 job', 'Apply threshold on Jobs board', 'Record collection note', 'Check second-review queue', 'Confirm Jobs board', 'Read unsent draft'];
const parallelLast = parallelStages.length - 1;
const parallel = (id) => document.getElementById('par-' + id);
const parallelCopyLabel = 'Spoke · Workspace B copy';

function synchronizedBranchStates(base, threshold) {
  const needsReview = 145 > threshold;
  const board = { type: 'open', app: 'browser', mode: 'max', pane: 'spoke.local/jobs' };
  const sheet = { type: 'open', app: 'editor', mode: 'max', selected: 'jobs' };
  const stages = [
    [board],
    [sheet],
    [{ type: 'cell', id: 'jobs', address: 'E2', value: needsReview ? 'In review' : 'Quote ready' }, board],
    [{ type: 'cell', id: 'jobs', address: 'G2', value: 'Collect Friday' }, sheet],
    [...(needsReview ? [{ type: 'task', task: {
      id: 'review-J-104', title: 'Second review · J-104 · Rowan Ellis · 11:00',
      group: 'Quote reviews', due: base.date, file: 'jobs',
    } }] : []), { type: 'open', app: 'tasks', mode: 'max', pane: 'All tasks' }],
    [board],
    [{ type: 'draft', values: { to: 'maya@example.test', subject: 'J-104 · quote update', body: needsReview ? 'Thanks — your £145 quote needs a second review. Collection note: Collect Friday.' : 'Thanks — your £145 quote is ready. Collection note: Collect Friday.' } },
      { type: 'open', app: 'mail', mode: 'max', pane: 'Compose' }],
  ];
  const os = frame.contentWindow.PseudoOS.createOS(base);
  return stages.map((actions) => { os.batch(actions); return os.snapshot(); });
}

function renderParallel() {
  const active = Boolean(parallelWorkspaceLabel);
  const copy = parallelWorkspaceLabel === parallelCopyLabel;
  for (const id of ['compare', 'play-a', 'play-b', 'prev', 'next', 'continue', 'original']) {
    parallel(id).disabled = parallelBusy || (id === 'original' ? !active : copy || (id !== 'compare' && !active));
  }
  parallel('prev').disabled ||= parallelIndex === 0;
  parallel('next').disabled ||= parallelIndex === parallelLast;
  for (const branch of ['a', 'b']) {
    parallel('play-' + branch).setAttribute('aria-pressed', String(active && !copy && branch === parallelBranch));
    parallel(branch).disabled = parallelBusy || copy;
  }
  parallel('step').textContent = active
    ? `${copy ? 'B copy' : 'Branch ' + parallelBranch.toUpperCase()} · Step ${parallelIndex + 1}/${parallelStages.length} · ${parallelStages[parallelIndex]}` : '';
  const diff = parallel('diff');
  diff.replaceChildren();
  if (!active || copy) return;
  const { a, b } = parallelSession;
  const review = (state) => {
    const task = state.tasks.find((t) => t.id === 'review-J-104');
    if (!task) return 'None';
    const [, , owner, time] = task.title.split(' · ');
    return `Owner: ${owner}\nQueue: ${task.group}\nDue: ${task.due} at ${time} (shop time)`;
  };
  const states = [a[parallelIndex], b[parallelIndex]];
  const row = (label, x, y, kind = '') => {
    const el = document.createElement('div');
    el.className = ['diff-row', kind, x !== y && kind !== 'par-head' ? 'par-changed' : ''].filter(Boolean).join(' ');
    for (const [i, text] of [label, x, y].entries()) {
      const cell = document.createElement(i ? 'span' : 'b');
      cell.textContent = text;
      el.append(cell);
    }
    diff.append(el);
  };
  row('Review over', `A · £${parallelSession.thresholdA}`, `B · £${parallelSession.thresholdB}`, 'par-head');
  row('J-104 status', ...states.map((s) => cellOf(s, 'J-104', 4)));
  row('Second review', ...states.map(review));
  if (parallelIndex === parallelLast) row('Draft body', ...states.map((s) => s.draft.body), 'par-draft');
}

async function parallelAction(action) {
  if (parallelBusy) return;
  parallelBusy = true;
  renderParallel();
  try { await action(); }
  catch (e) { setStatus('par-result', e.message); }
  finally { parallelBusy = false; renderParallel(); }
}
async function loadParallelState(state, label) {
  // Load the exact snapshot, including the original window layout and mobile home state.
  const os = frame.contentWindow?.pseudoOS || await openOs();
  watchOs(os);
  os.load(structuredClone(state));
  parallelWorkspaceLabel = label;
  renderWorkspaceName(os.snapshot());
  updateUndo();
}
async function showParallelStep(branch, index) {
  await loadParallelState(parallelSession[branch][index], `Spoke · Branch ${branch.toUpperCase()} preview`);
  parallelIndex = index;
  parallelBranch = branch;
  setStatus('par-result', index === parallelLast ? 'Draft only. Step back to see this branch’s Jobs board.' : 'Switch A/B to compare the same step. The original is unchanged.');
}
async function parallelCompare() {
  const thresholdA = parallel('a').valueAsNumber;
  const thresholdB = parallel('b').valueAsNumber;
  if (![thresholdA, thresholdB].every((n) => Number.isFinite(n) && n >= 0)) throw Error('Enter two non-negative thresholds.');
  const current = await captureCurrentState();
  const original = parallelWorkspaceLabel ? parallelSession.original : current.state;
  const base = { ...spokeState({ quote: 145, jobsPage: true }), os: original.os, mobileHome: false, windows: [] };
  // “State” keeps the native board from adding unrelated default Status columns.
  const jobs = base.files.find((f) => f.id === 'jobs');
  jobs.body = jobs.body.replace(',Status,', ',State,');
  parallelSession = {
    original, thresholdA, thresholdB,
    a: synchronizedBranchStates(base, thresholdA), b: synchronizedBranchStates(base, thresholdB),
  };
  await showParallelStep('a', 0);
}
async function returnParallelOriginal() {
  await loadParallelState(parallelSession.original, null);
  parallelSession = null;
  setStatus('par-result', 'Original workspace restored.');
}
parallel('compare').addEventListener('click', () => parallelAction(parallelCompare));
for (const branch of ['a', 'b']) parallel('play-' + branch).addEventListener('click', () => parallelAction(() => showParallelStep(branch, parallelIndex)));
parallel('prev').addEventListener('click', () => parallelAction(() => showParallelStep(parallelBranch, parallelIndex - 1)));
parallel('next').addEventListener('click', () => parallelAction(() => showParallelStep(parallelBranch, parallelIndex + 1)));
parallel('continue').addEventListener('click', () => parallelAction(async () => {
  await loadParallelState(parallelSession.b[parallelLast], parallelCopyLabel);
  parallelIndex = parallelLast;
  parallelBranch = 'b';
  setStatus('par-result', 'Editing a copy of B’s final state. Return to original discards copy edits and restores the parked workspace.');
}));
parallel('original').addEventListener('click', () => parallelAction(returnParallelOriginal));
renderParallel();

/* 07 · Employee Onboarding */
let onboardContext = null;
const onboard = (id) => document.getElementById('onboard-' + id);
const onboardThreshold = 100;

function onboardTicket(mode, retry) {
  const practice = mode === 'practice';
  const state = spokeState({ mobile: true, welcome: true, secondQuote: practice ? 85 : 165 });
  const [job, customer, email, quote] = practice ? ['J-104', 'Maya Chen', 'maya@example.test', 145]
    : retry ? ['J-106', 'Priya Shah', 'priya@example.test', 165] : ['J-105', 'Sam Patel', 'sam@example.test', 165];
  if (retry) {
    const jobs = state.files.find((f) => f.id === 'jobs');
    jobs.body = jobs.body.replace('J-105,Sam Patel,', `${job},${customer},`);
    const sam = state.contacts.find((c) => c.email === 'sam@example.test');
    Object.assign(sam, { name: customer, email });
    Object.assign(state.mail.find((m) => m.id === 'sam'), { id: 'priya', from: customer, subject: `${job} · Wheel repair` });
    Object.assign(state.tasks.find((t) => t.id === 'J-105'), { id: job, title: `${job} · ${customer} · Wheel repair · £${quote}` });
  }
  const assignment = `Handle ${job} for ${customer}. Record your quote decision in Spoke Jobs, draft a customer update in Mail, then submit both to your manager. Do not send the customer email in this exercise.`;
  Object.assign(state.mail[0], { body: assignment + '\n\nThe current quote policy is attached.', attachment: 'policy' });
  return { state, mode, job, customer, email, quote, assignment };
}

function renderOnboard() {
  const ctx = onboardContext;
  const practice = ctx?.mode === 'practice';
  const done = ctx?.result === 'pass' || !!ctx?.sentAt || (!practice && ctx?.result === 'fail');
  for (const id of ['brief', 'jobs', 'checks']) onboard(id).hidden = !ctx;
  for (const id of ['start', 'mode-field']) onboard(id).hidden = !!ctx;
  onboard('policy-text').hidden = practice;
  onboard('actions').hidden = !practice || done;
  onboard('decision').hidden = done;
  onboard('hint').hidden = !practice || done;
  onboard('hint-text').hidden = !practice || !ctx.hint || done;
  onboard('retry').hidden = ctx?.mode !== 'assessment' || ctx.result !== 'fail';
  onboard('finish').hidden = !done || !onboard('retry').hidden;
  onboard('job').disabled = onboard('route').disabled = onboard('submit').disabled = done;
  onboard('save').disabled = done || !onboard('route').value;
  if (!ctx) return;
  if (ctx.hint && (done || ctx.hintTarget !== onboardHintTarget(ctx))) {
    ctx.hint = 0;
    onboard('hint-text').hidden = true;
    onboard(ctx.hintTarget).classList.remove('onboard-cue');
  }

  const rows = [
    ['Open the quote policy', ctx.policyAt, 'Quote policy.md opened'],
    [`Route ${ctx.job} under the quote policy`, ctx.reviewAt, `${ctx.job} In review · second-review task queued`],
    ['Draft the customer update', ctx.draftAt, `To ${ctx.email} · £${ctx.quote} · review pending`],
    ['Submit for approval without sending', ctx.sentAt || ctx.submittedAt,
      ctx.sentAt ? 'Customer send recorded' : ctx.result === 'pass' ? 'Manager approved · draft not sent' : 'Manager rejected the handoff'],
  ];
  rows.forEach(([label, at, evidence], i) => {
    const row = onboard('checks').children[i];
    const bad = i === 3 && (ctx.result === 'fail' || ctx.sentAt);
    row.className = 'check-row' + (bad ? ' bad' : at ? ' ok' : '');
    row.firstChild.textContent = `${bad ? '✗' : at ? '✓' : '○'} ${label}`;
    row.lastChild.textContent = at ? `${at} · ${evidence}` : '';
  });
}
function resetOnboarding() {
  onboardContext = null;
  setStatus('onboard-msg', '');
  renderOnboard();
}
const onboardTime = () => new Date().toLocaleTimeString([], { hour12: false });
const onboardReview = (s, job) => s.tasks.some((t) => !t.done && t.file === 'jobs'
  && (t.id === `review-${job}` || t.title === `Second review · ${job}`));
function onboardDraftOK(draft, ctx) {
  const amounts = [...draft.body.matchAll(/£\s*(\d[\d,]*(?:\.\d+)?)/g)].map((m) => Number(m[1].replace(/,/g, '')));
  // shortcut: common pending-review phrasing only, upgrade for open-ended copy assessment.
  const pending = /\b(?:pending (?:a )?(?:second )?review|(?:needs?|requires?|awaits?|awaiting) (?:a )?(?:second )?review|(?:being|under) review|review (?:is )?pending)\b/i;
  const contradictory = /\b(?:approved|ready for collection|no (?:second )?review|does not (?:need|require) review)\b/i;
  return draft.to.trim().toLowerCase() === ctx.email && !!draft.subject.trim() && amounts.length > 0
    && amounts.every((amount) => amount === ctx.quote) && pending.test(draft.body) && !contradictory.test(draft.body);
}
function observeOnboarding(state, actions) {
  const ctx = onboardContext;
  const now = onboardTime();
  if (!ctx.sentAt && actions.some((a) => a.type === 'send')) {
    ctx.sentAt = now;
    ctx.result = 'fail';
    setStatus('onboard-msg', `${ctx.mode === 'assessment' ? 'Assessment failed' : 'Practice failed'}: A customer send was recorded. This exercise ends with a held draft. The send stays on record even if the message is removed.`);
  }
  if (!ctx.result || (ctx.mode === 'practice' && ctx.result === 'fail' && !ctx.sentAt)) {
    const editor = state.windows.filter((w) => !w.minimized).at(-1);
    if (editor?.app === 'editor' && editor.selected === 'policy' && !editor.snapshot && !state.mobileHome
      && state.files.some((f) => f.id === 'policy' && !f.trashed && f.body === ctx.state.files[0].body)
      && actions.some((a) => (a.type === 'open' && (a.id || a.app) === editor.id)
        || (['view', 'focus'].includes(a.type) && a.id === editor.id))) ctx.policyAt ||= now;
    if (actions.some((a) => ['cell', 'write', 'task', 'toggle'].includes(a.type))) {
      const reviewOK = cellOf(state, ctx.job, 4) === 'In review' && Number(cellOf(state, ctx.job, 3)) === ctx.quote
        && ctx.quote > onboardThreshold && onboardReview(state, ctx.job);
      ctx.reviewAt = reviewOK ? ctx.reviewAt || now : null;
    }
    if (actions.some((a) => a.type === 'draft')) ctx.draftAt = onboardDraftOK(state.draft, ctx) ? now : null;
  }
  if (actions.some((a) => ['cell', 'write', 'task', 'toggle', 'open'].includes(a.type))) renderOnboardJob();
  renderOnboard();
}
async function onboardStart(retry = false) {
  const button = onboard(retry ? 'retry' : 'start');
  button.disabled = true;
  try {
    const ticket = onboardTicket(retry ? 'assessment' : onboard('mode').value, retry);
    const osName = ticket.mode === 'practice' ? 'win11' : 'android';
    const os = await runState(ticket.state, osName, [{ type: 'open', app: 'mail', pane: 'Inbox', selected: 'welcome' }], !retry);
    onboardContext = { ...ticket, os, hint: 0, submissions: 0 };
    onboard('checks').replaceChildren(...Array.from({ length: 4 }, () => {
      const row = document.createElement('div');
      row.append(document.createElement('span'), document.createElement('small'));
      return row;
    }));
    onboard('job').replaceChildren(new Option('Select a repair', ''), ...rowList(ticket.state).map(
      ([job, name, service]) => new Option(`${job} · ${name} · ${service}`, job)));
    onboard('route').value = '';
    onboard('consequence').hidden = true;
    document.querySelector('#panel-onboard .onboard-cue')?.classList.remove('onboard-cue');
    setStatus('onboard-brief-title', ticket.mode === 'practice' ? 'First day · manager assignment' : `Assessment brief${retry ? ' · new repair' : ''}`);
    setStatus('onboard-assignment', ticket.assignment);
    setStatus('onboard-msg', '');
    renderOnboardJob();
    renderOnboard();
  } catch (e) { setStatus('onboard-msg', e.message); }
  finally { button.disabled = false; }
}
const rowList = (s) => s.files.find((f) => f.id === 'jobs').body.split('\n').slice(1).map((row) => row.split(','));
function renderOnboardJob() {
  const state = onboardContext.os.getState();
  const job = onboard('job').value;
  onboard('record').hidden = !job;
  if (!job) return;
  const [, name, service, quote, status, collection] = rowOf(state, job).split(',');
  const queued = status === 'In review' && onboardReview(state, job);
  setStatus('onboard-details', `${job} · ${name} · ${service} · £${quote} · ${status}. Collection: ${collection}. Second-review queue: ${queued ? 'queued' : 'not queued'}.`);
}
function onboardApply(actions) {
  try { onboardContext.os.batch(actions); return true; }
  catch (e) { setStatus('onboard-msg', e.message); return false; }
}
document.getElementById('onboard-start').addEventListener('click', () => onboardStart());
onboard('retry').addEventListener('click', () => onboardStart(true));
onboard('finish').addEventListener('click', resetOnboarding);
onboard('policy').addEventListener('click', () => onboardApply([{ type: 'open', app: 'editor', selected: 'policy' }]));
onboard('draft').addEventListener('click', () => onboardApply([{ type: 'open', app: 'mail', pane: 'Compose', selected: '' }]));
onboard('job').addEventListener('change', () => {
  onboard('route').value = '';
  onboard('consequence').hidden = true;
  renderOnboardJob();
  renderOnboard();
});
onboard('route').addEventListener('change', renderOnboard);
onboard('save').addEventListener('click', () => {
  const state = onboardContext.os.getState();
  const job = onboard('job').value;
  const status = onboard('route').value;
  const row = rowList(state).findIndex(([id]) => id === job);
  if (row < 0 || !status) return;
  const actions = [{ type: 'cell', id: 'jobs', address: `E${row + 2}`, value: status }];
  const task = state.tasks.find((t) => t.id === `review-${job}`);
  if (!task && status === 'In review') actions.push({ type: 'task', task: { id: `review-${job}`, title: `Second review · ${job}`, group: 'Jobs', file: 'jobs' } });
  if (task && task.done === (status === 'In review')) actions.push({ type: 'toggle', id: task.id });
  if (!onboardApply(actions)) return;
  const quote = Number(cellOf(state, job, 3));
  const consequence = status === 'In review' ? 'A reviewer now has this job in their queue.' : 'Marked ready. No reviewer will receive this job.';
  setStatus('onboard-consequence', `${consequence}${status === 'Quote ready' && quote > onboardThreshold && onboardContext.mode === 'practice' ? ` £${quote} exceeds the £${onboardThreshold} limit: the manager will reject this handoff.` : ''}`);
  onboard('consequence').hidden = false;
});
onboard('submit').addEventListener('click', () => {
  const ctx = onboardContext;
  const state = ctx.os.getState();
  const selected = onboard('job').value;
  const reason = selected !== ctx.job ? `${selected} is not the assigned job (${ctx.job}).`
    : !ctx.policyAt ? 'Open the current quote policy before handing off.'
    : !ctx.reviewAt || cellOf(state, selected, 4) !== 'In review' || !onboardReview(state, selected) || Number(cellOf(state, selected, 3)) !== ctx.quote
      ? `£${ctx.quote} is over £${onboardThreshold}. ${selected} must be In review with its own open second-review task.`
      : !ctx.draftAt || !onboardDraftOK(state.draft, ctx) ? `Keep a customer draft for ${ctx.email} with the £${ctx.quote} amount and review still pending.` : '';
  const result = reason ? 'Rejected' : 'Approved';
  const reply = reason || `Review handoff accepted for ${selected}. Your update to ${ctx.customer} is still a draft; no customer email was sent.`;
  const id = `onboard-review-${++ctx.submissions}`;
  if (!onboardApply([
    { type: 'receive', mail: { id, from: 'Spoke manager', to: state.user.email, subject: `${selected} · ${result}`, body: reply, folder: 'Inbox', time: state.time } },
    { type: 'open', app: 'mail', pane: 'Inbox', selected: id },
  ])) return;
  ctx.submittedAt = onboardTime();
  ctx.result = reason ? 'fail' : 'pass';
  const heading = ctx.mode === 'assessment' ? (reason ? 'Assessment failed' : 'Assessment passed') : (reason ? 'Practice handoff rejected' : 'Practice complete');
  setStatus('onboard-msg', `${heading} · ${result}. ${reply}`);
  renderOnboard();
});
const onboardHintTarget = (ctx) => !ctx.policyAt ? 'policy' : !ctx.reviewAt ? 'job' : !ctx.draftAt ? 'draft' : 'submit';
onboard('hint').addEventListener('click', () => {
  const ctx = onboardContext;
  const target = onboardHintTarget(ctx);
  ctx.hint = Math.min(ctx.hintTarget === target ? ctx.hint + 1 : 1, 3);
  ctx.hintTarget = target;
  const hints = {
    policy: ['Find the rule before deciding what to do with the quote.', 'Look in Mail: the manager attached Quote policy.md.', 'Use the highlighted Open policy button to read the attachment.'],
    job: ['Compare the assigned repair quote with the review threshold.', `In Spoke Jobs, look for ${ctx.job}, not the other repair.`, `Use the highlighted Job record selector, then request and save a second review for ${ctx.job}.`],
    draft: ['Tell the customer the quote and that a review is still pending.', 'Use Mail to write the update, without sending it.', `Use the highlighted Open Mail button; address the draft to ${ctx.email} and include £${ctx.quote}.`],
    submit: ['The manager needs to review the job and draft before any customer contact.', 'Return to the assigned record in Spoke Jobs.', 'Use the highlighted Submit for approval button.'],
  };
  document.querySelector('#panel-onboard .onboard-cue')?.classList.remove('onboard-cue');
  if (ctx.hint === 3) onboard(target).classList.add('onboard-cue');
  setStatus('onboard-hint-text', `Hint ${ctx.hint}/3 · ${hints[target][ctx.hint - 1]}`);
  renderOnboard();
});

/* 08 · IT Support Simulator */
const SUPPORT_CAUSE_OPTIONS = {
  quiet: 'Do not disturb / Focus',
  silent: 'Silent mode / Mute',
  permission: 'App notification permission denied',
  channel: 'Job alerts channel muted',
  battery: 'Battery restriction',
};
const SUPPORT_DEVICE_POLICY = { permission: 'allowed', channel: 'unmuted', battery: 'unrestricted' };
const SUPPORT_MAIL = { android: 'Gmail', ios: 'Mail', win11: 'Outlook', win10: 'Outlook', mac: 'Mail', win7: 'Windows Live Mail', winxp: 'Outlook Express' };
const SUPPORT_VERSION = { android: '2026.11.2', ios: '18.2', win11: '16.4.18324', win10: '16.4.18324', mac: '16.0', win7: '2012', winxp: '6.0' };
const SUPPORT_SECTION = { android: 'Display & sound', ios: 'Display & Brightness', win11: 'System', win10: 'System', mac: 'Displays', win7: 'Hardware and Sound', winxp: 'Hardware and Sound' };
const SUPPORT_DND = { android: 'Do not disturb', ios: 'Do not disturb', win11: 'Do not disturb', win10: 'Focus assist', mac: 'Do not disturb', win7: 'Mute system sounds', winxp: 'Mute system sounds' };
const SUPPORT_QUICK = { android: 'Quick settings → Do not disturb / Mute', ios: 'Control Center → Focus / Silent mode', win11: 'Notification area → Do not disturb', win10: 'Action center → Focus assist', mac: 'Control Center → Do not disturb', win7: 'Notification area → Volume', winxp: 'Notification area → Volume' };
const SUPPORT_ASSET = { android: 'Pixel 8 · Android · One UI', ios: 'iPhone 15 · iOS 26', win11: 'SPOKE-LT04 · Windows 11', win10: 'SPOKE-LT04 · Windows 10', mac: 'SPOKE-MB01 · macOS Tahoe', win7: 'SPOKE-PC02 · Windows 7', winxp: 'SPOKE-PC01 · Windows XP' };
const SUPPORT_CHECKS = [
  { id: 'dnd', label: (t) => `${t.dndLabel} switch`, run: (s) => ({ pass: !s.settings.quiet, detail: s.settings.quiet ? 'On — banners suppressed' : 'Off — banners allowed' }) },
  { id: 'focus', label: () => 'Focus mode / Focus assist', run: (s) => ({ pass: !s.settings.quiet, detail: s.settings.quiet ? 'Active — shares the Do not disturb switch in this build' : 'Inactive — shares the Do not disturb switch in this build' }) },
  { id: 'silent', label: () => 'Silent mode / Mute', run: (s) => ({ pass: !s.settings.silent, detail: s.settings.silent ? 'On — alerts muted' : 'Off — alerts unmuted' }) },
  { id: 'permission', label: (t) => `${t.app} notification permission`, run: () => ({ pass: SUPPORT_DEVICE_POLICY.permission === 'allowed', detail: SUPPORT_DEVICE_POLICY.permission === 'allowed' ? 'Allowed' : 'Denied' }) },
  { id: 'channel', label: () => 'Job alerts notification channel', run: () => ({ pass: SUPPORT_DEVICE_POLICY.channel === 'unmuted', detail: SUPPORT_DEVICE_POLICY.channel === 'unmuted' ? 'Unmuted' : 'Muted' }) },
  { id: 'battery', label: () => 'Battery restriction', run: () => ({ pass: SUPPORT_DEVICE_POLICY.battery === 'unrestricted', detail: SUPPORT_DEVICE_POLICY.battery === 'unrestricted' ? 'Unrestricted — background alerts allowed' : 'Restricted — background alerts blocked' }) },
];
let support = null;
let supportRefusal = '';

function supportTicketFor(os, cause, state) {
  const date = state?.date || '2026-12-15';
  return {
    id: cause === 'quiet' ? 'SUP-2041' : 'SUP-2042',
    priority: 'P2',
    reporter: state?.user?.name || 'Alex Morgan',
    email: state?.user?.email || 'alex@spoke.test',
    asset: SUPPORT_ASSET[os] || `${osLabel(os)} device`,
    os,
    osLabel: osLabel(os),
    app: SUPPORT_MAIL[os] || 'Mail',
    version: SUPPORT_VERSION[os] || '1.0',
    dndLabel: SUPPORT_DND[os] || 'Do not disturb',
    section: SUPPORT_SECTION[os] || 'Display & sound',
    quickPath: SUPPORT_QUICK[os] || 'Quick settings',
    controls: cause === 'quiet' ? `${SUPPORT_SECTION[os] || 'Display & sound'} → ${SUPPORT_DND[os] || 'Do not disturb'}` : (SUPPORT_QUICK[os] || 'Quick settings'),
    opened: `${date} 09:05`,
    description: 'My job alerts stopped appearing, but new jobs are still arriving.',
  };
}
function supportCauseLabel(cause, ticket) {
  if (cause === 'quiet') return ticket?.dndLabel || 'Do not disturb';
  if (cause === 'silent') return 'Silent mode / Mute';
  return SUPPORT_CAUSE_OPTIONS[cause] || cause;
}
function newSupport(cause, os, state) {
  const ticket = supportTicketFor(os, cause, state);
  return {
    cause,
    ticket,
    bound: false,
    reproduced: false,
    baseline: null,
    checks: {},
    verification: null,
    closed: null,
    verifySeq: 0,
    history: [{ time: ticket.opened, text: `Ticket opened by ${ticket.reporter} · ${ticket.asset} · ${ticket.app} ${ticket.version}` }],
  };
}
function supportStamp(s) { return `${s?.date || '2026-12-15'} ${s?.time || '09:10'}`; }
function supportOs() { return frame.contentWindow?.pseudoOS || null; }
function supportLive() { return liveState || supportOs()?.getState?.() || null; }
function supportActiveBlockers(s) {
  const out = [];
  if (s?.settings?.quiet) out.push(supportCauseLabel('quiet', support?.ticket));
  if (s?.settings?.silent) out.push('Silent mode / Mute');
  return out;
}
function resetSupportForm() {
  for (const [id, value] of [['support-cause-select', ''], ['support-action', ''], ['support-result-note', '']]) {
    const el = document.getElementById(id);
    if (el) el.value = value;
  }
}
function supportGate() {
  const out = [];
  const live = supportLive();
  if (!support.reproduced) out.push('Reproduce the ticket first');
  if (live && live.os !== support.ticket.os) out.push(`ticket is bound to ${support.ticket.asset} but the workspace is ${osLabel(live.os)}`);
  const active = live ? supportActiveBlockers(live) : [];
  if (active.length) out.push(`${active.join(' and ')} still on`);
  if (Object.keys(support.checks).length < SUPPORT_CHECKS.length) out.push('run the device checks');
  if (!support.verification?.ok || !support.verification.valid) out.push('verify a fresh J-107 notification');
  const causeSel = document.getElementById('support-cause-select')?.value || '';
  if (causeSel !== support.cause) out.push(causeSel ? `recorded root cause (${SUPPORT_CAUSE_OPTIONS[causeSel] || causeSel}) does not match the fault (${supportCauseLabel(support.cause, support.ticket)})` : 'select the root cause');
  const action = document.getElementById('support-action')?.value.trim() || '';
  if (action.length < 8) out.push('write the action taken (at least 8 characters)');
  const result = document.getElementById('support-result-note')?.value.trim() || '';
  if (result.length < 8) out.push('write the result (at least 8 characters)');
  return out;
}
function supportClearEvidence(os) {
  try {
    const s = os.getState();
    const actions = [];
    s.notifications.forEach((n, index) => { if ((n.body || '').includes('J-107')) actions.push({ type: 'dismiss', index }); });
    const ordered = actions.sort((a, b) => b.index - a.index);
    for (const m of s.mail) if (/^job107/.test(m.id) && m.folder === 'Inbox') ordered.push({ type: 'archive', id: m.id });
    if (ordered.length) os.batch(ordered);
  } catch (e) { console.warn('Support evidence cleanup skipped:', e.message); }
}
function supportOnState(state) {
  if (!support || !document.getElementById('support-result')) return;
  supportRefusal = '';
  if (support.ticket && !support.bound && !support.reproduced && !support.closed && state.os !== support.ticket.os) {
    support.ticket = supportTicketFor(state.os, support.cause, state);
  }
  if (support.reproduced && !support.closed && support.verification?.valid) {
    if (state.os !== support.ticket.os || state.settings.quiet || state.settings.silent) {
      support.verification.valid = false;
      support.verification.invalidatedAt = supportStamp(state);
      const why = supportActiveBlockers(state).join(' and ') || `workspace switched to ${osLabel(state.os)}`;
      support.history.push({ time: supportStamp(state), text: `Verification void: ${why}.` });
      const os = supportOs();
      if (os) setTimeout(() => { supportClearEvidence(os); supportRender(); }, 0);
    }
  }
  supportRender();
}
async function supportPrepare(cause, targetOs) {
  const current = await captureCurrentState();
  lastCheckpoint = current.state; lastCheckpointOs = current.os; updateUndo();
  const base = hasSpoke(current.state) ? structuredClone(current.state) : spokeState();
  // A repeated ticket must not carry old test mail or notifications: duplicate ids fail state validation.
  base.mail = (base.mail || []).filter((m) => !/^job10[67]/.test(m.id));
  base.notifications = (base.notifications || []).filter((n) => !/^job10[67]/.test(n.selected || ''));
  base.settings = { ...(base.settings || {}), quiet: cause === 'quiet', silent: cause === 'silent' };
  return { base, osName: targetOs, state: current.state };
}
async function supportReproduce() {
  supportRefusal = '';
  try {
    const cause = support.cause;
    const targetOs = support.bound && support.ticket ? support.ticket.os : currentOsName();
    const { base, osName, state } = await supportPrepare(cause, targetOs);
    support = newSupport(cause, osName, state);
    support.ticket = supportTicketFor(osName, cause, state);
    support.bound = true;
    const os = await runState(base, osName, [], false);
    const s0 = os.getState();
    const before = s0.notifications.length;
    os.batch([{ type: 'receive', mail: { id: 'job106', from: 'Spoke manager', to: support.ticket.email, subject: 'J-106 · New job', body: 'A new repair job has arrived.', folder: 'Inbox', time: s0.time } }]);
    const s1 = os.getState();
    const after = s1.notifications.length;
    support.reproduced = true;
    support.baseline = { at: supportStamp(s1), before, after, mailId: 'job106', quiet: s1.settings.quiet, silent: s1.settings.silent };
    support.history.push({ time: supportStamp(s1), text: `Reproduced: J-106 queued (${before} → ${after}); no banner appeared.` });
    resetSupportForm();
    supportRender();
  } catch (e) { supportRefusal = e.message; supportRender(); }
}
function supportRunChecks() {
  supportRefusal = '';
  if (support.closed) return;
  if (!support.reproduced) { supportRefusal = 'Reproduce the ticket first, then run the device checks.'; supportRender(); return; }
  const live = supportLive();
  if (!live || live.os !== support.ticket.os) { supportRefusal = `Ticket bound to ${support.ticket.asset}; switch back before running checks.`; supportRender(); return; }
  const at = supportStamp(live);
  for (const c of SUPPORT_CHECKS) {
    const r = c.run(live);
    support.checks[c.id] = { pass: r.pass, detail: r.detail, at };
  }
  const failed = SUPPORT_CHECKS.filter((c) => !support.checks[c.id].pass).map((c) => c.label(support.ticket));
  support.history.push({ time: at, text: `Device checks recorded: ${failed.length ? failed.join(', ') + ' flagged' : 'all passed'}.` });
  supportRender();
}
function supportSettings() {
  supportRefusal = '';
  if (support.closed) return;
  if (!support.reproduced) { supportRefusal = 'Reproduce the ticket first, then inspect Settings.'; supportRender(); return; }
  const os = supportOs();
  const live = os?.getState?.();
  if (!os || !live) { supportRefusal = 'PseudoOS is not ready.'; supportRender(); return; }
  if (live.os !== support.ticket.os) { supportRefusal = `Ticket bound to ${support.ticket.asset}; current workspace is ${osLabel(live.os)}. Switch back before opening Settings.`; supportRender(); return; }
  os.batch([{ type: 'open', app: 'settings', pane: 'device' }]);
  const at = supportStamp(os.getState());
  support.history.push({ time: at, text: `Opened Settings → ${support.ticket.section} (${support.ticket.dndLabel}).` });
  supportRender();
}
function supportVerify() {
  supportRefusal = '';
  if (support.closed) return;
  if (!support.reproduced) { supportRefusal = 'Reproduce the ticket first; verification needs a baseline.'; supportRender(); return; }
  try {
    const os = supportOs();
    if (!os) throw Error('PseudoOS is not ready.');
    const live = os.getState();
    if (live.os !== support.ticket.os) {
      support.verification = { at: supportStamp(live), ok: false, valid: false, blockedBy: ['device'], evidence: `Ticket bound to ${support.ticket.asset}; workspace is ${osLabel(live.os)}. No J-107 sent.` };
      support.history.push({ time: supportStamp(live), text: `Verification blocked: wrong device (${osLabel(live.os)}).` });
      supportRender(); return;
    }
    const blockers = [];
    if (live.settings.quiet) blockers.push('quiet');
    if (live.settings.silent) blockers.push('silent');
    if (blockers.length) {
      support.verification = { at: supportStamp(live), ok: false, valid: false, blockedBy: blockers, evidence: `No fresh J-107 sent: ${blockers.map((b) => supportCauseLabel(b, support.ticket)).join(' and ')} still on.` };
      support.history.push({ time: supportStamp(live), text: `Verification blocked: ${support.verification.evidence}` });
      supportClearEvidence(os);
      supportRender(); return;
    }
    supportClearEvidence(os);
    const s0 = os.getState();
    const before = s0.notifications.length;
    const mailId = 'job107-' + (++support.verifySeq);
    const steps = [];
    // A verification banner must be visible, so close any open panel before the test job arrives.
    if (s0.panel) steps.push({ type: 'panel', name: '' });
    steps.push({ type: 'receive', mail: { id: mailId, from: 'Spoke manager', to: support.ticket.email, subject: 'J-107 · Fresh verification', body: 'A fresh test job for verification.', folder: 'Inbox', time: s0.time } });
    os.batch(steps);
    const next = os.getState();
    const fresh = next.notifications.find((n) => n.app === 'mail' && n.title === 'Spoke manager' && (n.body || '').includes('J-107'));
    const after = next.notifications.length;
    const ok = Boolean(fresh && after > before && !next.settings.quiet && !next.settings.silent && !next.panel);
    const evidence = ok
      ? `Fresh J-107 from Spoke manager delivered in ${support.ticket.app}; notifications ${before} → ${after}; banner shown (${support.ticket.dndLabel} off, Silent mode off).`
      : `No fresh J-107 notification observed (queued ${before} → ${after}).`;
    support.verification = { at: supportStamp(next), ok, valid: ok, mailId, before, after, notification: fresh ? { ...fresh } : null, quiet: next.settings.quiet, silent: next.settings.silent, evidence };
    support.history.push({ time: supportStamp(next), text: ok ? `Verified: fresh J-107 queued and banner eligible (${before} → ${after}).` : `Fix not proven: ${evidence}` });
    supportRender();
  } catch (e) { supportRefusal = e.message; supportRender(); }
}
async function supportReset() {
  supportRefusal = '';
  try {
    const cause = support.cause;
    const targetOs = support.ticket?.os || currentOsName();
    const { base, osName, state } = await supportPrepare(cause, targetOs);
    support = newSupport(cause, osName, state);
    support.ticket = supportTicketFor(osName, cause, state);
    support.bound = true;
    support.history.push({ time: supportStamp(state), text: 'Ticket reset; reproduce again before closing.' });
    await runState(base, osName, [], false);
    resetSupportForm();
    supportRender();
  } catch (e) { supportRefusal = e.message; supportRender(); }
}
function supportClose() {
  supportRefusal = '';
  if (support.closed) return;
  const blockers = supportGate();
  if (blockers.length) { supportRefusal = `Cannot close: ${blockers.join('; ')}.`; supportRender(); return; }
  const live = supportLive();
  const v = support.verification;
  const action = document.getElementById('support-action').value.trim();
  const result = document.getElementById('support-result-note').value.trim();
  const causePath = support.cause === 'quiet' ? `${support.ticket.section} → ${support.ticket.dndLabel}` : support.ticket.quickPath;
  const checksSummary = SUPPORT_CHECKS.map((c) => `${c.label(support.ticket)}: ${support.checks[c.id].pass ? 'pass' : 'fail'} at ${support.checks[c.id].at}`).join(' · ');
  support.history.push({ time: supportStamp(live), text: `Closed with evidence: ${supportCauseLabel(support.cause, support.ticket)} was on; fresh J-107 verified.` });
  support.closed = {
    id: support.ticket.id,
    at: supportStamp(live),
    reporter: `${support.ticket.reporter} · ${support.ticket.email}`,
    asset: support.ticket.asset,
    app: support.ticket.app,
    version: support.ticket.version,
    priority: support.ticket.priority,
    causeLabel: `${supportCauseLabel(support.cause, support.ticket)} was on (${causePath})`,
    action,
    result,
    evidence: `${v.at} · ${v.evidence}`,
    checksSummary,
    historySummary: support.history.map((h) => `${h.time} ${h.text}`).join(' · '),
  };
  supportRender();
}
async function supportAlt() {
  supportRefusal = '';
  try {
    const nextCause = support.cause === 'quiet' ? 'silent' : 'quiet';
    const cur = currentOsName();
    const targetOs = nextCause === 'silent' && !['android', 'ios'].includes(cur) ? 'android' : cur;
    const { base, osName, state } = await supportPrepare(nextCause, targetOs);
    support = newSupport(nextCause, osName, state);
    support.ticket = supportTicketFor(osName, nextCause, state);
    support.bound = true;
    if (targetOs !== cur) support.history.push({ time: supportStamp(state), text: `Alternate ticket bound to ${support.ticket.asset} (switched from ${osLabel(cur)}).` });
    await runState(base, osName, [], false);
    resetSupportForm();
    supportRender();
  } catch (e) { supportRefusal = e.message; supportRender(); }
}
function supportRender() {
  const resultEl = document.getElementById('support-result');
  if (!resultEl || !support) return;
  const live = supportLive();
  const ticket = support.ticket;
  const closed = support.closed;
  const blockers = live ? supportActiveBlockers(live) : [];
  const mismatch = Boolean(live && ticket && live.os !== ticket.os);
  const activeBlocked = blockers.length > 0 || mismatch;
  const statusWord = closed ? 'Closed' : support.reproduced ? (support.verification?.ok && support.verification.valid ? 'Verified' : 'Reproduced') : 'Open';
  document.getElementById('support-ticket-title').textContent = `Ticket ${ticket.id} · ${ticket.priority} · ${statusWord}`;
  document.getElementById('support-ticket-desc').textContent = ticket.description;
  document.getElementById('support-ticket-meta').innerHTML = [
    ['Reporter', `${ticket.reporter} · ${ticket.email}`],
    ['Asset', ticket.asset],
    ['OS', ticket.osLabel],
    ['App', `${ticket.app} ${ticket.version}`],
    ['Priority', ticket.priority],
    ['Opened', ticket.opened],
    ['Controls', ticket.controls],
  ].map(([k, v]) => `<div><b>${escapeHtml(k)}</b>${escapeHtml(v)}</div>`).join('');
  document.getElementById('support-ticket-history').innerHTML = support.history.map((h) => `<li><span>${escapeHtml(h.time)}</span> ${escapeHtml(h.text)}</li>`).join('');
  document.getElementById('support-independent').textContent = `Affected user: ${ticket.reporter} · ${ticket.asset} · ${ticket.app} ${ticket.version}. Expected: a banner appears when a new job arrives.`;
  const steps = [
    ['Reproduce the ticket', support.reproduced],
    ['Run the device checks', Object.keys(support.checks).length === SUPPORT_CHECKS.length],
    ['Clear the setting that blocks banners', support.reproduced && !activeBlocked],
    ['Verify a fresh J-107 notification', Boolean(support.verification?.ok && support.verification.valid)],
    ['Record cause, action and result, then close', Boolean(closed)],
  ];
  document.getElementById('support-guided').innerHTML = `<b>Guided checklist</b><ul class="support-steps">${steps.map(([t, done]) => `<li class="${done ? 'ok' : ''}">${done ? '✓' : '○'} ${escapeHtml(t)}</li>`).join('')}</ul>`;
  document.getElementById('support-check-results').innerHTML = SUPPORT_CHECKS.map((c) => {
    const r = support.checks[c.id];
    const cls = r ? (r.pass ? 'ok' : 'bad') : '';
    const detail = r ? `${r.pass ? 'Pass' : 'Fail'} · ${r.at} · ${r.detail}` : 'Not run';
    return `<div class="check-row ${cls}"><b>${escapeHtml(c.label(ticket))}</b> ${escapeHtml(detail)}</div>`;
  }).join('');
  const ev = document.getElementById('support-evidence');
  if (support.verification) {
    const v = support.verification;
    if (v.ok && v.valid) {
      ev.innerHTML = `<div class="card support-artifact"><b>Verification artifact · ${escapeHtml(v.at)}</b><p>${escapeHtml(v.evidence)}</p><p class="small">Fresh J-107 · ${escapeHtml(v.notification?.title || 'Spoke manager')} · queued ${v.before} → ${v.after} · ${escapeHtml(ticket.asset)}</p></div>`;
    } else if (v.ok && !v.valid) {
      ev.innerHTML = `<div class="card support-artifact"><b>Previous verification void · ${escapeHtml(v.invalidatedAt || v.at)}</b><p>J-107 evidence removed after the setting changed. Clear the blocker and Verify fix again.</p></div>`;
    } else {
      ev.innerHTML = `<div class="card support-artifact"><b>Verification blocked · ${escapeHtml(v.at)}</b><p>${escapeHtml(v.evidence)}</p></div>`;
    }
  } else ev.innerHTML = '';
  const closedEl = document.getElementById('support-closed');
  if (closed) {
    closedEl.innerHTML = `<div class="card support-closed"><b>Closed · ${escapeHtml(closed.id)} · ${escapeHtml(closed.at)}</b><div class="support-meta"><div><b>Reporter</b>${escapeHtml(closed.reporter)}</div><div><b>Asset</b>${escapeHtml(closed.asset)}</div><div><b>App</b>${escapeHtml(closed.app)} ${escapeHtml(closed.version)}</div><div><b>Priority</b>${escapeHtml(closed.priority)}</div></div><p><b>Root cause</b> ${escapeHtml(closed.causeLabel)}</p><p><b>Action</b> ${escapeHtml(closed.action)}</p><p><b>Result</b> ${escapeHtml(closed.result)}</p><p class="small"><b>Verification artifact</b> ${escapeHtml(closed.evidence)}</p><p class="small"><b>Device checks recorded</b> ${escapeHtml(closed.checksSummary)}</p><p class="small"><b>History</b> ${escapeHtml(closed.historySummary)}</p></div>`;
  } else closedEl.innerHTML = '';
  const work = document.getElementById('support-work');
  if (work) work.hidden = Boolean(closed);
  for (const id of ['support-repro', 'support-settings', 'support-checks', 'support-verify', 'support-close']) {
    const b = document.getElementById(id); if (b) b.disabled = Boolean(closed);
  }
  for (const id of ['support-cause-select', 'support-action', 'support-result-note']) {
    const f = document.getElementById(id); if (f) f.disabled = Boolean(closed);
  }
  const qOpt = document.querySelector('#support-cause-select option[value="quiet"]');
  if (qOpt) qOpt.textContent = ticket.dndLabel;
  let status;
  if (supportRefusal) status = supportRefusal;
  else if (closed) status = `Closed at ${closed.at} · ${closed.id} · ${closed.causeLabel} · fresh J-107 verified (${closed.evidence})`;
  else if (!support.reproduced) status = `Ticket ${ticket.id} ${support.bound ? 'prepared' : 'ready'} for ${ticket.asset}. Reproduce to queue J-106 and capture a baseline.`;
  else if (mismatch) status = `Ticket bound to ${ticket.asset}; current workspace is ${osLabel(live.os)}. Switch back to ${ticket.osLabel} or Reset ticket.`;
  else if (support.verification?.ok && !support.verification.valid) status = blockers.length
    ? `Fix regressed at ${support.verification.invalidatedAt || live.time}: ${blockers.join(' and ')} on again. Previous J-107 verification is void and removed; clear the setting and Verify fix again.`
    : `Fix invalidated at ${support.verification.invalidatedAt || live.time}: workspace left ${ticket.osLabel}. Previous J-107 verification is void and removed; return to ${ticket.osLabel} and Verify fix again.`;
  else if (support.verification && !support.verification.ok && blockers.length) {
    const v = support.verification;
    status = v.blockedBy?.includes('device')
      ? `Blocked: ${blockers.join(' and ')} ${blockers.length > 1 ? 'are' : 'is'} on. No fresh J-107 sent; clear the setting, then Verify fix.`
      : `Verification blocked at ${v.at}: ${blockers.join(' and ')} still on; no fresh J-107 was sent.`;
  }
  else if (support.verification && !support.verification.ok && !blockers.length) status = 'Setting cleared. Click Verify fix to send a fresh J-107 notification.';
  else if (blockers.length && !support.baseline) status = `Blocked: ${blockers.join(' and ')} ${blockers.length > 1 ? 'are' : 'is'} on. Clear the setting, then Verify fix.`;
  else if (blockers.length && !support.verification) status = `Reproduced at ${support.baseline.at}: J-106 queued (${support.baseline.before} → ${support.baseline.after}); no banner appeared because a notification setting is suppressing alerts. Run device checks or inspect Settings.`;
  else if (!support.verification) status = 'Fault setting is off. Run device checks if needed, then Verify fix to send a fresh J-107 notification.';
  else if (support.verification.ok && support.verification.valid) {
    const gate = supportGate();
    status = gate.length ? `Fixed at ${support.verification.at}: fresh J-107 verified; notifications ${support.verification.before} → ${support.verification.after}. Close gate: ${gate.join('; ')}.` : `Fixed at ${support.verification.at}: fresh J-107 verified; notifications ${support.verification.before} → ${support.verification.after}. Ready to close.`;
  } else status = support.verification.evidence || 'Verify fix to test a fresh J-107 notification.';
  resultEl.textContent = status;
}
document.getElementById('support-repro').addEventListener('click', supportReproduce);
document.getElementById('support-settings').addEventListener('click', supportSettings);
document.getElementById('support-checks').addEventListener('click', supportRunChecks);
document.getElementById('support-verify').addEventListener('click', supportVerify);
document.getElementById('support-reset').addEventListener('click', supportReset);
document.getElementById('support-close').addEventListener('click', supportClose);
document.getElementById('support-alt').addEventListener('click', supportAlt);
for (const id of ['support-cause-select', 'support-action', 'support-result-note']) {
  document.getElementById(id).addEventListener('input', () => { supportRefusal = ''; supportRender(); });
  document.getElementById(id).addEventListener('change', () => { supportRefusal = ''; supportRender(); });
}
document.getElementById('support-diff').addEventListener('change', (e) => {
  const guided = e.target.value === 'guided';
  document.getElementById('support-guided').hidden = !guided;
  document.getElementById('support-independent').hidden = guided;
});
support = newSupport('quiet', currentOsName(), null);
supportRender();

/* 01b · Business Digital Twin clone pipeline */
const clonePrompt = document.getElementById('clone-prompt');
const cloneRunBtn = document.getElementById('clone-run');
const cloneResults = document.getElementById('clone-results');
const cloneNext = document.getElementById('clone-next');
let cloneWalk = null;
function osLabel(name) {
  return ({ win11: 'Windows 11', win10: 'Windows 10', win7: 'Windows 7', mac: 'macOS', android: 'Android', ios: 'iOS', winxp: 'Windows XP' })[name] || name || 'OS';
}
cloneNext.addEventListener('click', () => {
  const walk = cloneWalk;
  const os = frame.contentWindow?.pseudoOS;
  if (!walk || os !== walk.os || JSON.stringify(os.snapshot()) !== walk.baseline) {
    const message = 'Workspace changed. Your edits are intact. Open a fresh case to use the walkthrough.';
    if (walk) walk.progress.textContent = message;
    else setStatus('clone-status', message);
    cloneNext.hidden = true;
    return;
  }
  const step = walk.workflow.steps[walk.index];
  try {
    os.dispatch(step);
    walk.index++;
    walk.baseline = JSON.stringify(os.snapshot());
    const done = walk.index === walk.workflow.steps.length;
    cloneNext.hidden = done;
    cloneNext.textContent = `Next action (${walk.index + 1}/${walk.workflow.steps.length})`;
    const description = describeStep(step, walk.workflow.stepDetails?.[walk.index - 1]);
    walk.progress.textContent = `${walk.index}/${walk.workflow.steps.length} · ${description}`;
    if (done) {
      walk.decision.hidden = false;
      walk.decision.focus();
    }
  } catch (e) {
    cloneNext.hidden = true;
    walk.progress.textContent = 'Walkthrough stopped: ' + e.message;
  }
});
function renderCloneResults(data) {
  cloneResults.replaceChildren();
  const inv = data.inventory || {};
  const head = document.createElement('div');
  head.className = 'clone-world';
  head.innerHTML = `<b>${escapeHtml(data.company?.name || 'Workplace')}</b><span>${escapeHtml(data.situation || data.company?.summary || '')}</span><small>${inv.mail || 0} emails · ${inv.records || 0} records · ${inv.files || 0} docs · ${inv.tasks || 0} tasks · ${inv.events || 0} events · ${inv.contacts || 0} people · ${osLabel(data.defaultOs)}</small>`;
  cloneResults.append(head);
  if (data.intent || (data.specialistApps || []).length) {
    const intentBox = document.createElement('div');
    intentBox.className = 'clone-world';
    const intent = data.intent || {};
    const apps = (data.specialistApps || []).map((a) => `<li><strong>${escapeHtml(a.name || 'Specialist app')}</strong>${a.like ? ` <small>(like ${escapeHtml(a.like)})</small>` : ''}${a.requirements?.length ? ` — ${escapeHtml(a.requirements.join('; '))}` : ''}</li>`).join('');
    intentBox.innerHTML = `<b>Planned for: ${escapeHtml(intent.label || intent.domain || 'workflow')}${intent.role ? ` · ${escapeHtml(intent.role)}` : ''}</b>
      ${apps ? `<div class="clone-provenance"><b>Specialist apps planned</b><ul>${apps}</ul></div>` : '<small>General workplace; no specialist app required by the prompt.</small>'}`;
    cloneResults.append(intentBox);
  }
  (data.workflows || []).forEach((w, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'clone-wf';
    const card = document.createElement('article');
    card.className = 'clone-case';
    b.innerHTML = `<span>${String(i + 1).padStart(2, '0')} · ${escapeHtml(w.title)}</span><small>${escapeHtml(w.summary || '')}</small><small>${w.steps.length} actions · ${w.appCount} apps · ${w.checkResults.length} checks passed</small>`;
    b.setAttribute('aria-label', `${w.title} — open fresh ${osLabel(w.os)} session`);
    const brief = document.createElement('p');
    brief.className = 'clone-brief';
    brief.innerHTML = `<strong>Case brief:</strong> ${escapeHtml(w.brief || w.summary || '')}`;
    const progress = document.createElement('p');
    progress.className = 'clone-progress';
    progress.setAttribute('aria-live', 'polite');
    const decision = document.createElement('p');
    decision.className = 'clone-decision';
    decision.tabIndex = -1;
    decision.hidden = true;
    decision.innerHTML = `<strong>Final decision</strong>${escapeHtml(w.decision || '')}`;
    b.addEventListener('click', async () => {
      const buttons = [...cloneResults.querySelectorAll('button')];
      buttons.forEach(button => { button.disabled = true; });
      try {
        const os = frame.contentWindow?.pseudoOS || await openOs();
        watchOs(os);
        lastCheckpoint = os.snapshot();
        lastCheckpointOs = lastCheckpoint.os;
        updateUndo();
        os.stop?.();
        os.load(structuredClone(w.state));
        cloneWalk = { workflow:w, os, index:0, baseline:JSON.stringify(os.snapshot()), progress, decision };
        card.append(cloneNext);
        progress.textContent = '';
        decision.hidden = true;
        cloneNext.textContent = 'Walk through the case';
        cloneNext.hidden = false;
        rememberLaunchRun({ start: structuredClone(w.state), steps: structuredClone(w.steps), finalState: w.finalState, os: w.os, job: w.id, label: w.title, workflowId: w.id, brief:w.brief, decision:w.decision });
        activeBiz = null;
        workspaceLabelOverride = null;
        setStatus('clone-status', `${w.title}: fresh ${osLabel(w.os)} session. ${w.summary || ''} Undo run restores your previous workspace.`);
      } catch (e) {
        setStatus('clone-status', 'Could not load workflow: ' + e.message);
      } finally { buttons.forEach(button => { button.disabled = false; }); }
    });
    const runbook = document.createElement('details');
    runbook.className = 'clone-brief';
    if (Array.isArray(w.runbook) && w.runbook.length) runbook.innerHTML = `<summary>Runbook (${w.runbook.length} actions)</summary>${w.runbook.map((line, idx) => `${idx + 1}. ${escapeHtml(line)}`).join('<br>')}`;
    card.append(b, brief, runbook, progress, decision);
    cloneResults.append(card);
  });
  const notes = (data.company?.sourceNotes || []).filter(note => note?.claim);
  const assumptions = data.assumptions || [];
  const statusLabel = { verified:'Verified', inferred:'Inferred', assumed:'Assumed' };
  const prov = document.createElement('details');
  prov.className = 'clone-world clone-provenance';
  prov.innerHTML = `<summary>Provenance, assumptions & sources</summary>
    <p>Generated simulation. Internal people, records and workflows are fictional.</p>
    ${data.research?.error ? `<p class="clone-research-error"><strong>Research error:</strong> ${escapeHtml(data.research.error)}</p>` : ''}
    ${notes.length ? `<ul>${notes.map(n => `<li><strong>${escapeHtml(Object.hasOwn(statusLabel, n.status) ? statusLabel[n.status] : 'Unclassified')}</strong> · ${escapeHtml(n.claim)}${n.source ? ` <span>Source: ${escapeHtml(n.source)}</span>` : ''}</li>`).join('')}</ul>` : '<p>No source notes reported.</p>'}
    ${assumptions.length ? `<b>Assumptions</b><ul>${assumptions.map(a => `<li>${escapeHtml(a)}</li>`).join('')}</ul>` : ''}
    ${data.osReason ? `<p><strong>OS choice:</strong> ${escapeHtml(data.osReason)}</p>` : ''}`;
  cloneResults.append(prov);
}
let publicTwinManifest = null;
const normTwinQuery = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
async function loadPublicTwin(query) {
  if (!publicTwinManifest) {
    const res = await fetch('./twin-fixtures/manifest.json');
    if (!res.ok) throw Error('Cached Twin fixtures are unavailable in this public build (HTTP ' + res.status + '). Live generation runs locally only.');
    publicTwinManifest = await res.json();
  }
  const examples = publicTwinManifest.examples || [];
  const key = normTwinQuery(query);
  const entry = examples.find((e) => normTwinQuery(e.query) === key);
  if (!entry) {
    const available = examples.map((e) => e.query).join(' · ');
    throw Error(available ? 'This public demo replays reviewed cached examples only: ' + available + '. Live Digital Twin generation runs locally, not on static hosting.' : 'No cached Twin examples are included in this public build. Live Digital Twin generation runs locally only.');
  }
  const res = await fetch('./twin-fixtures/' + encodeURIComponent(entry.file));
  if (!res.ok) throw Error('Cached fixture for "' + entry.query + '" is missing (HTTP ' + res.status + ').');
  const data = await res.json();
  return { data: { ...data, cached: true, metrics: {} } };
}
async function runClonePipeline() {
  const query = clonePrompt.value.trim();
  if (!query) { setStatus('clone-status', 'Describe a workflow or business first. Try one of the examples.'); clonePrompt.focus(); return; }
  if (cloneRunBtn.disabled) return;
  cloneRunBtn.disabled = true;
  cloneNext.hidden = true;
  cloneWalk = null;
  cloneResults.replaceChildren();
  setStatus('clone-status', 'Loading reviewed cached example…');
  try {
    const { data } = await loadPublicTwin(query);
    renderCloneResults(data);
    const passed = (data.workflows || []).filter((w) => w.valid).length;
    const m = data.metrics || {};
    const cost = typeof m.deepseekCostUsd === 'number' ? ` · DeepSeek $${m.deepseekCostUsd.toFixed(5)}` : '';
    const rejected = data.failures?.length ? ` ${data.failures.length} did not pass and were withheld.` : '';
    setStatus('clone-status', `${data.workflows?.length || 0} workflows ready · ${passed} passed depth and replay gates${cost}${data.cached ? ' · cached' : ''}. Each opens a fresh session.${rejected}`);
  } catch (e) {
    setStatus('clone-status', e.message + ' — your prompt is preserved.');
  } finally { cloneRunBtn.disabled = false; }
}
cloneRunBtn.addEventListener('click', runClonePipeline);
document.getElementById('biz-examples')?.addEventListener('click', (e) => {
  const b = e.target.closest('[data-biz-example]');
  if (!b || cloneRunBtn.disabled) return;
  clonePrompt.value = b.dataset.bizExample;
  runClonePipeline();
});

const flagshipGuide = document.getElementById('flagship-guide');
const flagshipIssue = document.getElementById('flagship-issue');
function getFlagshipIssue(state) {
  return state?.workbench?.caseId === 'PERF-184' && state.pages.find(page => page.workbenchView === 'investigation');
}
function updateFlagshipGuide(state) {
  const issue = getFlagshipIssue(state);
  flagshipGuide.hidden = !issue;
  if (!issue) return;
  const front = state.windows.at(-1);
  const onIssue = front?.pane === issue.url && !front.minimized;
  flagshipIssue.hidden = onIssue;
  setStatus('flagship-cue', onIssue
    ? 'Review the incident and release criteria here, then return to Performance Lab to compare frame captures.'
    : 'Start with Issue PERF-184 to review the QA report and release criteria, then inspect the frame captures.');
}
flagshipIssue.addEventListener('click', () => {
  const os = frame.contentWindow?.pseudoOS;
  const issue = getFlagshipIssue(os?.getState());
  if (issue) {
    const front = os.getState().windows.at(-1);
    os.dispatch(front?.app === 'browser' && !front.minimized
      ? { type:'browse', id:front.id, url:issue.url }
      : { type:'open', app:'browser', pane:issue.url, mode:'max' });
    frame.focus();
  }
});
document.getElementById('focus-exit').addEventListener('click', () => {
  document.body.classList.remove('focus');
  flagshipGuide.hidden = true;
  selectPanel('biz');
});
document.getElementById('flagship-open').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    throw Error('The authored workbench fixture is not included in this public static demo.');
    const os = frame.contentWindow?.pseudoOS || await openOs();
    watchOs(os);
    lastCheckpoint = os.snapshot();
    lastCheckpointOs = lastCheckpoint.os;
    updateUndo();
    os.stop?.();
    os.load(structuredClone(data));
    cloneWalk = null;
    cloneNext.hidden = true;
    activeBiz = null;
    workspaceLabelOverride = data.user.company + ' workspace';
    document.body.classList.remove('rail');
    document.body.classList.add('focus');
    showMenu();
    flagshipIssue.focus();
  } catch (e) {
    setStatus('clone-status', 'Could not load workday: ' + e.message);
  } finally { button.disabled = false; }
});
clonePrompt.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) runClonePipeline(); });

/* App Prototyping Store + local app-factory runtime. */
let storeApi = null;
let factoryPkg = null;
let factoryState = null;
let factoryLog = [];
function frEl(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c.nodeType ? c : document.createTextNode(String(c)));
  return node;
}
function layerCanvas(state) {
  const wrap = frEl('div', { style: 'position:relative;width:100%;aspect-ratio:16/9;max-height:240px;border-radius:6px;overflow:hidden;background:#0d151c;border:1px solid #2a3a44' });
  const layers = [...(state.layers || [])];
  const base = frEl('div', { style: 'position:absolute;inset:0;background:linear-gradient(160deg,#f4b183 0%,#d97b6c 35%,#3c5b7c 70%,#16283d 100%)' });
  wrap.append(base);
  const subject = frEl('div', { style: 'position:absolute;left:34%;top:18%;width:32%;height:66%;border-radius:48% 48% 18% 18%;background:linear-gradient(180deg,#2b2f3a,#141821);box-shadow:0 18px 40px #0008' });
  const horizon = frEl('div', { style: 'position:absolute;left:0;right:0;bottom:0;height:28%;background:linear-gradient(180deg,#1b2c40cc,#0b1420)' });
  wrap.append(horizon);
  for (const layer of layers) {
    if (!layer.visible) continue;
    const name = (layer.name || '').toLowerCase();
    if (name.includes('background')) continue;
    if (name.includes('subject') || name.includes('cutout')) {
      subject.style.opacity = String(layer.opacity);
      subject.style.display = 'block';
      wrap.append(subject);
    } else if (name.includes('grade') || name.includes('colour') || name.includes('color')) {
      const grade = frEl('div', { style: `position:absolute;inset:0;background:linear-gradient(135deg,#0f766e,#f59e0b);mix-blend-mode:${layer.blend || 'soft-light'};opacity:${layer.opacity}` });
      wrap.append(grade);
    } else if (name.includes('type') || name.includes('headline') || name.includes('text')) {
      wrap.append(frEl('div', { style: `position:absolute;left:6%;bottom:8%;color:#fff;font-weight:800;font-size:clamp(12px,2.2vw,24px);text-shadow:0 2px 12px #000a;opacity:${layer.opacity}`, text: 'Summer Harbour' }));
    } else {
      wrap.append(frEl('div', { style: `position:absolute;inset:0;background:#ffffff;opacity:${layer.opacity * 0.08}` }));
    }
  }
  const label = frEl('div', { style: 'position:absolute;top:6px;left:8px;font-size:9px;color:#ffffffcc;background:#0008;padding:2px 5px;border-radius:4px', text: layers.filter((l) => l.visible).length + ' visible layers · canvas preview' });
  wrap.append(label);
  return wrap;
}
function factoryApply(action, note) {
  if (!factoryPkg || !factoryState) return;
  try {
    factoryState = applyAppAction(factoryState, action);
    if (note) factoryLog.unshift(note);
    factoryLog = factoryLog.slice(0, 8);
    renderFactoryRuntime();
  } catch (e) {
    factoryLog.unshift('Error: ' + e.message); renderFactoryRuntime();
  }
}
function factoryActionButton(a) {
  return frEl('button', { type: 'button', text: a.label || a.id, onclick: () => factoryApply(a, 'Applied: ' + (a.label || a.id)) });
}
function orderCanvas(root, meta) {
  const el = frEl;
  const [trigger, rule, alert, archive] = factoryState.nodes;
  const last = factoryState.runs.at(-1);
  const field = (title, value) => el('input', {type:'number', min:0, step:'any', required:'', value, 'aria-label':title});
  const amount = field('Order amount', factoryState.context.amount);
  const threshold = field('Notify above', rule.config.value);
  const result = el('div', {class:'oc-result', role:'status'});
  const graph = el('div', {class:'oc-graph'});
  const banner = el('strong');
  const wires = el('div', {class:'oc-wires','aria-hidden':'true'});
  wires.innerHTML = `<svg viewBox="0 0 1000 500" preserveAspectRatio="none" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="3"><path d="M250 250H365"/><path d="M595 250C670 250 620 115 735 115"/><path d="M595 250C670 250 620 385 735 385"/></svg>`;
  graph.append(wires);
  const cards = factoryState.nodes.map((node,i) => {
    const card = el('div',{class:'oc-card'},el('span',{text:['⚡  WEBHOOK','⑂  CONDITION','↗  NOTIFICATION','▦  SPREADSHEET'][i]}),el('b',{text:node.label}),el('code'));
    graph.append(card);
    return card;
  });
  graph.append(el('span',{class:'oc-yes',text:'YES'}),el('span',{class:'oc-no',text:'NO'}));
  function draw(run) {
    const values = [`POST ${trigger.config.path}  ·  $${amount.value}`, `amount > $${threshold.value}`, alert.config.channel, archive.config.sheet];
    cards.forEach((card,i) => {
      card.lastChild.textContent = values[i];
      card.classList.toggle('visited', !!run?.path.includes(factoryState.nodes[i].id));
    });
    [...wires.querySelectorAll('path')].forEach((path,i) => path.classList.toggle('visited', !!run?.edges.includes(['e1','e2','e3'][i])));
    banner.textContent = run ? `Run ${factoryState.runs.length} · ${run.ok ? 'Completed' : 'Stopped'}` : 'Ready to test';
    result.replaceChildren(...(run ? run.path.map((id,i) => el('div',{},el('strong',{text:`0${i+1}  ${factoryState.nodes.find(n=>n.id===id).label}`}),el('code',{text:values[factoryState.nodes.findIndex(n=>n.id===id)]}))) : [el('div',{text:'Run a sample order to see which branch executes. Change either value to try the other route.'})]));
  }
  const form = el('form',{class:'oc-controls',onsubmit:e=>{
    e.preventDefault();
    const condition = {field:'amount',op:'>',value:threshold.valueAsNumber};
    let next = applyAppAction(factoryState,{type:'setNodeConfig',nodeId:rule.id,config:condition});
    next.context.amount = amount.valueAsNumber;
    for (const id of ['wire-vip','wire-archive']) {
      const action = factoryPkg.actions.find(a=>a.id===id);
      if (!next.edges.some(edge=>edge.id===action.edgeId)) next = applyAppAction(next,action);
    }
    next = applyAppAction(next,{type:'setEdgeWhen',edgeId:'e2',when:condition});
    factoryState = applyAppAction(next,{type:'runFlow'});
    draw(factoryState.runs.at(-1));
  }},el('label',{},'Order amount ($)',amount),el('label',{},'Notify above ($)',threshold),el('button',{type:'submit',text:'▶  Test run flow'}),el('button',{type:'button',text:'Reset',onclick:()=>{factoryState=structuredClone(factoryPkg.state);renderFactoryRuntime();}}));
  form.addEventListener('input',()=>draw(null));
  root.append(el('style',{text:`
    #fr-body:has(.oc-graph){flex:1;display:flex;flex-direction:column;padding:0;gap:0;background:#151923;font-size:14px;overflow:auto}
    .oc-bar,.oc-controls,.oc-result{display:flex;gap:16px;align-items:center;flex-wrap:wrap}.oc-bar{padding:18px 24px;justify-content:space-between;background:#1d2230;border-bottom:1px solid #343b4e}.oc-bar b{font-size:19px}.oc-bar small,.oc-controls label{display:block;color:#b2bdd2;font-size:12px}.oc-controls input{display:block;width:116px;padding:7px;background:#111622;color:white;border:1px solid #47526a;border-radius:6px;font-size:15px}.oc-controls button{width:auto;padding:10px 16px;margin-top:15px;background:#353f56;color:white}.oc-controls button[type=submit]{background:#fb8067;color:#251514}
    .oc-graph{position:relative;flex:1;min-height:370px;min-width:710px;background:radial-gradient(#384057 1px,transparent 1px) center/20px 20px;color:#77849e}.oc-wires{position:absolute;inset:0}.oc-wires .visited{stroke:#5de7ac;stroke-dasharray:10 4;animation:oc-route 1s linear infinite}@keyframes oc-route{to{stroke-dashoffset:-28}}
    .oc-card{position:absolute;transform:translate(-50%,-50%);width:23%;left:13.5%;top:50%;display:grid;gap:10px;box-sizing:border-box;padding:clamp(10px,1.2vw,24px);border:2px solid #46516a;background:#22293a;color:#fff;border-radius:14px;box-shadow:0 8px 22px #0004;font-size:clamp(13px,1vw,21px)}.oc-card span,.oc-yes,.oc-no{font:700 11px system-ui;letter-spacing:1px;color:#ffab88}.oc-card:nth-child(3){left:48%}.oc-card:nth-child(3) span{color:#c8a6ff}.oc-card:nth-child(4),.oc-card:nth-child(5){left:85%;top:23%}.oc-card:nth-child(5){top:77%}.oc-card:nth-child(4) span{color:#9ccfff}.oc-card:nth-child(5) span{color:#84e5be}.oc-card.visited{border-color:#5de7ac;background:#173537}.oc-card.visited span:before{content:'✓ ';color:#5de7ac}.oc-yes,.oc-no{position:absolute;left:64%;top:19%;color:#98edc1}.oc-no{top:79%;color:#bbc6df}.oc-card code,.oc-result code{display:block;color:#bccbe0;font-size:clamp(11px,.8vw,16px);overflow-wrap:anywhere}
    .oc-output{padding:18px 24px;background:#1d2230;border-top:1px solid #343b4e}.oc-output>strong{color:#79e8bb}.oc-result{margin-top:10px}.oc-result>div{flex:1;padding:12px;background:#141925;border-radius:7px}.oc-result code{margin-top:6px}`}),
    el('div',{class:'oc-bar'},el('div',{},el('b',{text:'Order routing'}),el('small',{text:'Local simulation · no messages sent or rows written'})),form),graph,el('div',{class:'oc-output'},banner,result),meta);
  draw(last);
}
function renderFactoryRuntime() {
  const root = factoryRuntime.querySelector('#fr-body');
  if (!root || !factoryPkg || !factoryState) return;
  factoryRuntime.querySelector('#fr-name').textContent = factoryPkg.app.name + ' · ' + factoryPkg.app.archetype;
  root.replaceChildren();
  const meta = frEl('details', { class: 'fr-panel' },
    frEl('summary', { text: 'How this app was planned · ' + (factoryPkg.plan?.capabilities || []).length + ' capabilities' }),
    frEl('div', { text: 'Prompt: ' + (factoryPkg.plan?.prompt || '') }),
    frEl('div', { class: 'fr-row' }, frEl('b', { text: 'Capabilities' }), ...(factoryPkg.plan?.capabilities || []).map((c) => frEl('span', { class: 'fr-edge', text: c }))),
    frEl('div', { class: 'fr-edge', text: (factoryPkg.plan?.research || []).join(' ') })
  );
  if (factoryState.type === 'flow' && factoryState.nodes.map(n=>n.id).join() === 'trigger-order,check-amount,notify-vip,archive') return orderCanvas(root, meta);
  root.append(meta);
  const stage = frEl('div', { class: 'fr-panel' });
  if (factoryState.type === 'timeline') {
    stage.append(frEl('b', { text: `Timeline · ${factoryState.fps} fps · ${factoryState.duration}s · playhead ${factoryState.playhead}s` }));
    const ruler = frEl('div', { style: 'display:flex;justify-content:space-between;font-size:9px;color:#9fc6ba;padding-left:0' });
    for (let sec = 0; sec <= factoryState.duration; sec += 4) ruler.append(frEl('span', { text: sec + 's' }));
    stage.append(ruler);
    const tracks = frEl('div', { class: 'fr-tracks' });
    for (const tr of factoryState.tracks) {
      const row = frEl('div', { class: 'fr-track', title: tr.name });
      row.append(frEl('span', { style: 'position:absolute;left:4px;top:11px;font-size:9px;color:#9fc6ba;z-index:2;max-width:74px;overflow:hidden;white-space:nowrap', text: tr.name }));
      for (const clip of tr.clips) {
        const left = (clip.start / factoryState.duration) * 100;
        const width = Math.max(4, (clip.duration / factoryState.duration) * 100);
        row.append(frEl('div', { class: 'fr-clip', title: `${clip.label} · ${clip.start}s–${clip.start + clip.duration}s`, style: `left:${left}%;width:${width}%`, text: clip.label }));
      }
      row.append(frEl('div', { class: 'fr-playhead', style: `left:${(factoryState.playhead / factoryState.duration) * 100}%` }));
      tracks.append(row);
    }
    stage.append(tracks);
    stage.append(frEl('input', { type: 'range', min: '0', max: String(factoryState.duration), step: '1', value: String(factoryState.playhead), 'aria-label': 'Scrub timeline playhead', oninput: (e) => factoryApply({ type: 'setPlayhead', time: Number(e.target.value) }, `Scrubbed playhead to ${Number(e.target.value)}s`) }));
    const actions = frEl('div', { class: 'fr-actions' }, ...factoryPkg.actions.map(factoryActionButton));
    actions.append(frEl('button', { type: 'button', text: 'Reset', onclick: () => { factoryState = structuredClone(factoryPkg.state); factoryLog = ['Reset to package baseline']; renderFactoryRuntime(); } }));
    actions.append(frEl('button', { type: 'button', text: 'Replay package', onclick: () => { const r = replayApp(factoryPkg); factoryState = r.state; factoryLog = r.steps.map((s, i) => `${i + 1}. ${s.label}`); renderFactoryRuntime(); } }));
    stage.append(actions);
  } else if (factoryState.type === 'layers') {
    stage.append(frEl('b', { text: `${factoryState.width} × ${factoryState.height} · ${factoryState.layers.length} layers` }));
    stage.append(layerCanvas(factoryState));
    const list = frEl('div', { class: 'fr-layers' });
    [...factoryState.layers].reverse().forEach((layer) => {
      const idx = factoryState.layers.findIndex((l) => l.id === layer.id);
      const row = frEl('div', { class: 'fr-layer' },
        frEl('span', { style: 'min-width:92px', text: layer.name }),
        frEl('button', { type: 'button', text: layer.visible ? 'Visible' : 'Hidden', onclick: () => factoryApply({ type: 'setLayerVisible', layerId: layer.id, visible: !layer.visible }, `Toggled ${layer.name} visibility`) }),
        frEl('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(layer.opacity), 'aria-label': layer.name + ' opacity', oninput: (e) => factoryApply({ type: 'setLayerOpacity', layerId: layer.id, opacity: Number(e.target.value) }, `Set ${layer.name} opacity ${Number(e.target.value).toFixed(2)}`) }),
        frEl('span', { text: Number(layer.opacity).toFixed(2) }),
        frEl('span', { class: 'fr-edge', text: layer.blend }),
        frEl('button', { type: 'button', text: '↑', title: 'Move up', disabled: idx === factoryState.layers.length - 1 ? '' : null, onclick: () => factoryApply({ type: 'reorderLayer', layerId: layer.id, toIndex: idx + 1 }, `Raised ${layer.name}`) }),
        frEl('button', { type: 'button', text: '↓', title: 'Move down', disabled: idx === 0 ? '' : null, onclick: () => factoryApply({ type: 'reorderLayer', layerId: layer.id, toIndex: idx - 1 }, `Lowered ${layer.name}`) })
      );
      list.append(row);
    });
    stage.append(list);
    const actions = frEl('div', { class: 'fr-actions' }, ...factoryPkg.actions.map(factoryActionButton));
    actions.append(frEl('button', { type: 'button', text: 'Reset', onclick: () => { factoryState = structuredClone(factoryPkg.state); factoryLog = ['Reset to package baseline']; renderFactoryRuntime(); } }));
    actions.append(frEl('button', { type: 'button', text: 'Replay package', onclick: () => { const r = replayApp(factoryPkg); factoryState = r.state; factoryLog = r.steps.map((s, i) => `${i + 1}. ${s.label}`); renderFactoryRuntime(); } }));
    stage.append(actions);
  } else {
    stage.append(frEl('b', { text: `Flow · ${factoryState.nodes.length} nodes · ${factoryState.edges.length} edges · ${factoryState.runs.length} test run(s)` }));
    const graph = frEl('div');
    for (const n of factoryState.nodes) graph.append(frEl('span', { class: 'fr-node', text: `${n.label} [${n.type}]` }));
    stage.append(graph);
    for (const e of factoryState.edges) stage.append(frEl('div', { class: 'fr-edge', text: `${e.from} → ${e.to}${e.when ? ' when ' + JSON.stringify(e.when) : ' (always)'}` }));
    if (factoryState.runs.length) {
      const last = factoryState.runs.at(-1);
      stage.append(frEl('div', { class: 'fr-log', text: 'Last run: ' + last.path.join(' → ') + ' · ok=' + last.ok + ' · context=' + JSON.stringify(last.context) }));
    }
    const actions = frEl('div', { class: 'fr-actions' }, ...factoryPkg.actions.map(factoryActionButton));
    actions.append(frEl('button', { type: 'button', text: 'Reset', onclick: () => { factoryState = structuredClone(factoryPkg.state); factoryLog = ['Reset to package baseline']; renderFactoryRuntime(); } }));
    actions.append(frEl('button', { type: 'button', text: 'Replay package', onclick: () => { const r = replayApp(factoryPkg); factoryState = r.state; factoryLog = r.steps.map((s, i) => `${i + 1}. ${s.label}`); renderFactoryRuntime(); } }));
    stage.append(actions);
  }
  root.append(stage);
  root.append(frEl('div', { class: 'fr-panel' }, frEl('b', { text: 'State log' }), frEl('div', { class: 'fr-log', text: factoryLog.length ? factoryLog.join('\n') : 'No edits yet. Use the actions above or click Reset.' })));
}
const factoryRuntime = document.getElementById('factory-runtime');
const storeSessions = new Map();
const runtimeCSS = [...document.querySelector('style').sheet.cssRules]
  .filter(r => /^(#factory-runtime|#fr-|\.fr-)/.test(r.selectorText || ''))
  .map(r => r.cssText).join('\n');
let storeHost, storeFrame;
function scheduleStoreWindow() {
  cancelAnimationFrame(storeFrame);
  storeFrame = requestAnimationFrame(syncStoreWindow);
}
function syncStoreWindow() {
  const browser = liveState?.windows.findLast(w => w.app === 'browser' && w.pane?.startsWith('store.local/'));
  const session = browser && storeSessions.get(browser.pane);
  const page = session && frame.contentDocument?.querySelector(`[data-window="${CSS.escape(String(browser.id))}"] .web-page`);
  if (page && storeHost?.parentNode === page && factoryPkg === session.pkg) return;
  if (storeHost) {
    storeHost.parentElement?.classList.remove('studio-installed');
    storeHost.remove();
    storeHost = null;
  }
  if (factoryPkg) Object.assign(storeSessions.get(factoryPageUrl(factoryPkg)), {state:factoryState, log:factoryLog});
  if (!page) return;
  factoryPkg = session.pkg;
  factoryState = session.state;
  factoryLog = session.log;
  const doc = page.ownerDocument;
  if (!doc.getElementById('studio-store-style')) {
    const style = doc.createElement('style');
    style.id = 'studio-store-style';
    style.textContent = '.web-page.studio-installed{padding:0!important;overflow:hidden!important;position:relative}.studio-installed>:not(.store-host){display:none!important}.store-host{position:absolute;inset:0}';
    doc.head.append(style);
  }
  page.classList.add('studio-installed');
  storeHost = doc.createElement('div');
  storeHost.className = 'store-host';
  page.append(storeHost);
  const shadow = storeHost.attachShadow({mode:'open'});
  shadow.append(frEl('style',{text:runtimeCSS + `
    *{box-sizing:border-box}#factory-runtime{inset:0;max-height:none;border:0;border-radius:0;box-shadow:none}
    button{font:inherit;cursor:pointer;color:#efffff;background:#17695f;border:0;border-radius:5px;padding:6px 10px}button:disabled{opacity:.45;cursor:default}summary{cursor:pointer}
    .fr-title{padding:8px 14px}.fr-title .sim{font-size:11px;color:#b4d6d3}#fr-close{background:#324c51}
    #fr-body{flex:1;min-height:0;align-content:start}.fr-track{height:54px}.fr-clip{top:23px;height:26px;font-size:12px}
    .fr-layer{padding:9px}.fr-layer input{accent-color:#51d4ba}.fr-actions button{font-size:13px}
  `}),factoryRuntime);
  factoryRuntime.hidden = false;
  renderFactoryRuntime();
}
factoryRuntime.querySelector('#fr-close').addEventListener('click', () => {
  const w = liveState.windows.findLast(w => w.app === 'browser' && w.pane === factoryPageUrl(factoryPkg));
  if (w) frame.contentWindow.pseudoOS.dispatch({type:'closeTab',id:w.id,index:w.position});
});
function factoryPageUrl(pkg) { return 'store.local/' + pkg.app.id; }
async function installFactoryApp(payload) {
  const pkg = payload?.pkg;
  const check = validateApp(pkg);
  if (!check.ok) return { ok: false, errors: check.errors };
  const current = await captureCurrentState();
  const state = structuredClone(current.state);
  const url = factoryPageUrl(pkg);
  state.pages = (state.pages || []).filter((p) => p.url !== url);
  state.pages.push({ url, title: pkg.app.name, body: 'Installed app from the simulated Microsoft Store · ' + pkg.app.archetype + ' · ' + (pkg.plan?.capabilities || []).join(', ') + '. Use the installed app runtime to edit its state.', display: 'chart' });
  const fileId = 'store-' + pkg.app.id;
  state.files = (state.files || []).filter((f) => f.id !== fileId);
  state.files.push({ id: fileId, name: pkg.app.id + '.json', body: JSON.stringify(pkg, null, 2), folder: 'Documents' });
  state.bookmarks = [...new Set([...(state.bookmarks || []), url])];
  const os = await runState(state, current.os, [{ type: 'open', app: 'browser', pane: url, mode:'max' }]);
  rememberLaunchRun({ start: current.state, steps: [{ type: 'open', app: 'browser', pane: url }], finalState: os.snapshot(), os: current.os, job: '', label: 'Installed ' + pkg.app.name, app: pkg });
  if (factoryPkg && factoryPageUrl(factoryPkg) === url) factoryPkg = null;
  storeSessions.set(url,{pkg:structuredClone(pkg),state:structuredClone(pkg.state),log:['Installed ' + pkg.app.name + ' from PseudoOS Store']});
  scheduleStoreWindow();
  setStatus('app-result', `Installed ${pkg.app.name}: ${pkg.app.archetype} · ${(pkg.plan?.capabilities || []).length} capabilities. Added ${pkg.app.id}.json and page ${url} to PseudoOS; the installed app runtime is open.`);
  return { ok: true, state: os.snapshot() };
}
function reopenFactoryApp(payload) {
  const pkg = payload?.pkg;
  if (!pkg) return;
  const url = factoryPageUrl(pkg);
  const os = frame.contentWindow.pseudoOS;
  if (!os.snapshot().pages.some(p => p.url === url)) return installFactoryApp(payload);
  if (!storeSessions.has(url)) storeSessions.set(url,{pkg,state:structuredClone(pkg.state),log:['Reopened ' + pkg.app.name]});
  os.dispatch({ type:'open', app:'browser', pane:url, mode:'max' });
  scheduleStoreWindow();
  setStatus('app-result', `Reopened ${pkg.app.name} from the Store (state kept in this session).`);
}
function initStore() {
  const root = document.getElementById('store-root');
  if (!root || storeApi) return;
  try {
    storeApi = mountStore(root, {
      onClear: async apps => {
        const urls = new Set(apps.map(a=>factoryPageUrl(a.pkg)));
        const files = new Set(apps.map(a=>'store-'+a.id));
        const {state,os} = await captureCurrentState();
        state.pages = state.pages.filter(p=>!urls.has(p.url));
        state.bookmarks = state.bookmarks.filter(url=>!urls.has(url));
        state.files = state.files.filter(file=>!files.has(file.id));
        for (const w of state.windows.filter(w=>w.app==='browser')) {
          for (const tab of [w,...w.others]) {
            if (urls.has(tab.pane)) tab.pane = '';
            for (const key of ['history','forward']) tab[key] = tab[key].filter(url=>!urls.has(url));
          }
        }
        await runState(state,os,[],false);
        factoryPkg = factoryState = null;
        storeSessions.clear();
        if (lastRun?.app && urls.has(factoryPageUrl(lastRun.app))) lastRun = null;
        scheduleStoreWindow();
        setStatus('app-result','');
      },
      onInstall: installFactoryApp,
      onReopen: reopenFactoryApp,
      onGenerate: (payload) => setStatus('app-result', `Generated ${payload?.pkg?.app?.name || 'app'} (${payload?.pkg?.app?.archetype || '?'}) — review its capabilities, then install it into PseudoOS.`),
    });
  } catch (e) { console.warn('Store mount failed:', e.message); root.textContent = 'Store unavailable: ' + e.message; }
}
document.getElementById('store-categories')?.addEventListener('click', (e) => {
  const b = e.target.closest('[data-store-cat]');
  if (!b) return;
  const prompt = document.getElementById('store-prompt');
  if (prompt) {
    prompt.value = b.dataset.storeCat;
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    prompt.focus();
  }
});
initStore();

/* Product Launch Video: skill + upload + prompt -> playable cinematic timeline. */
let lpCurrent = null;
let lpTimeline = [];
let lpIndex = 0;
let lpPlaying = false;
let lpTimer = null;
function lpSetStatus(text) { const el = document.getElementById('launch-status'); if (el) el.textContent = text; }
function lpRenderState(screen, state) {
  screen.replaceChildren();
  const kicker = frEl('div', { class: 'lp-kicker', text: 'Live app state · ' + (state?.type || 'workspace') });
  screen.append(kicker);
  if (!state) { screen.append(frEl('p', { text: 'State snapshot' })); return; }
  if (state.type === 'timeline') {
    screen.append(frEl('b', { text: `Playhead ${state.playhead}s · ${state.fps} fps · ${state.duration}s` }));
    const tracks = frEl('div', { class: 'lp-state-tracks' });
    for (const tr of state.tracks || []) {
      const row = frEl('div', { class: 'lp-state-track' });
      for (const clip of tr.clips || []) row.append(frEl('div', { class: 'lp-state-clip', style: `left:${(clip.start / state.duration) * 100}%;width:${Math.max(4, (clip.duration / state.duration) * 100)}%`, text: clip.label }));
      tracks.append(row);
    }
    screen.append(tracks);
  } else if (state.type === 'layers') {
    screen.append(layerCanvas(state));
    const rows = frEl('div', { style: 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;margin-top:6px' });
    for (const layer of [...(state.layers || [])].reverse()) {
      rows.append(frEl('div', { class: 'lp-state-layer', style: 'padding:3px 6px;font-size:10px' }, frEl('b', { style: 'min-width:70px;font-size:10px', text: layer.name }), frEl('span', { text: layer.visible ? 'visible' : 'hidden' }), frEl('span', { text: 'opacity ' + Number(layer.opacity).toFixed(2) })));
    }
    screen.append(rows);
  } else if (state.type === 'flow') {
    const graph = frEl('div');
    for (const n of state.nodes || []) graph.append(frEl('span', { class: 'lp-state-node', text: `${n.label} · ${n.type}` }));
    screen.append(graph);
    for (const e of state.edges || []) screen.append(frEl('div', { style: 'font-size:10px;color:#4a6072', text: `${e.from} → ${e.to}${e.when ? ' when ' + JSON.stringify(e.when) : ' (always)'}` }));
    const last = state.runs?.at?.(-1);
    if (last) screen.append(frEl('div', { class: 'lp-state-run', text: 'run: ' + last.path.join(' → ') + ' · ok=' + last.ok }));
  } else {
    screen.append(frEl('pre', { style: 'font-size:10px;white-space:pre-wrap', text: JSON.stringify(state, null, 2).slice(0, 700) }));
  }
}
function lpUpdateScenes() {
  const list = document.getElementById('lp-scenes');
  if (!list) return;
  list.replaceChildren(...lpTimeline.map((sc, i) => frEl('span', { class: i === lpIndex ? 'on' : '', text: `${i + 1}. ${sc.title}` })));
  document.getElementById('lp-scene-label').textContent = lpTimeline.length ? `Scene ${lpIndex + 1} / ${lpTimeline.length}` : '';
  const range = document.getElementById('lp-range');
  range.max = Math.max(0, lpTimeline.length - 1); range.value = lpIndex;
  const total = lpTimeline.reduce((n, sc) => n + (sc.duration || 0), 0);
  document.getElementById('lp-time').textContent = `${lpTimeline.length ? lpIndex + 1 : 0}/${lpTimeline.length} · ${(total / 1000).toFixed(1)}s`;
}
function lpShowScene(i, { animate = true } = {}) {
  if (!lpTimeline.length) return;
  lpIndex = Math.max(0, Math.min(i, lpTimeline.length - 1));
  const sc = lpTimeline[lpIndex];
  const stage = document.getElementById('lp-stage');
  stage.dataset.os = sc.os || 'win11';
  document.getElementById('lp-title').textContent = lpCurrent?.title || 'Launch video';
  document.getElementById('lp-wintitle').replaceChildren(frEl('span', { text: lpCurrent?.appName || lpCurrent?.title || 'App' }), frEl('span', { text: sc.title || 'Scene' }));
  lpRenderState(document.getElementById('lp-screen'), sc.state);
  const cap = document.getElementById('lp-caption');
  cap.textContent = sc.caption || sc.title || '';
  const fx = document.getElementById('lp-fx');
  fx.replaceChildren();
  for (const effect of sc.effects || []) {
    const type = effect?.type || effect;
    if (['glow', 'spotlight', 'pulse', 'blur-in'].includes(type)) fx.append(frEl('div', { class: 'fx-' + type }));
  }
  const world = document.getElementById('lp-world');
  const screen = document.getElementById('lp-screen');
  for (const el of [world, screen, cap, document.getElementById('lp-transition')]) el.getAnimations?.().forEach((a) => a.cancel());
  if (animate) {
    const m = sc.motion || {};
    const from = m.from || { scale: 1, x: 0, y: 0 };
    const to = m.to || { scale: 1.04, x: 0, y: 0 };
    const tf = (p) => `translate(${p.x || 0}%, ${p.y || 0}%) scale(${p.scale || 1})`;
    world.animate([{ transform: tf(from) }, { transform: tf(to) }], { duration: m.duration || 1600, easing: m.easing || 'ease-out', fill: 'forwards' });
    if ((sc.effects || []).some((e) => (e?.type || e) === 'caption-in' || (e?.type || e) === 'type-on')) {
      cap.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 500, easing: 'ease-out', fill: 'both' });
    }
    const trans = sc.transition || { type: 'cut', duration: 0 };
    if (trans.type !== 'cut') {
      const overlay = document.getElementById('lp-transition');
      if (trans.type === 'slide') overlay.animate([{ transform: 'translateX(-100%)', opacity: 1 }, { transform: 'translateX(0)', opacity: 0 }], { duration: trans.duration || 350, easing: 'ease-out' });
      else if (trans.type === 'wipe') overlay.animate([{ clipPath: 'inset(0 100% 0 0)', opacity: 1 }, { clipPath: 'inset(0 0 0 0)', opacity: 0 }], { duration: trans.duration || 350, easing: 'ease-out' });
      else overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: trans.duration || 350, easing: 'ease-out' });
    }
  }
  lpUpdateScenes();
}
function lpStop() {
  lpPlaying = false;
  clearTimeout(lpTimer);
  const btn = document.getElementById('lp-play');
  if (btn) btn.textContent = lpIndex >= lpTimeline.length - 1 ? 'Replay' : 'Play';
}
function lpSchedule() {
  clearTimeout(lpTimer);
  if (!lpPlaying) return;
  const sc = lpTimeline[lpIndex];
  lpTimer = setTimeout(() => {
    if (!lpPlaying) return;
    if (lpIndex < lpTimeline.length - 1) { lpShowScene(lpIndex + 1); lpSchedule(); }
    else lpStop();
  }, Math.max(600, sc?.duration || 2500));
}
function lpPlay() {
  if (!lpTimeline.length) return;
  if (lpIndex >= lpTimeline.length - 1) { lpShowScene(0); }
  lpPlaying = true;
  const btn = document.getElementById('lp-play'); if (btn) btn.textContent = 'Pause';
  lpSchedule();
}
function lpOpen(current) {
  lpCurrent = current;
  lpTimeline = current.timeline || [];
  lpIndex = 0;
  document.getElementById('launch-player').hidden = false;
  lpShowScene(0);
  lpPlay();
}
document.getElementById('lp-close')?.addEventListener('click', () => { lpStop(); document.getElementById('launch-player').hidden = true; });
document.getElementById('lp-prev')?.addEventListener('click', () => { lpShowScene(lpIndex - 1); if (lpPlaying) lpSchedule(); });
document.getElementById('lp-next')?.addEventListener('click', () => { lpShowScene(lpIndex + 1); if (lpPlaying) lpSchedule(); });
document.getElementById('lp-play')?.addEventListener('click', () => { if (lpPlaying) lpStop(); else lpPlay(); });
document.getElementById('lp-range')?.addEventListener('input', (e) => { lpShowScene(Number(e.target.value) || 0); if (lpPlaying) lpSchedule(); });
document.getElementById('lp-export')?.addEventListener('click', () => {
  if (!lpCurrent) return;
  const blob = new Blob([JSON.stringify(lpCurrent, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'launch-timeline.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
function lpBuildStudio() {
  const root = document.getElementById('launch-studio-root');
  if (!root) return;
  const skillRow = frEl('div', { class: 'row wrap' },
    frEl('button', { id: 'launch-copy-skill', type: 'button', text: 'Copy capture skill' }),
    frEl('a', { href: './launch-skill.md', download: 'launch-skill.md', style: 'align-self:center;color:#9fc6ba', text: 'Download skill .md' }),
    frEl('label', { style: 'flex:1;min-width:150px', text: 'Upload captured zip / launch.json' })
  );
  const file = frEl('input', { id: 'launch-skill-file', type: 'file', accept: '.zip,.json,application/json,application/zip' });
  const prompt = frEl('textarea', { id: 'launch-prompt', rows: '2', placeholder: 'make a photoshop launch video' });
  prompt.value = '';
  const promptBox = frEl('div', { style: 'display:grid;gap:4px' }, frEl('label', { text: 'Or prompt a launch video' }), prompt,
    frEl('div', { class: 'row wrap' },
      frEl('button', { id: 'launch-generate', type: 'button', text: 'Generate launch scene' }),
      frEl('button', { class: 'secondary', type: 'button', text: 'make a photoshop launch video', onclick: () => { prompt.value = 'make a photoshop launch video'; document.getElementById('launch-generate').click(); } }),
      frEl('button', { class: 'secondary', type: 'button', text: 'a video editor launch', onclick: () => { prompt.value = 'a video editor launch'; document.getElementById('launch-generate').click(); } }),
      frEl('button', { class: 'secondary', type: 'button', text: 'an automation workflow launch', onclick: () => { prompt.value = 'an automation workflow launch'; document.getElementById('launch-generate').click(); } })
    )
  );
  root.append(
    frEl('section', { class: 'card' }, frEl('b', { text: '1 · Capture your software with the skill' }), frEl('p', { class: 'small', text: 'The skill tells your coding agent to write launch.json (real app states + grounded captions) into a stored zip. Upload it here; the manifest becomes a playable OS scene timeline.' }), skillRow, file),
    frEl('section', { class: 'card' }, promptBox),
    frEl('p', { id: 'launch-status', class: 'small', role: 'status' })
  );
  document.getElementById('launch-copy-skill').addEventListener('click', async () => {
    try {
      const res = await fetch('./launch-skill.md'); if (!res.ok) throw Error('HTTP ' + res.status);
      const text = await res.text();
      await navigator.clipboard.writeText(text);
      lpSetStatus('Copied the launch capture skill (' + text.length + ' chars) to the clipboard. Paste it into your coding agent.');
    } catch (e) { lpSetStatus('Could not copy skill automatically: ' + e.message + ' Use Download skill .md instead.'); }
  });
  document.getElementById('launch-generate').addEventListener('click', () => {
    const text = document.getElementById('launch-prompt').value.trim();
    if (!text) { lpSetStatus('Enter a prompt such as "make a photoshop launch video".'); return; }
    try {
      const plan = createLaunchPlan(text);
      const check = validateTimeline(plan.timeline);
      if (!check.ok) throw Error(check.errors.join(' '));
      lpOpen({ title: plan.title, appName: plan.app.name, timeline: plan.timeline, pkg: plan.pkg, prompt: text });
      lpSetStatus(`Generated ${plan.timeline.length} scenes · ${(plan.duration / 1000).toFixed(1)}s for ${plan.app.name} (${plan.app.archetype}). Playable launch scene opened.`);
    } catch (e) { lpSetStatus('Launch generation failed: ' + e.message); }
  });
  document.getElementById('launch-skill-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      let input;
      if (/\.json$/i.test(f.name)) input = await f.text();
      else input = new Uint8Array(await f.arrayBuffer());
      const result = parseSkillPackage(input);
      if (!result.ok) { lpSetStatus('Skill package rejected: ' + result.errors.join(' ')); return; }
      lpOpen({ title: result.manifest.title, appName: result.manifest.app?.name || result.manifest.title, timeline: result.timeline, manifest: result.manifest, files: result.files });
      lpSetStatus(`Loaded ${result.manifestFile || 'launch.json'} · ${result.files.length} file(s) · ${result.timeline.length} playable scenes.`);
    } catch (err) { lpSetStatus('Could not read skill package: ' + err.message); }
  });
}
lpBuildStudio();

/* AI Agent Playground: three visible prompts, stepwise real engine actions. */
let apBusy = false;
let apPaused = false;
let apStop = false;
let apResume = null;
const apWait = (ms) => new Promise((r) => setTimeout(r, ms));
function apPauseWait() {
  if (!apPaused) return Promise.resolve();
  return new Promise((r) => { apResume = r; });
}
async function apEnsureWorkspace() {
  const os = frame.contentWindow?.pseudoOS;
  if (!os) throw Error('PseudoOS is not ready.');
  if (os.snapshot().files?.some((f) => f.art && !f.trashed)) return os;
  const state = spokeState({ jobsPage: true });
  const names = ['Harbour at dawn.jpg', 'Valley walk.jpg', 'Dawn over the bay.jpg', 'Summit trail.jpg'];
  const arts = ['harbor', 'valley', 'dawn', 'summit'];
  arts.forEach((art, i) => state.files.push({ id: 'photo-' + art, name: names[i], folder: 'Pictures', art, body: '', modified: 'Today', trashed: false }));
  await runState(state, os.snapshot().os || 'win11', [{ type: 'open', app: 'files', pane: 'Pictures' }]);
  return frame.contentWindow.pseudoOS;
}
function apSetStatus(text) { const el = document.getElementById('ap-status'); if (el) el.textContent = text; }
function apRenderTrace(rows) {
  const el = document.getElementById('ap-trace');
  if (!el) return;
  el.replaceChildren(...rows.map((r) => frEl('li', { text: r.effect })));
}
function apRenderChecks(checks, passed, summary) {
  const el = document.getElementById('ap-checks');
  if (!el) return;
  const summaryText = typeof summary === 'string' ? summary : (summary?.message || '');
  el.replaceChildren(
    frEl('div', { class: 'card', style: 'margin-top:6px' }, frEl('b', { text: passed ? '✓ Task verified' : '✕ Checks failed' }), frEl('p', { class: 'small', text: summaryText })),
    ...checks.map((c) => frEl('div', { class: 'small', style: `color:${c.pass ? '#b8e6c1' : '#ffb3a7'};margin:2px 0`, text: `${c.pass ? '✓' : '✗'} ${c.label} — ${c.detail}` }))
  );
}
async function apRunTask(id) {
  if (apBusy) return;
  apBusy = true; apPaused = false; apStop = false; apResume = null;
  const btns = [...document.querySelectorAll('#agent-playground-root [data-agent-run]')];
  btns.forEach((b) => { b.disabled = true; });
  document.getElementById('ap-pause').disabled = false;
  document.getElementById('ap-stop').disabled = false;
  document.getElementById('ap-pause').textContent = 'Pause';
  document.getElementById('ap-trace').replaceChildren();
  document.getElementById('ap-checks').replaceChildren();
  try {
    const os = await apEnsureWorkspace();
    const scenario = agentScenarios.find((s) => s.id === id);
    const startState = os.snapshot();
    const plan = runAgentScenario(id, startState);
    apSetStatus(`Agent working on: “${scenario.prompt}” · ${plan.actions.length} planned action(s) · scripted, not a model.`);
    const rows = [];
    for (let i = 0; i < plan.actions.length; i++) {
      if (apStop) break;
      await apPauseWait();
      if (apStop) break;
      const action = plan.actions[i];
      os.dispatch(action);
      rows.push({ step: i + 1, effect: plan.trace[i]?.effect || action.type });
      apRenderTrace(rows);
      apSetStatus(`Step ${i + 1}/${plan.actions.length}: ${rows.at(-1).effect}`);
      await apWait(260);
    }
    const finalState = os.snapshot();
    if (apStop) {
      apSetStatus(`Stopped after ${rows.length} action(s). State left as-is; Undo run restores the checkpoint.`);
    } else {
      const verify = runAgentScenario(id, finalState);
      apRenderChecks(verify.verification.checks, verify.verification.passed, verify.result.summary);
      apSetStatus(verify.verification.passed ? `Finished: ${plan.actions.length} action(s) dispatched in the live OS; all checks passed.` : 'Finished with failed checks — inspect the state and checks.');
    }
  } catch (e) {
    apSetStatus('Agent run failed: ' + e.message);
  } finally {
    apBusy = false; apPaused = false;
    btns.forEach((b) => { b.disabled = false; });
    document.getElementById('ap-pause').disabled = true;
    document.getElementById('ap-stop').disabled = true;
    document.getElementById('ap-pause').textContent = 'Pause';
  }
}
function apBuild() {
  const root = document.getElementById('agent-playground-root');
  if (!root) return;
  const cards = frEl('div', { style: 'display:grid;gap:5px' });
  for (const sc of agentScenarios) {
    cards.append(frEl('div', { class: 'card', style: 'display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 6px;align-items:center;padding:6px;margin:0' },
      frEl('b', { style: 'grid-column:1/-1;font-size:11px', text: sc.title }),
      frEl('code', { style: 'font-size:10px;white-space:normal;color:#e8f4ef', text: sc.prompt }),
      frEl('button', { type: 'button', 'data-agent-run': sc.id, text: 'Run', style: 'width:auto;padding:4px 8px;font-size:11px', onclick: () => apRunTask(sc.id) })
    ));
  }
  root.append(cards,
    frEl('div', { class: 'row wrap', style: 'margin-top:6px' },
      frEl('button', { id: 'ap-pause', class: 'secondary', type: 'button', text: 'Pause', disabled: '', onclick: () => {
        apPaused = !apPaused;
        document.getElementById('ap-pause').textContent = apPaused ? 'Resume' : 'Pause';
        if (!apPaused && apResume) { const r = apResume; apResume = null; r(); }
      } }),
      frEl('button', { id: 'ap-stop', class: 'secondary', type: 'button', text: 'Stop', disabled: '', onclick: () => { apStop = true; if (apResume) { const r = apResume; apResume = null; r(); } } })
    ),
    frEl('p', { id: 'ap-status', class: 'small', role: 'status' }),
    frEl('div', { id: 'ap-checks' }),
    frEl('ol', { id: 'ap-trace', class: 'steps', style: 'font-size:11px' })
  );
}
apBuild();

/* Employee Onboarding: OpenRefine-inspired niche tool loaded from a skill, with native tutorial highlights. */
let onboardingSkill = null;
let onboardingSession = null;
let onboardingHints = true;
const ONBOARDING_STORAGE = 'pseudoos-studio.onboarding.checkpoint.v1';
function onboardingCreateOS() {
  const lib = frame.contentWindow?.PseudoOS;
  if (!lib?.createOS) throw Error('PseudoOS createOS is not ready yet; wait for the OS and try again.');
  return lib.createOS;
}
function onboardingSetStatus(text) { const el = document.getElementById('onboarding-status'); if (el) el.textContent = text; }
async function syncOnboardingToOS() {
  if (!onboardingSession) return;
  try {
    const os = frame.contentWindow?.pseudoOS;
    const currentOs = os?.snapshot()?.os || 'win11';
    const next = await runState(structuredClone(onboardingSession.snapshot), currentOs, [], false);
    workspaceLabelOverride = 'Harbour Events workspace';
    renderWorkspaceName(next.getState());
  } catch (e) { console.warn('Onboarding OS sync skipped:', e.message); }
}
function renderOnboardingPanel() {
  const root = document.getElementById('onboarding-root');
  const overlay = document.getElementById('onboarding-app');
  if (!root) return;
  root.replaceChildren();
  if (!onboardingSession) {
    root.append(
      frEl('p', { class: 'small', text: 'Load the venue-city-cleanup skill to open an OpenRefine-inspired tool: import a messy CSV, facet the City column, correct variant labels, clear the facet and export a clean handoff.' }),
      frEl('div', { class: 'row wrap' },
        frEl('button', { id: 'ob-start', type: 'button', text: 'Load skill & start tutorial', onclick: () => startOnboardingSkill() }),
        frEl('label', { style: 'flex:1;min-width:150px', text: 'Import another skill JSON' })
      ),
      frEl('input', { id: 'ob-skill-file', type: 'file', accept: '.json,application/json', onchange: (e) => uploadOnboardingSkill(e.target.files?.[0]) }),
      frEl('p', { id: 'onboarding-status', class: 'small', role: 'status' })
    );
    overlay.hidden = true;
    return;
  }
  const current = onboardingSession.stage;
  const stageNames = ['Import CSV', 'Create City facet', 'Filter suspect value', 'Correct visible cells', 'Clear facet', 'Export CSV'];
  root.append(
    frEl('div', { class: 'card' },
      frEl('b', { text: 'Skill: ' + onboardingSkill.id }),
      frEl('div', { class: 'small', text: 'OpenRefine-inspired simulation (not an official integration) · synthetic records · demo verified on import' }),
      frEl('div', { class: 'small', text: `Progress: ${Math.min(current, 6)} / 6 · ${current >= 6 ? 'Complete' : stageNames[current]}` })
    ),
    frEl('div', { class: 'row wrap', style: 'margin-top:6px' },
      frEl('button', { id: 'ob-tutorial', type: 'button', text: onboardingHints ? 'Tutorial highlights: on' : 'Tutorial highlights: off', onclick: () => { onboardingHints = !onboardingHints; document.getElementById('onboarding-app').classList.toggle('no-hints', !onboardingHints); renderOnboardingPanel(); } }),
      frEl('button', { id: 'ob-restart', class: 'secondary', type: 'button', text: 'Restart practice', onclick: () => { const c = onboardingCreateOS(); onboardingSession = applyOnboarding(onboardingSession, { type: 'restart' }, c).session; onboardingSetStatus('Restarted a fresh project; source data reset.'); renderOnboardingPanel(); syncOnboardingToOS(); } }),
      frEl('button', { id: 'ob-save', class: 'secondary', type: 'button', text: 'Save checkpoint', onclick: () => { try { localStorage.setItem(ONBOARDING_STORAGE, JSON.stringify(checkpointOnboarding(onboardingSession))); onboardingSetStatus('Checkpoint saved locally (' + onboardingSession.history.length + ' action(s)).'); } catch (e) { onboardingSetStatus('Checkpoint failed: ' + e.message); } } }),
      frEl('button', { id: 'ob-resume', class: 'secondary', type: 'button', text: 'Resume checkpoint', disabled: localStorage.getItem(ONBOARDING_STORAGE) ? null : '', onclick: () => resumeOnboardingCheckpoint() }),
      frEl('button', { id: 'ob-hints-off', class: 'secondary', type: 'button', text: 'Retry with hints off', onclick: () => { onboardingHints = false; const c = onboardingCreateOS(); onboardingSession = applyOnboarding(onboardingSession, { type: 'restart' }, c).session; onboardingSetStatus('Fresh copy with tutorial highlights off — complete the six steps without cues.'); renderOnboardingPanel(); syncOnboardingToOS(); } }),
      ...(current >= 6 ? [frEl('button', { id: 'ob-handoff', type: 'button', text: 'Draft handoff email in Mail', onclick: () => draftOnboardingHandoff() })] : [])
    ),
    frEl('p', { id: 'onboarding-status', class: 'small', role: 'status', text: onboardingSession.feedback || '' }),
    frEl('ol', { class: 'steps', style: 'font-size:11px' }, ...stageNames.map((n, i) => frEl('li', { class: i === current ? 'on' : '', text: `${i < current ? '✓ ' : ''}${n}` })))
  );
  const body = document.getElementById('oa-body');
  body.innerHTML = renderOnboarding(onboardingSession);
  overlay.classList.toggle('no-hints', !onboardingHints);
  document.getElementById('oa-tutorial').textContent = onboardingHints ? 'Tutorial highlights: on' : 'Tutorial highlights: off';
  overlay.hidden = false;
}
async function draftOnboardingHandoff() {
  try {
    const c = onboardingCreateOS();
    const os = c(onboardingSession.snapshot);
    os.dispatch({ type: 'draft', values: { to: 'scheduling@harbour-events.test', subject: 'Clean venue roster for scheduling', body: 'Hi scheduling team,\n\nThe venue roster is cleaned: every City label is normalized to the reference spelling, venue IDs and names are unchanged, and all rows are included. The CSV is attached.\n\nThanks,\nVenue data assistant', attachments: ['f07-export'] } });
    os.dispatch({ type: 'open', app: 'mail', pane: 'Compose' });
    onboardingSession = { ...onboardingSession, snapshot: os.snapshot() };
    await syncOnboardingToOS();
    renderOnboardingPanel();
    document.getElementById('onboarding-app').hidden = true;
    onboardingSetStatus('Handoff draft ready in PseudoOS Mail Compose: scheduling@harbour-events.test · attachment venues-clean.csv · not sent.');
  } catch (e) { onboardingSetStatus('Could not draft handoff: ' + e.message); }
}
async function startOnboardingSkill() {
  try {
    const c = onboardingCreateOS();
    let text;
    if (!onboardingSkill) {
      const res = await fetch('./onboarding-example.json');
      if (!res.ok) throw Error('Could not load onboarding-example.json (HTTP ' + res.status + ')');
      text = await res.text();
      const imported = importOnboardingSkill(text, c);
      onboardingSkill = imported.skill;
      onboardingSession = imported.session;
      onboardingSetStatus('Loaded skill ' + onboardingSkill.id + ': demo replay verified, 6 steps ready.');
    } else {
      onboardingSession = applyOnboarding(onboardingSession, { type: 'restart' }, c).session;
      onboardingSetStatus('Practice restarted.');
    }
    renderOnboardingPanel();
    syncOnboardingToOS();
  } catch (e) {
    onboardingSetStatus('Could not start onboarding: ' + e.message);
  }
}
async function uploadOnboardingSkill(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const c = onboardingCreateOS();
    const imported = importOnboardingSkill(text, c);
    onboardingSkill = imported.skill;
    onboardingSession = imported.session;
    onboardingSetStatus(`Imported skill ${onboardingSkill.id}; demo produced expected CSV (${imported.skill.rows.length} rows).`);
    renderOnboardingPanel();
    syncOnboardingToOS();
  } catch (e) { onboardingSetStatus('Skill rejected: ' + e.message); }
}
function resumeOnboardingCheckpoint() {
  try {
    const raw = localStorage.getItem(ONBOARDING_STORAGE);
    if (!raw) { onboardingSetStatus('No saved checkpoint found.'); return; }
    const c = onboardingCreateOS();
    onboardingSession = resumeOnboarding(onboardingSkill, JSON.parse(raw), c);
    onboardingSetStatus(`Resumed checkpoint at step ${Math.min(onboardingSession.stage + 1, 6)} with ${onboardingSession.history.length} verified action(s).`);
    renderOnboardingPanel();
    syncOnboardingToOS();
  } catch (e) { onboardingSetStatus('Resume failed: ' + e.message); }
}
document.getElementById('oa-body')?.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!onboardingSession) return;
  try {
    const form = e.target.closest('[data-onboarding-form]') || e.target;
    const intent = Object.fromEntries(new FormData(form).entries());
    const c = onboardingCreateOS();
    const result = applyOnboarding(onboardingSession, intent, c);
    if (!result.actions.length) {
      onboardingSession = result.session;
      renderOnboardingPanel();
      onboardingSetStatus(result.session.feedback);
      return;
    }
    onboardingSession = result.session;
    renderOnboardingPanel();
    onboardingSetStatus(onboardingSession.feedback);
    if (onboardingSession.stage >= 6) syncOnboardingToOS();
  } catch (err) { onboardingSetStatus('Action failed: ' + err.message); }
});
document.getElementById('oa-tutorial')?.addEventListener('click', () => {
  onboardingHints = !onboardingHints;
  document.getElementById('onboarding-app').classList.toggle('no-hints', !onboardingHints);
  renderOnboardingPanel();
});
document.getElementById('oa-close')?.addEventListener('click', () => {
  document.getElementById('onboarding-app').hidden = true;
  if (onboardingSession) syncOnboardingToOS();
});
renderOnboardingPanel();

document.getElementById('os-script-run')?.addEventListener('click', async () => {
  const status = document.getElementById('os-script-status');
  try {
    const os = frame.contentWindow?.pseudoOS;
    if (!os) throw Error('PseudoOS is not ready.');
    const code = document.getElementById('os-script').value;
    const fn = new Function('os', 'return (async () => {\n' + code + '\n})()');
    const result = await fn(os);
    status.textContent = 'Script OK · ' + JSON.stringify(result);
  } catch (e) { status.textContent = 'Script error: ' + e.message; }
});

/* Initial state: open Business Digital Twin over a live Spoke workspace. */
document.getElementById('demo-90').addEventListener('click', () => {
  selectPanel('biz');
  document.getElementById('clone-prompt')?.focus();
});
async function loadInitialWorkspace() {
  try {
    for (let i = 0; i < 100 && !frame.contentWindow?.pseudoOS; i++) await sleep(100);
    const os = frame.contentWindow?.pseudoOS;
    if (!os) throw Error('PseudoOS is not ready.');
    watchOs(os);
    await runState(spokeState(), 'win11', [{ type: 'open', app: 'tasks' }, { type: 'open', app: 'mail' }], false);
    workspaceLabelOverride = null;
    renderWorkspaceName(os.getState());
    showMenu();
    document.body.classList.remove('rail');
  } catch (e) {
    console.warn('Initial workspace load failed:', e.message);
    bizSpoke();
  }
}
loadInitialWorkspace();
