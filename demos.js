// Shared fictional Spoke workspace used by the eight Studio sidebar demos.
// Everything here is simulated; no real customer data or external actions.
export const SPOKE = {
  name: 'Spoke',
  summary: 'Neighbourhood bike repair shop · fictional example',
  policy: 'Spoke quote policy\n\nQuotes over £100 need a second review before the customer receives them.\nCollection changes are recorded in the job note and confirmed with the customer.\nAll emails stay as drafts until a person reviews them.',
};

export function jobsCsv({ quote = 145, status = 'New', note = '', secondQuote = 165, secondStatus = 'New' } = {}) {
  return [
    'Job,Customer,Service,Quote,Status,Collection,Note',
    `J-104,Maya Chen,Brake repair,${quote},${status},2026-12-18,${note}`,
    `J-105,Sam Patel,Wheel repair,${secondQuote},${secondStatus},2026-12-19,`,
  ].join('\n');
}

export function spokeState(opts = {}) {
  const {
    quiet = false,
    quote = 145,
    status = 'New',
    note = '',
    secondQuote = 165,
    secondStatus = 'New',
    welcome = false,
    jobsPage = false,
    mobile = false,
  } = opts;
  const state = {
    user: { name: 'Alex Morgan', role: 'Service adviser', company: 'Spoke', email: 'alex@spoke.test' },
    date: '2026-12-15',
    time: '09:10',
    settings: { quiet },
    files: [
      { id: 'policy', name: 'Quote policy.md', body: SPOKE.policy },
      { id: 'jobs', name: 'Jobs.csv', body: jobsCsv({ quote, status, note, secondQuote, secondStatus }) },
    ],
    mail: [
      {
        id: 'maya',
        from: 'Maya Chen',
        to: 'service@spoke.test',
        subject: 'J-104 · Brake repair',
        body: 'Hi Spoke, my brakes are squealing. Can you quote a brake repair for Friday collection?',
        time: '09:02',
        folder: 'Inbox',
      },
      {
        id: 'sam',
        from: 'Sam Patel',
        to: 'service@spoke.test',
        subject: 'J-105 · Wheel repair',
        body: 'Hello, can you look at a wobbly front wheel? Saturday would suit me.',
        time: '09:05',
        folder: 'Inbox',
      },
    ],
    contacts: [
      { name: 'Maya Chen', role: 'Customer', email: 'maya@example.test' },
      { name: 'Sam Patel', role: 'Customer', email: 'sam@example.test' },
      { name: 'Spoke manager', role: 'Manager', email: 'manager@spoke.test' },
    ],
    tasks: [
      { id: 'J-104', title: 'J-104 · Maya Chen · Brake repair · £' + quote, group: 'Jobs', due: '2026-12-18', file: 'jobs' },
      { id: 'J-105', title: 'J-105 · Sam Patel · Wheel repair · £' + secondQuote, group: 'Jobs', due: '2026-12-19', file: 'jobs' },
    ],
    events: [{ id: 'collection104', title: 'J-104 · Maya collection', date: '2026-12-18', time: '10:00', location: 'Spoke workshop' }],
  };
  if (welcome) {
    state.mail.unshift({
      id: 'welcome',
      from: 'Spoke manager',
      to: 'alex@spoke.test',
      subject: 'Welcome to Spoke',
      body: 'Find the quote policy, review J-104, and draft a customer update. Ask for help if you need it.',
      time: '08:55',
      folder: 'Inbox',
    });
  }
  if (jobsPage) {
    state.pages = [{ url: 'spoke.local/jobs', title: 'Spoke Jobs', body: 'Repair queue', file: 'jobs', display: 'board' }];
  }
  if (!mobile) {
    state.windows = [
      { app: 'tasks', x: 2, y: 4, w: 470, h: 530 },
      { app: 'mail', x: 52, y: 8, w: 470, h: 510 },
    ];
  }
  return state;
}

