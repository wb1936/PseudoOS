// F07. Pure panel and lesson state; the host supplies PseudoOS.createOS and owns the DOM/storage.
export const OPENREFINE_DOCS = Object.freeze({
  facets: 'https://openrefine.org/docs/manual/facets',
  export: 'https://openrefine.org/docs/manual/exporting',
});

const FORMAT = 'pseudoos.onboarding.skill';
const SOURCE = 'f07-source';
const PROJECT = 'f07-project';
const OUTPUT = 'f07-export';
const HEADERS = ['Venue ID', 'Venue', 'City'];
const safe = /^[A-Za-z0-9][A-Za-z0-9 .'-]{0,79}$/;
const own = (value, key) => Object.hasOwn(value, key);
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => own(value, key));
const text = (value) => typeof value === 'string' && safe.test(value);
const file = (snapshot, id) => snapshot.files.find((item) => item.id === id && !item.trashed);
// shortcut: skill cells exclude commas, quotes, newlines and formula prefixes; use a general CSV codec before widening the schema.
const csv = (rows) => [HEADERS, ...rows].map((row) => row.map((v) => v !== v.trim() ? `"${v}"` : v).join(',')).join('\n');
const stages = [
  ['Import the source CSV', 'Create a project from the synthetic venue file. Keep the source untouched.', 'import'],
  ['Create a text facet', 'Facet the City column to count exact values, including differences in case and spaces.', 'facet-City'],
  ['Filter the suspect value', 'Select the variant that differs from the reference city. The facet shows exact matches only.', 'filter'],
  ['Correct the visible cells', 'Use the reference city spelling. A corrected row disappears because it no longer matches.', 'edit'],
  ['Clear the facet selection', 'Bring all records back before exporting. An active facet can limit an OpenRefine export.', 'clear'],
  ['Export all rows as CSV', 'Save a separate handoff file with every venue and the corrected city values.', 'export'],
];
const intentKeys = {
  import: [], facet: ['column'], filter: ['value'], edit: ['id', 'value'], clear: [], export: [], restart: [],
};
function validIntent(intent) {
  return !!intent && typeof intent.type === 'string' && own(intentKeys, intent.type)
    && shape(intent, ['type', ...intentKeys[intent.type]])
    && intentKeys[intent.type].every((key) => text(intent[key]));
}

export function startOnboarding(skill, createOS) {
  const snapshot = createOS({
    os: 'win11', user: { role: 'Venue data assistant' },
    files: [{ id: SOURCE, name: 'venue-intake.csv', body: csv(skill.rows) }],
  }).snapshot();
  return { skill, snapshot, rows: skill.rows, stage: 0, selection: '', history: [], feedback: '' };
}