export function reviewSteps({ job = 'J-104', row = 2, quote = 145, collection = 'Collect Friday', threshold = 100, draft = true } = {}) {
  const needsReview = Number(quote) > Number(threshold);
  const status = needsReview ? 'In review' : 'Quote ready';
  const steps = [
    { type: 'open', app: 'tasks' },
    { type: 'open', app: 'editor', selected: 'jobs' },
    { type: 'cell', id: 'jobs', address: 'E' + row, value: status },
    { type: 'cell', id: 'jobs', address: 'G' + row, value: collection },
  ];
  if (needsReview) steps.push({ type: 'task', task: { id: 'review-' + job, title: 'Second review · ' + job, group: 'Jobs', file: 'jobs' } });
  if (draft) {
    steps.push(
      { type: 'open', app: 'mail' },
      {
        type: 'draft',
        values: {
          to: job === 'J-104' ? 'maya@example.test' : 'sam@example.test',
          subject: job + ' · quote update',
          body: needsReview
            ? 'Thanks — your £' + quote + ' quote needs a second review. We will confirm shortly. Collection note: ' + collection + '.'
            : 'Thanks — your £' + quote + ' quote is ready. Collection note: ' + collection + '.',
          attachments: ['jobs'],
        },
      },
    );
  }
  return steps;
}

export function agentSteps({ quote = 145 } = {}) {
  const needsReview = quote > 100;
  const status = needsReview ? 'In review' : 'Quote ready';
  const steps = [
    { type: 'open', app: 'tasks' },
    { type: 'open', app: 'editor', selected: 'jobs' },
    { type: 'cell', id: 'jobs', address: 'D2', value: String(quote) },
    { type: 'cell', id: 'jobs', address: 'E2', value: status },
    { type: 'open', app: 'mail' },
    {
      type: 'draft',
      values: {
        to: 'maya@example.test',
        subject: 'J-104 · quote update',
        body: needsReview
          ? 'Your brake repair quote is £' + quote + '. It needs a second review before we send it.'
          : 'Your brake repair quote is £' + quote + '. It is ready for collection on Friday.',
        attachments: ['jobs'],
      },
    },
  ];
  if (needsReview) steps.push({ type: 'task', task: { id: 'review-J-104', title: 'Second review · J-104', group: 'Jobs', file: 'jobs' } });
  return steps;
}

export const SAMPLE_DEMO = {
  version: 1,
  app: { id: 'spoke', name: 'Spoke Jobs', accent: '#126357', labels: { records: 'Repair queue', status: 'Stage', note: 'Handover note' } },
  start: 'queue',
  screens: [
    { id: 'queue', type: 'list', title: 'Repair queue', open: 'job' },
    { id: 'job', type: 'detail', title: 'Job detail', actions: ['note', 'review'] },
  ],
  records: [
    { id: 'J-104', title: 'Brake repair · £145', status: 'New', note: '' },
    { id: 'J-105', title: 'Wheel repair · £165', status: 'New', note: '' },
  ],
  actions: [
    { id: 'note', label: 'Edit note', type: 'setNote' },
    { id: 'review', label: 'Request review', type: 'setStatus', value: 'In review' },
  ],
  replay: [
    { select: 'J-104' },
    { action: 'note', value: 'Collect Friday' },
    { action: 'review' },
  ],
  expect: { id: 'J-104', status: 'In review', note: 'Collect Friday' },
};

export const CODING_INSTRUCTIONS = `---
name: export-simulator-demo
description: Create a small interactive simulator demo from one user-selected product workflow using synthetic data.
---

Inspect the selected feature locally. Pick one user-visible outcome and identify the
minimum screens, fields and transitions needed to show it. Use the simulator's
demo.json v1 format below. Create only demo.json in a new demo-export folder.
Do not modify the application or upload anything. Do not include source code,
customer data, secrets, external requests, executable code or real credentials.

Use one collection of fictional records and a list screen leading to a detail
screen. Give each record a unique id, title, status and note. Use only setStatus
and setNote actions. Bind actions to the selected record. start names the first
screen, a screen's actions array limits which actions it offers, optional
app.labels (records, status, note) and screens[].title rename the UI. Supply initial values,
one replay sequence and its expected final fields. All screen, action and record
references must resolve. Adapt the sample to the product's own language.

If a feature cannot be represented, exclude it and describe the limitation in
your reply. Do not claim the export reproduces the original application.
Parse the JSON, check references and simulate the replay before reporting success.

Reference demo.json:
${JSON.stringify(SAMPLE_DEMO, null, 2)}
`;