/** Apply a learner intent in a fresh engine, then verify the resulting snapshot before giving credit. */
export function applyOnboarding(session, intent, createOS) {
  const { skill, stage, selection, snapshot } = session;
  let { rows } = session;
  const reject = (feedback) => ({ session: { ...session, feedback }, actions: [] });
  if (!validIntent(intent)) return reject('Use a lesson control to perform a valid action.');
  if (intent.type === 'restart') return { session: startOnboarding(skill, createOS), actions: [] };
  if (stage === stages.length) return reject('Handoff complete. Restart to practise again.');
  if (session.history.length >= 500) return reject('Practice history is full. Restart the exercise to continue.');
  let next = stage, selected = selection, actions, verify, feedback;
  const editor = (state) => state.windows.find((w) => w.id === PROJECT && w.app === 'editor' && w.selected === PROJECT);
  switch (intent.type) {
    case 'import':
      if (stage !== 0) return reject('The project is already imported. Restart for a fresh copy.');
      actions = [
        { type: 'create', file: { id: PROJECT, name: 'venue-project.csv', body: csv(rows) } },
        { type: 'open', app: 'editor', id: PROJECT, selected: PROJECT },
      ];
      verify = (s) => file(s, PROJECT)?.body === csv(rows) && !!editor(s);
      next = 1;
      feedback = `Imported ${rows.length} venues into a separate project.`;
      break;
    case 'facet':
      if (stage !== 1) return reject(stage < 1 ? 'Import the source CSV first.' : 'The City facet is already open.');
      if (intent.column !== 'City') return reject('Use City, not Venue or Venue ID. The handoff only normalizes city labels.');
      actions = [{ type: 'view', id: PROJECT, filter: 'City' }];
      verify = (s) => editor(s)?.filter === 'City';
      next = 2;
      feedback = 'City facet created. Review the counts and select the suspect value.';
      break;
    case 'filter':
      if (stage !== 2) return reject(stage < 2 ? 'Create the City text facet first.' : 'Finish correcting the selected rows and clear the facet.');
      selected = intent.value;
      if (!rows.some((r) => r[2] === selected)) return reject('That exact value is not in the City facet.');
      actions = [{ type: 'view', id: PROJECT, query: selected }];
      verify = (s) => editor(s)?.filter === 'City' && editor(s)?.query === selected;
      if (selected === skill.variant) {
        next = 3;
        feedback = `${rows.filter((r) => r[2] === selected).length} venues match. Correct each visible City cell.`;
      } else feedback = 'This selection does not isolate the suspect value. Compare the labels with the reference and try another value.';
      break;
    case 'edit': {
      if (stage !== 3) return reject('Select the suspect facet value before editing.');
      const index = rows.findIndex((r) => r[0] === intent.id);
      if (index < 0 || rows[index][2] !== selection) return reject('Only a visible matching row can be corrected.');
      if (intent.value !== skill.canonical) return reject(`Correction not saved. ${intent.id} must match the reference spelling “${skill.canonical}” exactly.`);
      rows = rows.map((row, i) => i === index ? [row[0], row[1], intent.value] : row);
      actions = [{ type: 'cell', id: PROJECT, address: `C${index + 2}`, value: intent.value }];
      verify = (s) => file(s, PROJECT)?.body === csv(rows);
      const left = rows.filter((r) => r[2] === selection).length;
      if (!left) next = 4;
      feedback = left ? `${intent.id} corrected. ${left} matching row(s) left.` : 'No suspect values remain. Clear the selection to restore all rows.';
      break;
    }
    case 'clear':
      if (stage !== 4) return reject('Finish correcting every matching cell before clearing the selection.');
      selected = '';
      actions = [{ type: 'view', id: PROJECT, query: '' }];
      verify = (s) => editor(s)?.query === '' && file(s, PROJECT)?.body === csv(rows);
      next = 5;
      feedback = `All ${rows.length} venues are visible. Ready to export.`;
      break;
    case 'export':
      if (selection) return reject('Export blocked: an active facet would omit records. Finish the corrections and clear the selection.');
      if (stage !== 5) return reject('Import and clean the project before exporting.');
      actions = [{ type: 'create', file: { id: OUTPUT, name: 'venues-clean.csv', folder: 'Downloads', body: csv(rows) } }];
      verify = (s) => file(s, OUTPUT)?.body === csv(rows) && file(s, OUTPUT)?.folder === 'Downloads';
      next = 6;
      feedback = `Export complete. Saved all ${rows.length} venues to Downloads/venues-clean.csv; ready to draft the scheduling handoff.`;
      break;
  }
  try {
    const os = createOS(snapshot);
    os.batch(actions);
    const result = os.snapshot();
    if (!verify(result) || file(result, SOURCE)?.body !== csv(skill.rows)) throw Error('Snapshot does not match the expected result.');
    return { actions, session: {
      ...session, snapshot: result, rows, selection: selected, stage: next,
      feedback, history: [...session.history, { ...intent }],
    } };
  } catch (error) {
    return reject(`No credit recorded: ${error.message}`);
  }
}

export function checkpointOnboarding(session) {
  return { version: 1, skillId: session.skill.id, source: csv(session.skill.rows), history: structuredClone(session.history) };
}

function replay(skill, history, createOS) {
  if (!Array.isArray(history) || history.length > 500) throw Error('Invalid lesson history.');
  let session = startOnboarding(skill, createOS);
  for (const [i, intent] of history.entries()) {
    const result = applyOnboarding(session, intent, createOS);
    if (!result.actions.length) throw Error(`Step ${i + 1}: ${result.session.feedback}`);
    session = result.session;
  }
  return session;
}

export function resumeOnboarding(skill, checkpoint, createOS) {
  if (!shape(checkpoint, ['version', 'skillId', 'source', 'history']) || checkpoint.version !== 1
      || checkpoint.skillId !== skill.id || checkpoint.source !== csv(skill.rows)) throw Error('Checkpoint does not match this skill.');
  return replay(skill, checkpoint.history, createOS);
}