export function validateDemoPackage(pkg) {
  const errors = [];
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return { ok: false, errors: ['Package must be a JSON object.'] };
  if (pkg.version !== 1) errors.push('version must be 1.');
  if (!pkg.app || typeof pkg.app !== 'object') errors.push('app is required.');
  else {
    if (typeof pkg.app.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(pkg.app.id)) errors.push('app.id must be a simple identifier.');
    if (typeof pkg.app.name !== 'string' || !pkg.app.name.trim()) errors.push('app.name is required.');
    if (pkg.app.accent && !/^#[\da-f]{6}$/i.test(pkg.app.accent)) errors.push('app.accent must be a hex colour.');
    if (pkg.app.labels !== undefined) {
      if (!pkg.app.labels || typeof pkg.app.labels !== 'object' || Array.isArray(pkg.app.labels)) errors.push('app.labels must be an object.');
      else for (const [key, value] of Object.entries(pkg.app.labels)) {
        if (!['records', 'status', 'note'].includes(key)) errors.push('app.labels.' + key + ' is not a supported label (records, status, note).');
        else if (typeof value !== 'string' || !value.trim()) errors.push('app.labels.' + key + ' must be a non-empty string.');
      }
    }
  }
  const screens = Array.isArray(pkg.screens) ? pkg.screens : [];
  if (!screens.length) errors.push('screens must contain at least one screen.');
  const screenIds = new Set();
  for (const [i, s] of screens.entries()) {
    if (!s || typeof s !== 'object') { errors.push('screens[' + i + '] must be an object.'); continue; }
    if (typeof s.id !== 'string' || !s.id) errors.push('screens[' + i + '].id is required.');
    else if (screenIds.has(s.id)) errors.push('Duplicate screen id: ' + s.id);
    else screenIds.add(s.id);
    if (!['list', 'detail'].includes(s.type)) errors.push('screens[' + i + '].type must be list or detail.');
    if (s.title !== undefined && (typeof s.title !== 'string' || !s.title.trim())) errors.push('screens[' + i + '].title must be a non-empty string.');
    if (s.open !== undefined && (typeof s.open !== 'string' || !screenIds.has(s.open) && !screens.some((x) => x.id === s.open))) errors.push('screens[' + i + '].open references an unknown screen.');
    if (s.actions !== undefined && !Array.isArray(s.actions)) errors.push('screens[' + i + '].actions must be an array.');
  }
  if (typeof pkg.start !== 'string' || !screenIds.has(pkg.start)) errors.push('start must reference a screen id.');
  const records = Array.isArray(pkg.records) ? pkg.records : [];
  if (!records.length) errors.push('records must contain at least one record.');
  const recordMap = new Map();
  for (const [i, r] of records.entries()) {
    if (!r || typeof r !== 'object') { errors.push('records[' + i + '] must be an object.'); continue; }
    for (const f of ['id', 'title', 'status', 'note']) if (typeof r[f] !== 'string') errors.push('records[' + i + '].' + f + ' must be a string.');
    if (typeof r.id === 'string') {
      if (recordMap.has(r.id)) errors.push('Duplicate record id: ' + r.id);
      else recordMap.set(r.id, r);
    }
  }
  const actions = Array.isArray(pkg.actions) ? pkg.actions : [];
  if (!actions.length) errors.push('actions must contain at least one action.');
  const actionMap = new Map();
  for (const [i, a] of actions.entries()) {
    if (!a || typeof a !== 'object') { errors.push('actions[' + i + '] must be an object.'); continue; }
    if (typeof a.id !== 'string' || !a.id) errors.push('actions[' + i + '].id is required.');
    else if (actionMap.has(a.id)) errors.push('Duplicate action id: ' + a.id);
    else actionMap.set(a.id, a);
    if (typeof a.label !== 'string' || !a.label.trim()) errors.push('actions[' + i + '].label is required.');
    if (!['setStatus', 'setNote'].includes(a.type)) errors.push('actions[' + i + '].type must be setStatus or setNote.');
    if (a.type === 'setStatus' && (typeof a.value !== 'string' || !a.value.trim())) errors.push('actions[' + i + '].value is required for setStatus.');
  }
  for (const [i, s] of screens.entries()) if (Array.isArray(s?.actions)) for (const ref of s.actions) if (!actionMap.has(ref)) errors.push('screens[' + i + '] references unknown action: ' + ref);
  const replay = Array.isArray(pkg.replay) ? pkg.replay : [];
  if (!replay.length) errors.push('replay must contain at least one step.');
  for (const [i, step] of replay.entries()) {
    if (!step || typeof step !== 'object') { errors.push('replay[' + i + '] must be an object.'); continue; }
    if ('select' in step && !recordMap.has(step.select)) errors.push('replay[' + i + '].select references unknown record: ' + step.select);
    if ('action' in step) {
      const a = actionMap.get(step.action);
      if (!a) errors.push('replay[' + i + '].action references unknown action: ' + step.action);
      else if (a.type === 'setNote' && typeof step.value !== 'string') errors.push('replay[' + i + '].value must be a string for setNote.');
      else if (a.type === 'setStatus' && typeof (step.value ?? a.value) !== 'string') errors.push('replay[' + i + '].value must be a string for setStatus.');
    }
    if (!('select' in step) && !('action' in step)) errors.push('replay[' + i + '] must contain select or action.');
  }
  const expect = pkg.expect;
  if (!expect || typeof expect !== 'object') errors.push('expect is required.');
  else {
    if (typeof expect.id !== 'string' || !recordMap.has(expect.id)) errors.push('expect.id must reference a record.');
    for (const f of ['status', 'note']) if (f in expect && typeof expect[f] !== 'string') errors.push('expect.' + f + ' must be a string.');
  }
  if (errors.length) return { ok: false, errors };
  const initial = structuredClone(records);
  const run = structuredClone(records);
  let selected = null;
  for (const step of replay) {
    if ('select' in step) { selected = step.select; continue; }
    const a = actionMap.get(step.action);
    const rec = run.find((r) => r.id === selected);
    if (!rec) { errors.push('replay action ' + a.id + ' has no selected record.'); break; }
    if (a.type === 'setStatus') rec.status = step.value ?? a.value;
    if (a.type === 'setNote') rec.note = step.value;
  }
  if (!errors.length) {
    const rec = run.find((r) => r.id === expect.id);
    for (const f of ['status', 'note']) if (f in expect && rec[f] !== expect[f]) errors.push('Replay mismatch: expect.' + f + ' is "' + expect[f] + '" but replay produced "' + rec[f] + '".');
    for (const before of initial) {
      if (before.id === expect.id) continue;
      const after = run.find((r) => r.id === before.id);
      if (JSON.stringify(before) !== JSON.stringify(after)) errors.push('Replay changed unrelated record ' + before.id + '.');
    }
  }
  return { ok: !errors.length, errors, finalRecords: run, initialRecords: initial };
}

export function makeDescribedDemo(description) {
  const text = String(description || '').trim();
  // Template demo: only the name changes; the description is not parsed into screens or actions.
  const app = { ...structuredClone(SAMPLE_DEMO.app), id: 'repair-queue', name: 'Repair Queue', accent: '#126357' };
  if (/invoice|billing|payment/i.test(text)) { app.id = 'invoice-review'; app.name = 'Invoice Review'; }
  else if (/booking|appointment|collection/i.test(text)) { app.id = 'collection-book'; app.name = 'Collection Book'; }
  return { ...structuredClone(SAMPLE_DEMO), app };
}