/** Import inert lesson JSON; execute and verify its demo in a disposable PseudoOS workspace. */
export function importOnboardingSkill(json, createOS) {
  if (typeof json !== 'string' || json.length > 60_000) throw Error('Choose a skill JSON file under 60 KB.');
  const skill = JSON.parse(json);
  if (!shape(skill, ['format', 'version', 'id', 'rows', 'variant', 'canonical', 'demo', 'expectedCsv'])
    || skill.format !== FORMAT || skill.version !== 1 || typeof skill.id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(skill.id)
    || !Array.isArray(skill.rows) || skill.rows.length < 2 || skill.rows.length > 100
    || !skill.rows.every((r) => Array.isArray(r) && r.length === 3 && r.every(text) && /^[A-Z0-9]+-[0-9]+$/.test(r[0]))
    || new Set(skill.rows.map((r) => r[0])).size !== skill.rows.length
    || !text(skill.variant) || !text(skill.canonical) || skill.canonical !== skill.canonical.trim() || skill.variant === skill.canonical
    || !skill.rows.some((r) => r[2] === skill.variant) || !skill.rows.some((r) => r[2] === skill.canonical)
    || typeof skill.expectedCsv !== 'string') throw Error('Invalid onboarding skill: expected v1 venue rows, distinct city labels and a demo.');
  const demo = replay(skill, skill.demo, createOS);
  if (demo.stage !== stages.length || file(demo.snapshot, OUTPUT)?.body !== skill.expectedCsv) throw Error('Demo did not produce the expected complete CSV.');
  return { skill, demo, session: startOnboarding(skill, createOS) };
}

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const show = (value) => value.replace(/ +$/, (spaces) => '␠'.repeat(spaces.length));

/** Pure HTML. Delegate form submit to applyOnboarding(session, Object.fromEntries(new FormData(form)), createOS). */
export function renderOnboarding(session) {
  const { stage, selection, skill, feedback, rows } = session;
  const current = stages[stage];
  const visible = selection ? rows.filter((r) => r[2] === selection) : rows;
  const counts = new Map();
  for (const row of rows) counts.set(row[2], (counts.get(row[2]) || 0) + 1);
  const cue = (key) => current?.[2] === key ? ' data-onboarding-highlight style="outline:3px solid #bd7100;outline-offset:2px"' : '';
  const hidden = (key, value) => `<input type="hidden" name="${key}" value="${esc(value)}">`;
  const form = (type, controls) => `<form data-onboarding-form>${hidden('type', type)}${controls}</form>`;
  const button = (label, key) => `<button type="submit"${cue(key)}>${label}</button>`;
  const facet = ['Venue ID', 'Venue', 'City'].map((column) => form('facet', hidden('column', column) + button(`Text facet: ${column}`, `facet-${column}`))).join('');
  const choices = [...counts.keys()];
  if (selection && !counts.has(selection)) choices.push(selection);
  const options = choices.map((value) => `<option value="${esc(value)}"${selection === value ? ' selected' : ''}>${esc(show(value))} (${counts.get(value) ?? 0})</option>`).join('');
  const grid = `<table><caption>${visible.length} of ${rows.length} venues shown</caption><thead><tr>${HEADERS.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${visible.map(([id, name, city]) => `<tr><th scope="row">${esc(id)}</th><td>${esc(name)}</td><td>${stage === 3
    ? form('edit', hidden('id', id) + `<label>City for ${esc(id)} <input name="value" required maxlength="80" value="${esc(city)}"${cue('edit')}></label> ${button('Save cell')}`)
    : esc(show(city))}</td></tr>`).join('')}</tbody></table>`;
  return `<section aria-label="Employee Onboarding">
<h2>Employee Onboarding · Venue data assistant</h2>
<p>OpenRefine-inspired simulation · Not an official integration. <a href="${OPENREFINE_DOCS.facets}">OpenRefine docs: facets</a> · <a href="${OPENREFINE_DOCS.export}">Exporting</a></p>
<p>Imported skill: <strong>${esc(skill.id)}</strong> · Synthetic records</p>
<p><strong>Manager brief:</strong> Normalize the suspect City label without changing venue IDs, names, or other cities. Send the full roster to the scheduling team as a CSV.</p>
<p>Reference city: <strong>${esc(skill.canonical)}</strong>. The ␠ marker denotes a trailing space.</p>
<ol>${stages.map(([name], i) => `<li${stage === i ? ' aria-current="step"' : ''}>${i < stage ? '✓ ' : ''}${name}</li>`).join('')}</ol>
<p><strong>${current?.[0] ?? 'Practice complete'}.</strong> ${current?.[1] ?? ''}</p>
<p role="status" aria-live="polite">${esc(feedback)}</p>
${stage === 0 ? form('import', button('Create project from venue-intake.csv', 'import')) : ''}
${stage === 1 ? facet : ''}
${stage >= 2 && stage <= 4 ? `<fieldset><legend>City · Text facet</legend>${form('filter', `<label>Exact value <select name="value">${options}</select></label> ${button('Apply selection', 'filter')}`)}${form('clear', button('Clear selection', 'clear'))}</fieldset>` : ''}
${stage > 0 ? grid : ''}
${stage > 0 && current ? form('export', button('Export CSV', 'export')) : ''}
${form('restart', button('Restart practice'))}
</section>`;
}
