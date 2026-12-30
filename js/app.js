import { firebaseConfig } from './firebase-config.js';
import { createLocalStore, createCloudStore, COLLECTIONS, DEL } from './store.js';
import * as L from './logic.js';
import { h, toast, dialog, confirmDialog, field, select, readNumber, saveFile, today, shortDate, longDate, newId } from './ui.js';
import { drawReport } from './report.js';

const $ = id => document.getElementById(id);
const fail = message => toast(message, 'bad');
let store;

/* ---------- Data helpers ---------- */

const byOrder = (a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name);
const all = coll => Object.values(store.data[coll]);
const players = () => all('players').filter(p => !p.archived).sort((a, b) => a.name.localeCompare(b.name));
const metrics = () => all('metrics').filter(m => !m.archived).sort(byOrder);
const sessions = () => L.sortSessions(all('sessions'));
const sheets = () => store.data.sheets;
const hist = (m, p) => L.history(m, p.id, sessions(), sheets());
const groups = list => {
  const map = new Map();
  for (const m of list) map.set(m.category, [...(map.get(m.category) || []), m]);
  return [...map];
};
const scoredIn = (m, sheet) => (sheet ? players().filter(p => L.score(m, sheet.per, sheet.scores?.[p.id])) : []);
const hasScores = m => all('sheets').some(s => s.metricId === m.id && Object.keys(s.scores || {}).length);
const unitFor = m => (m.type === 'count' ? 'reps' : 'tries');

let pickedSession = null;
function currentSession() {
  const list = sessions();
  const picked = list.find(s => s.id === pickedSession);
  if (picked) return picked;
  const now = today();
  // Today's date if there is one, else the last test that has happened, else the next one.
  return list.find(s => s.date === now) || list.filter(s => s.date < now).at(-1) || list[0];
}

/* ---------- Router ---------- */

const TABS = [['score', 'Score'], ['players', 'Players'], ['team', 'Team'], ['setup', 'Setup']];
let lastRoute = null;

function render() {
  const [page = '', ...args] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const same = lastRoute === location.hash;
  const y = scrollY;
  const lefts = [...document.querySelectorAll('.scroll')].map(e => e.scrollLeft);
  lastRoute = location.hash;

  const gate = gateScreen();
  const pages = { score: scorePage, players: playersPage, player: playerPage, team: teamPage, setup: setupPage };
  const content = gate || (pages[page] || scorePage)(...args);
  $('view').replaceChildren(...[content].flat(Infinity).filter(Boolean));

  const tab = page === 'player' ? 'players' : pages[page] ? page : 'score';
  $('tabs').hidden = !!gate;
  $('tabs').replaceChildren(...TABS.map(([id, name]) =>
    h('a', { href: `#/${id}`, 'aria-current': tab === id ? 'page' : null }, name)));
  const status = { local: 'Practice mode, this device only', synced: 'Synced', saving: 'Syncing', offline: 'Offline, will sync later' }[store.status];
  $('top').replaceChildren(h('span', { class: 'team' }, store.data.settings.team?.name || 'Player Progress'),
    !gate || store.mode === 'local' ? h('span', { class: `status ${store.status}` }, status) : '');

  document.querySelectorAll('.scroll').forEach((e, i) => { e.scrollLeft = same && lefts[i] != null ? lefts[i] : e.scrollWidth; });
  scrollTo(0, same ? y : 0);
}

/* ---------- Before the app is usable: sign-in, access, first-time setup ---------- */

function gateScreen() {
  const s = store.state;
  if (s === 'loading') return h('p', { class: 'empty' }, 'Loading the team…');
  if (s === 'signed-out') return signInScreen();
  if (s === 'verify-email') return verifyScreen();
  if (s === 'no-access') return [
    h('h1', {}, 'No access yet'),
    h('p', {}, `You're signed in as ${store.email}. Ask the head coach to add that email under Setup, Coaches.`),
    h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: store.retry }, 'Try again'), h('button', { onclick: store.signOut }, 'Sign out'))];
  if (s === 'failed') return [
    h('h1', {}, 'The team data didn’t load'), h('p', {}, store.error || ''),
    h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => location.reload() }, 'Reload'),
      store.signOut && h('button', { onclick: store.signOut }, 'Sign out'))];
  if (!all('players').length && !all('metrics').length) {
    return store.status === 'offline' ? h('p', { class: 'empty' }, 'Connect to the internet once so this phone can load the team.') : firstRun();
  }
  return null;
}

const authMessage = e => ({
  'auth/invalid-credential': 'That email and password don’t match an account.',
  'auth/email-already-in-use': 'That email already has an account. Sign in instead.',
  'auth/weak-password': 'Use a longer password, at least 6 characters.',
  'auth/invalid-email': 'That email address isn’t complete.',
  'auth/popup-blocked': 'The browser blocked the Google window. Allow pop-ups, or use email and password.',
  'auth/operation-not-allowed': 'This sign-in method isn’t turned on in Firebase (README, step 2).',
  'auth/unauthorized-domain': 'This web address isn’t on Firebase’s authorized domains list (README, step 4).',
  'auth/network-request-failed': 'No connection. Try again when you have signal.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes.',
}[e.code] || e.message);
const attempt = async fn => {
  try { return await fn(); }
  catch (e) { if (!/popup-closed|cancelled-popup/.test(e.code)) fail(authMessage(e)); return undefined; }
};

function signInScreen() {
  const email = h('input', { type: 'email', autocomplete: 'email', required: true });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true, minlength: 6 });
  return [
    h('h1', {}, 'Coach sign-in'),
    h('button', { class: 'primary wide', onclick: () => attempt(store.googleSignIn) }, 'Sign in with Google'),
    h('p', { class: 'or' }, 'or use email and password'),
    h('form', { onsubmit: e => { e.preventDefault(); attempt(() => store.emailSignIn(email.value.trim(), password.value)); } },
      field('Email', email), field('Password', password),
      h('div', { class: 'actions' },
        h('button', { type: 'submit' }, 'Sign in'),
        h('button', { type: 'button', onclick: e => { if (e.target.form.reportValidity()) attempt(() => store.createAccount(email.value.trim(), password.value)); } }, 'Create account'),
        h('button', { type: 'button', class: 'plain', onclick: () => {
          if (!email.reportValidity()) return;
          attempt(async () => { await store.resetPassword(email.value.trim()); toast('Password reset email sent.'); });
        } }, 'Forgot password'))),
  ];
}

function verifyScreen() {
  return [
    h('h1', {}, 'Check your email'),
    h('p', {}, `Open the link sent to ${store.email}, then come back here.`),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', onclick: () => attempt(async () => { if (await store.checkVerified() === false) fail('Not confirmed yet. Open the link in the email first.'); }) }, 'I opened the link'),
      h('button', { onclick: () => attempt(async () => { await store.resendVerification(); toast('Email sent.'); }) }, 'Send it again'),
      h('button', { class: 'plain', onclick: store.signOut }, 'Sign out')),
  ];
}

const splitNames = s => [...new Set(s.split(/[\n,]/).map(x => x.trim().replace(/\.$/, '')).filter(Boolean))];

function firstRun() {
  const team = h('input', { type: 'text', autocomplete: 'off' });
  const names = h('textarea', { rows: 5, required: true });
  const dates = [1, 2, 3].map(() => h('input', { type: 'date' }));
  return [
    h('h1', {}, 'Set up your team'),
    h('p', {}, 'The hitting, pitching, catching, first base and fielding tests are added for you. You can change everything later in Setup.'),
    h('form', { onsubmit: e => {
      e.preventDefault();
      const list = splitNames(names.value);
      if (!list.length) return fail('Add at least one player.');
      const ops = list.map(name => ['set', 'players', newId(), { name }]);
      for (const { id, ...m } of L.STARTER_METRICS) ops.push(['set', 'metrics', id, m]);
      dates.map(d => d.value).filter(Boolean).sort().forEach((date, i) => ops.push(['set', 'sessions', newId(), { date, name: `Test ${i + 1}`, created: Date.now() + i }]));
      if (team.value.trim()) ops.push(['merge', 'settings', 'team', { name: team.value.trim() }]);
      if (store.write(ops)) { location.hash = '#/score'; render(); }
    } },
    field('Team name (optional)', team),
    field('Players', names, 'Separate names with commas or new lines.'),
    h('fieldset', { class: 'dates' }, h('legend', {}, 'Offseason test dates'), dates.map((d, i) => field(`Test ${i + 1}`, d)),
      h('p', { class: 'hint' }, 'Leave blank any you haven’t scheduled. You can add as many dates as you like later.')),
    h('button', { class: 'primary wide', type: 'submit' }, 'Set up team')),
    h('button', { class: 'plain', onclick: importBackup }, 'Restore from a backup file instead'),
  ];
}

/* ---------- Score ---------- */

const sessionLabel = s => `${s.name}, ${shortDate(s.date)}`;

function scorePage(sessionId, metricId) {
  const m = metricId && store.data.metrics[metricId];
  const s = sessionId && store.data.sessions[sessionId];
  if (m && s) return scoreMetricPage(s, m);

  const list = sessions();
  if (!list.length) return [h('h1', {}, 'Score'), h('p', {}, 'Add a test date to start entering scores.'),
    h('button', { class: 'primary', onclick: () => editSession() }, 'Add test date')];
  const session = currentSession();
  return [
    h('h1', {}, 'Score'),
    h('div', { class: 'picker' },
      field('Test date', select(list.map(x => [x.id, sessionLabel(x)]), session.id, { onchange: e => { pickedSession = e.target.value; render(); } })),
      h('button', { onclick: () => editSession() }, 'Add date')),
    groups(metrics()).map(([cat, ms]) => h('section', {}, h('h2', {}, cat),
      h('ul', { class: 'list' }, ms.map(x => {
        const n = scoredIn(x, sheets()[L.sheetId(session.id, x.id)]).length;
        return h('li', {}, h('a', { class: 'row', href: `#/score/${session.id}/${x.id}` },
          h('span', { class: 'grow' }, x.name), h('span', { class: n ? 'count some' : 'count' }, n ? `${n} scored` : 'Not started')));
      })))),
    !metrics().length && h('p', { class: 'empty' }, 'No metrics yet. Add one in Setup.'),
  ];
}

const effectivePer = (m, sheet) => sheet?.per ?? L.defaultPer(m);
function volumeText(m, per) {
  if (m.type === 'tally') return 'Any number of reps';
  if (m.type === 'number') return per > 1 ? `${per} tries, ${m.keep === 'average' || L.isRange(m) ? 'average' : 'best'} counts` : '1 score each';
  return m.parts?.length ? `${per * m.parts.length} reps: ${per} each ${m.parts.join(', ').toLowerCase()}` : `${per} reps each`;
}

function scoreMetricPage(session, m) {
  const sheet = sheets()[L.sheetId(session.id, m.id)];
  const per = effectivePer(m, sheet);
  return [
    h('a', { class: 'back', href: '#/score' }, sessionLabel(session)),
    h('h1', {}, m.name),
    h('p', { class: 'sub' }, [L.goalText(m), volumeText(m, per)].filter(Boolean).join('. ') + '.',
      m.type !== 'tally' && [' ', h('button', { class: 'plain inline', onclick: () => changeDayVolume(session, m) }, `Change ${unitFor(m)}`)]),
    h('ul', { class: 'list' }, players().map(p => {
      const now = L.score(m, per, sheet?.scores?.[p.id]);
      const e = now && hist(m, p).entries.find(x => x.session.id === session.id);
      return h('li', {}, h('button', { class: 'row', onclick: () => enterScore(session, m, p) },
        h('span', { class: 'grow' }, p.name),
        e?.newPR && h('span', { class: 'tag gold' }, 'New PR'),
        now ? h('span', { class: 'score' }, now.big, now.small && h('small', {}, now.small)) : h('span', { class: 'count' }, 'Add score')));
    })),
    !players().length && h('p', { class: 'empty' }, 'No players yet. Add them in Setup.'),
  ];
}

function changeDayVolume(session, m) {
  const id = L.sheetId(session.id, m.id);
  const sheet = sheets()[id];
  const input = h('input', { type: 'text', inputmode: 'numeric', value: String(effectivePer(m, sheet)), required: true });
  dialog(`Change ${unitFor(m)}`, close => h('form', { onsubmit: e => {
    e.preventDefault();
    const per = readNumber(input);
    if (!Number.isInteger(per) || per < 1 || per > 200) return fail('Enter a whole number from 1 to 200.');
    const clash = L.volumeConflicts(m, sheets()[id], per).map(pid => store.data.players[pid]?.name).filter(Boolean);
    if (clash.length) return fail(`${clash.join(', ')} already ${clash.length > 1 ? 'have' : 'has'} more than ${per} recorded on this date. Fix that first.`);
    if (store.write([['merge', 'sheets', id, { sessionId: session.id, metricId: m.id, per }]])) close();
  } },
  field(m.parts?.length ? 'Reps at each location' : m.type === 'count' ? 'Reps for each player' : 'Tries for each player', input,
    `Only for ${sessionLabel(session)}. To change it for every new date, edit the metric in Setup.`),
  h('button', { class: 'primary wide', type: 'submit' }, 'Save')));
}

function enterScore(session, m, p) {
  const id = L.sheetId(session.id, m.id);
  const per = effectivePer(m, sheets()[id]);
  const saved = sheets()[id]?.scores?.[p.id];
  const before = L.history(m, p.id, sessions().filter(s => s.id !== session.id), sheets());
  let read; // returns { v } to save, or { error }

  const inputs = [];
  if (m.type === 'count') {
    const v = Array.from({ length: L.partCount(m) }, (_, i) => saved?.v?.[i] ?? null);
    const total = h('p', { class: 'total', 'aria-live': 'polite' });
    const showTotal = () => { const s = L.score(m, per, { v }); total.textContent = s ? s.text : ' '; };
    v.forEach((_, i) => {
      const label = m.parts?.[i] || 'How many?';
      if (per <= 20) {
        const buttons = Array.from({ length: per + 1 }, (_, n) => h('button', { type: 'button', class: 'num', 'aria-pressed': String(v[i] === n), onclick: () => {
          v[i] = n;
          buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === n)));
          showTotal();
        } }, String(n)));
        inputs.push(h('div', { class: 'pad', role: 'group', 'aria-label': label }, h('p', {}, label), h('div', {}, buttons)));
      } else {
        const box = h('input', { type: 'text', inputmode: 'numeric', value: v[i] ?? '', oninput: () => { v[i] = readNumber(box); showTotal(); } });
        inputs.push(field(`${label} (0 to ${per})`, box));
      }
    });
    inputs.push(total);
    showTotal();
    read = () => v.some(x => x == null) ? { error: m.parts ? `Enter all of: ${m.parts.join(', ')}.` : 'Pick a number first.' }
      : v.some(x => !Number.isInteger(x) || x < 0 || x > per) ? { error: `Enter whole numbers from 0 to ${per}.` } : { v };
  } else if (m.type === 'tally') {
    const labels = m.labels || ['Made', 'Missed'];
    const v = [saved?.v?.[0] ?? 0, saved?.v?.[1] ?? 0];
    const rate = h('p', { class: 'total', 'aria-live': 'polite' });
    const boxes = labels.map((label, i) => {
      const box = h('input', { type: 'text', inputmode: 'numeric', value: String(v[i]), 'aria-label': label, onfocus: () => box.select(), oninput: () => { v[i] = readNumber(box); show(); } });
      const step = d => () => { v[i] = Math.max(0, (Number.isInteger(v[i]) ? v[i] : 0) + d); box.value = v[i]; show(); };
      return h('div', { class: 'tally' }, h('button', { type: 'button', class: 'bump', onclick: step(1) }, `${label} +1`), box,
        h('button', { type: 'button', 'aria-label': `${label} minus 1`, onclick: step(-1) }, '−1'));
    });
    const show = () => { rate.textContent = L.score(m, per, { v })?.text || ' '; };
    show();
    inputs.push(h('p', { class: 'hint' }, 'Tap as you watch, or type the totals.'), boxes, rate);
    read = () => v.some(x => !Number.isInteger(x) || x < 0) ? { error: 'Enter whole numbers.' } : v[0] + v[1] === 0 ? { error: 'Add at least one rep.' } : { v };
  } else {
    const range = m.direction === 'range';
    const boxes = Array.from({ length: per }, (_, i) => h('input', { type: 'text',
      // The iPhone decimal keypad has no minus key, and an attack angle can be negative.
      inputmode: range ? 'text' : m.decimals ? 'decimal' : 'numeric', autocomplete: 'off', value: saved?.v?.[i] ?? '' }));
    inputs.push(h('div', { class: 'tries' }, boxes.map((b, i) => field(`${per > 1 ? `Try ${i + 1}` : 'Score'}${m.unit ? ` (${m.unit})` : ''}`, b))));
    read = () => {
      const v = boxes.map(readNumber);
      if (v.some(Number.isNaN)) return { error: 'Use numbers only, like 2.15.' };
      if (v.every(x => x == null)) return { error: 'Enter a score first.' };
      if (!range && v.some(x => x < 0)) return { error: 'Scores can’t be below zero.' };
      return { v };
    };
  }

  const save = () => {
    const r = read();
    if (r.error) { fail(r.error); return false; }
    // The volume may have been changed on another phone while this was open.
    if (effectivePer(m, sheets()[id]) !== per) { fail(`The ${unitFor(m)} for this test were just changed. Close this and enter the score again.`); return false; }
    if (!store.write([['merge', 'sheets', id, { sessionId: session.id, metricId: m.id, per, scores: { [p.id]: { v: r.v } } }]])) return false;
    const now = hist(m, p);
    const e = now.entries.find(x => x.session.id === session.id);
    const c = now.baseline && e !== now.baseline ? L.change(m, now.baseline, e) : null;
    const since = c && c.delta ? ` (${c.text} since ${shortDate(now.baseline.session.date)})` : '';
    if (e?.newPR) toast(`New PR for ${p.name}: ${e.text}${since}`, 'gold');
    else toast(`Saved ${p.name}: ${e.text}${since}`);
    return true;
  };
  const list = players(), at = list.findIndex(x => x.id === p.id);
  const next = [...list.slice(at + 1), ...list.slice(0, at)].find(x => !L.score(m, per, sheets()[id]?.scores?.[x.id]));
  const context = [before.latest && `Last: ${before.latest.text}`, before.pr && `PR: ${before.pr.text}`, L.goalText(m)].filter(Boolean).join('. ');

  const d = dialog(p.name, close => h('form', { onsubmit: e => { e.preventDefault(); if (save()) { close(); if (next) enterScore(session, m, next); } } },
    h('p', { class: 'sub' }, m.name, context && h('br'), context),
    inputs,
    h('div', { class: 'actions' },
      h('button', { class: 'primary', type: 'submit' }, next ? `Save, then ${next.name}` : 'Save'),
      next && h('button', { type: 'button', onclick: () => { if (save()) close(); } }, 'Save and close'),
      saved && h('button', { type: 'button', class: 'plain', onclick: () => { store.write([['merge', 'sheets', id, { scores: { [p.id]: DEL } }]]); close(); toast(`Cleared ${p.name}’s score.`); } }, 'Clear score'))));
  if (m.type === 'number') d.querySelector('input')?.focus();
  else d.querySelector('.pad button, .bump')?.focus({ preventScroll: true });
}

/* ---------- The scoreboard: test dates run across like innings ---------- */

function tile(e, m) {
  if (!e) return h('td', {}, h('span', { class: 'tile blank' }, '–'));
  const notes = [e.isPR && 'PR', e.meets && (L.isRange(m) ? 'in range' : 'goal met')].filter(Boolean).join(', ');
  return h('td', {}, h('span', { class: `tile${e.isPR ? ' pr' : ''}` }, h('b', {}, e.big), e.small && h('small', {}, e.small),
    e.meets && h('i', { 'aria-hidden': 'true' }, '✓'), notes && h('span', { class: 'sr' }, ` ${notes}`)));
}
const changeCell = c => h('td', { class: 'stick s2' }, c
  ? h('span', { class: `chg ${c.better == null ? '' : c.better ? 'up' : 'down'}` }, c.text) : h('span', { class: 'chg' }, '–'));

function board(caption, rows, list) {
  return h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': caption }, h('table', { class: 'board' },
    h('caption', { class: 'sr' }, caption),
    h('thead', {}, h('tr', {}, list.map(s => h('th', { scope: 'col' }, shortDate(s.date))), h('th', { scope: 'col', class: 'stick s1' }, 'PR'), h('th', { scope: 'col', class: 'stick s2' }, 'Change'))),
    rows.map(({ label, m, hst }) => h('tbody', {},
      h('tr', { class: 'name' }, h('th', { scope: 'rowgroup', colspan: list.length + 2 }, h('span', {}, label))),
      h('tr', {}, list.map(s => tile(hst.entries.find(e => e.session.id === s.id), m)),
        h('td', { class: 'stick s1' }, hst.pr ? h('span', { class: 'tile' }, h('b', {}, hst.pr.big), hst.pr.small && h('small', {}, hst.pr.small))
          : h('span', { class: 'chg' }, L.isRange(m) && hst.latest ? (hst.latest.meets ? 'In' : hst.latest.meets === false ? 'Out' : '–') : '–')),
        changeCell(hst.change))))));
}
const legend = () => h('p', { class: 'legend' }, h('span', { class: 'key gold' }), 'Personal record. ', h('span', { class: 'check' }, '✓'),
  ' Goal met or in range. Change is the latest score against the first. “pts” means percentage points, used when the number of reps differs.');

/* ---------- Players ---------- */

function playersPage() {
  const ms = metrics();
  return [h('h1', {}, 'Players'), h('ul', { class: 'list' }, players().map(p => {
    const hs = ms.map(m => hist(m, p)).filter(x => x.latest);
    const up = hs.filter(x => x.change?.better).length;
    const compared = hs.filter(x => x.change && x.pr).length;
    return h('li', {}, h('a', { class: 'row', href: `#/player/${p.id}` }, h('span', { class: 'grow' }, p.name),
      h('span', { class: up ? 'count some' : 'count' }, !hs.length ? 'No scores yet' : !compared ? 'Baseline set' : `Improved in ${up} of ${compared}`)));
  })), !players().length && h('p', { class: 'empty' }, 'No players yet. Add them in Setup.')];
}

function playerPage(id) {
  const p = store.data.players[id];
  if (!p) return [h('h1', {}, 'Player not found'), h('a', { href: '#/players' }, 'All players')];
  const rows = metrics().map(m => ({ m, hst: hist(m, p) })).filter(r => r.hst.latest);
  const used = sessions().filter(s => rows.some(r => r.hst.entries.some(e => e.session.id === s.id)));
  return [
    h('a', { class: 'back', href: '#/players' }, 'Players'),
    h('div', { class: 'title' }, h('h1', {}, p.name), rows.length && h('button', { class: 'primary', onclick: () => shareReport(p) }, 'Share report')),
    !rows.length && h('p', { class: 'empty' }, 'No scores yet. Enter some on the Score tab.'),
    rows.length && legend(),
    groups(rows.map(r => r.m)).map(([cat, ms]) => h('section', {}, h('h2', {}, cat),
      board(`${p.name}, ${cat}`, ms.map(m => ({ m, hst: rows.find(r => r.m === m).hst, label: [m.name, L.goalText(m) && h('small', {}, L.goalText(m))] })), used))),
  ];
}

async function shareReport(p) {
  const blob = await drawReport({ team: store.data.settings.team?.name || '', player: p, metrics: metrics(), sessions: sessions(), sheets: sheets() });
  if (!blob) return fail('The report image could not be made on this device.');
  const name = `${p.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-progress.png`;
  const file = new File([blob], name, { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  dialog(`${p.name}’s report`, () => [
    h('p', { class: 'hint' }, `Shows only ${p.name}’s scores.`),
    h('div', { class: 'actions' },
      navigator.canShare?.({ files: [file] }) && h('button', { class: 'primary', onclick: () => navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') fail('Sharing didn’t open. Save the image instead.'); }) }, 'Share'),
      h('button', { onclick: () => saveFile(name, blob) }, 'Save image')),
    h('img', { class: 'report', src: url, alt: `Progress report for ${p.name}` }),
  ], { onclose: () => URL.revokeObjectURL(url) });
}

/* ---------- Team ---------- */

function teamPage(metricId) {
  const ms = metrics(), ps = players(), list = sessions();
  const m = ms.find(x => x.id === metricId) || ms.find(x => scoredCount(x)) || ms[0];
  const targets = ms.filter(x => x.teamGoal && x.goal != null || x.teamGoal && L.isRange(x));
  const last = list.filter(s => ms.some(x => scoredIn(x, sheets()[L.sheetId(s.id, x.id)]).length)).at(-1);
  const prs = last ? ps.map(p => [p, ms.filter(x => hist(x, p).entries.find(e => e.session.id === last.id)?.newPR)]).filter(([, x]) => x.length) : [];
  if (!m) return [h('h1', {}, 'Team'), h('p', { class: 'empty' }, 'No metrics yet. Add one in Setup.')];

  const rows = ps.map(p => ({ p, m, hst: hist(m, p) })).filter(r => r.hst.latest);
  const v = r => (r.hst.pr || r.hst.latest).value;
  rows.sort((a, b) => (L.isRange(m) ? Number(b.hst.latest.meets) - Number(a.hst.latest.meets) || a.p.name.localeCompare(b.p.name)
    : m.direction === 'lower' ? v(a) - v(b) : v(b) - v(a)));
  const used = list.filter(s => rows.some(r => r.hst.entries.some(e => e.session.id === s.id)));
  return [
    h('h1', {}, 'Team'),
    targets.map(x => {
      const got = L.reachedGoal(x, ps, list, sheets());
      return h('section', { class: 'target' },
        h('h2', {}, `${x.name}: ${got.length} of ${x.teamGoal} players there`),
        h('div', { class: 'lights', 'aria-hidden': 'true' }, Array.from({ length: x.teamGoal }, (_, i) => h('span', { class: i < got.length ? 'on' : '' }))),
        h('p', {}, `${L.goalText(x)}. ${got.length ? `Reached by ${got.map(p => p.name).join(', ')}.` : 'Nobody has reached it yet.'}`));
    }),
    prs.length > 0 && h('section', {}, h('h2', {}, `New PRs on ${shortDate(last.date)}`),
      h('ul', { class: 'list' }, prs.map(([p, x]) => h('li', {}, h('a', { class: 'row', href: `#/player/${p.id}` }, h('span', { class: 'grow' }, p.name),
        h('span', { class: 'count some' }, x.length > 1 ? `${x.length} new PRs` : x[0].name.split(',')[0])))))),
    h('section', {}, h('h2', {}, 'Compare players'),
      field('Metric', select(ms.map(x => [x.id, `${x.category}: ${x.name}`]), m.id, { onchange: e => { location.hash = `#/team/${e.target.value}`; } })),
      rows.length ? [h('p', { class: 'sub' }, L.goalText(m)), board(`${m.name}, all players`, rows.map(r => ({ ...r, label: r.p.name })), used), legend()]
        : h('p', { class: 'empty' }, 'No scores for this metric yet.')),
  ];
}
const scoredCount = m => all('sheets').some(s => s.metricId === m.id && scoredIn(m, s).length);

/* ---------- Setup ---------- */

function setupPage() {
  const archivedP = all('players').filter(p => p.archived), archivedM = all('metrics').filter(m => m.archived);
  const team = store.data.settings.team?.name;
  const coaches = store.data.settings.access?.emails || [];
  const row = (label, note, onclick) => h('li', {}, h('button', { class: 'row', onclick }, h('span', { class: 'grow' }, label), h('span', { class: 'count' }, note || 'Edit')));
  return [
    h('h1', {}, 'Setup'),
    h('section', {}, h('div', { class: 'title' }, h('h2', {}, 'Test dates'), h('button', { onclick: () => editSession() }, 'Add date')),
      h('ul', { class: 'list' }, sessions().map(s => row(s.name, longDate(s.date), () => editSession(s))))),
    h('section', {}, h('div', { class: 'title' }, h('h2', {}, 'Metrics'), h('button', { onclick: () => editMetric() }, 'Add metric')),
      groups(metrics()).map(([cat, ms]) => [h('h3', {}, cat), h('ul', { class: 'list' }, ms.map(m => row(m.name, m.type === 'tally' ? 'Any reps' : m.type === 'count' ? `${m.volume * L.partCount(m)} reps` : m.attempts > 1 ? `${m.attempts} tries` : '', () => editMetric(m))))]),
      archivedM.length > 0 && h('details', {}, h('summary', {}, `Removed metrics (${archivedM.length})`), h('ul', { class: 'list' }, archivedM.map(m => row(m.name, 'Restore or delete', () => restore('metrics', m)))))),
    h('section', {}, h('div', { class: 'title' }, h('h2', {}, 'Players'), h('button', { onclick: addPlayers }, 'Add players')),
      h('ul', { class: 'list' }, players().map(p => row(p.name, '', () => editPlayer(p)))),
      archivedP.length > 0 && h('details', {}, h('summary', {}, `Removed players (${archivedP.length})`), h('ul', { class: 'list' }, archivedP.map(p => row(p.name, 'Restore or delete', () => restore('players', p)))))),
    h('section', {}, h('h2', {}, 'Coaches'), store.mode === 'local'
      ? h('p', {}, 'Practice mode keeps scores on this device only. Connect the free database (README, step 2) so several coaches can score at once.')
      : [h('p', {}, `You're signed in as ${store.email}. Only the owner can change this list.`),
        h('ul', { class: 'list' }, coaches.map(e => row(e, 'Remove', () => confirmDialog('Remove coach?', `${e} will lose access to the team.`, 'Remove coach', () => store.write([['merge', 'settings', 'access', { emails: coaches.filter(x => x !== e) }]]))))),
        h('button', { onclick: addCoach }, 'Add coach')]),
    h('section', {}, h('h2', {}, 'Team name'), h('ul', { class: 'list' }, row(team || 'Not set', '', editTeam))),
    h('section', {}, h('h2', {}, 'Data'),
      h('div', { class: 'actions' },
        h('button', { onclick: () => saveFile(`player-progress-${today()}.csv`, '\ufeff' + L.csv(store.data), 'text/csv') }, 'Export spreadsheet'),
        h('button', { onclick: exportBackup }, 'Save backup'), h('button', { onclick: importBackup }, 'Restore backup')),
      h('p', { class: 'hint' }, 'These files include player names, so keep them out of your GitHub repo.')),
    store.mode === 'cloud' && h('button', { class: 'plain', onclick: () => (store.pending
      ? confirmDialog('Scores still syncing', 'Signing out now loses scores that haven’t synced from this phone.', 'Sign out anyway', store.signOut) : store.signOut()) }, 'Sign out'),
  ];
}

function editSession(s) {
  const name = h('input', { type: 'text', value: s?.name || `Test ${sessions().length + 1}`, required: true, maxlength: 40 });
  const date = h('input', { type: 'date', value: s?.date || today(), required: true });
  dialog(s ? 'Edit test date' : 'Add test date', close => h('form', { onsubmit: e => {
    e.preventDefault();
    if (!name.value.trim()) return fail('Give the test a name.');
    const id = s?.id || newId();
    if (!store.write([['merge', 'sessions', id, { name: name.value.trim(), date: date.value, created: s?.created || Date.now() }]])) return;
    pickedSession = id;
    close();
    render();
  } }, field('Date', date), field('Name', name),
  h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, s ? 'Save' : 'Add date'),
    s && h('button', { type: 'button', class: 'plain', onclick: () => {
      const mine = all('sheets').filter(x => x.sessionId === s.id);
      const n = mine.reduce((t, x) => t + Object.keys(x.scores || {}).length, 0);
      confirmDialog(`Delete ${s.name}?`, n ? `This permanently deletes the ${n} scores entered on ${longDate(s.date)}. PRs and baselines will be worked out again without them.` : 'No scores have been entered on this date.',
        'Delete date', () => { store.write([...mine.map(x => ['delete', 'sheets', x.id]), ['delete', 'sessions', s.id]]); close(); });
    } }, 'Delete date'))));
}

function editTeam() {
  const input = h('input', { type: 'text', value: store.data.settings.team?.name || '', maxlength: 60 });
  dialog('Team name', close => h('form', { onsubmit: e => { e.preventDefault(); if (store.write([['merge', 'settings', 'team', { name: input.value.trim() }]])) close(); } },
    field('Team name', input), h('button', { class: 'primary wide', type: 'submit' }, 'Save')));
}

function addPlayers() {
  const names = h('textarea', { rows: 4, required: true });
  dialog('Add players', close => h('form', { onsubmit: e => {
    e.preventDefault();
    const have = new Set(all('players').map(p => p.name.toLowerCase()));
    const list = splitNames(names.value), fresh = list.filter(n => !have.has(n.toLowerCase()));
    if (!fresh.length) return fail(list.length ? 'Already on the team. If they were removed, restore them below the player list.' : 'Enter a name.');
    if (store.write(fresh.map(name => ['set', 'players', newId(), { name }]))) close();
  } }, field('Names', names, 'Separate names with commas or new lines.'), h('button', { class: 'primary wide', type: 'submit' }, 'Add players')));
}

function editPlayer(p) {
  const name = h('input', { type: 'text', value: p.name, required: true, maxlength: 40 });
  dialog('Edit player', close => h('form', { onsubmit: e => {
    e.preventDefault();
    if (!name.value.trim()) return fail('Enter a name.');
    if (store.write([['merge', 'players', p.id, { name: name.value.trim() }]])) close();
  } }, field('Name', name), h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, 'Save'),
    h('button', { type: 'button', class: 'plain', onclick: () => { store.write([['merge', 'players', p.id, { archived: true }]]); close(); toast(`Removed ${p.name}. Scores are kept.`); } }, 'Remove player'))));
}

function restore(coll, item) {
  dialog(item.name, close => [
    h('p', {}, 'Restoring brings back all past scores.'),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', onclick: () => { store.write([['merge', coll, item.id, { archived: false }]]); close(); } }, 'Restore'),
      h('button', { class: 'plain', onclick: () => confirmDialog(`Delete ${item.name} for good?`, 'This permanently deletes every score too. It can’t be undone.', 'Delete for good', () => {
        const ops = coll === 'metrics' ? all('sheets').filter(s => s.metricId === item.id).map(s => ['delete', 'sheets', s.id])
          : all('sheets').filter(s => s.scores?.[item.id]).map(s => ['merge', 'sheets', s.id, { scores: { [item.id]: DEL } }]);
        store.write([...ops, ['delete', coll, item.id]]);
        close();
      }) }, 'Delete for good'))]);
}

function addCoach() {
  const input = h('input', { type: 'email', required: true, autocomplete: 'off' });
  dialog('Add coach', close => h('form', { onsubmit: e => {
    e.preventDefault();
    const now = store.data.settings.access?.emails || [];
    if (store.write([['merge', 'settings', 'access', { emails: [...new Set([...now, input.value.trim().toLowerCase()])] }]])) close();
  } }, field('Coach’s email', input, 'They open the app’s web address and sign in with this email.'), h('button', { class: 'primary wide', type: 'submit' }, 'Add coach')));
}

/* ---------- Metric editor ---------- */

function editMetric(m) {
  const locked = m && hasScores(m);
  const show = x => (x == null ? '' : String(Number(x.toFixed(4))));
  const text = (value = '', props = {}) => h('input', { type: 'text', value: value ?? '', autocomplete: 'off', ...props });
  const num = (value, props) => text(value, { inputmode: 'decimal', ...props });
  const cats = [...new Set(all('metrics').map(x => x.category))];
  const total = m?.type === 'count' ? m.volume * L.partCount(m) : 0;
  const f = {
    name: text(m?.name, { required: true, maxlength: 60 }),
    category: text(m?.category, { required: true, maxlength: 30, list: 'cats' }),
    type: select([['count', 'Successes out of a set number (7 of 10)'], ['number', 'A measurement (streak, angle, seconds)'], ['tally', 'Made and missed, any number of reps']], m?.type || 'count', { disabled: locked }),
    volume: num(m?.volume ?? 10), parts: text(m?.parts?.join(', '), { disabled: locked }),
    goalCount: num(m?.type === 'count' && m.goal != null ? L.goalCount(m, total) : ''),
    goalPct: num(m?.type === 'tally' && m.goal != null ? show(m.goal * 100) : ''),
    good: text(m?.labels?.[0] || 'Made'), miss: text(m?.labels?.[1] || 'Missed'),
    unit: text(m?.unit, { maxlength: 8 }), decimals: select([['0', 'Whole numbers'], ['1', '1 decimal place'], ['2', '2 decimal places']], String(m?.decimals ?? 0)),
    direction: select([['higher', 'Higher is better'], ['lower', 'Lower is better'], ['range', 'Inside a range is best']], m?.direction || 'higher'),
    strict: select([['', 'Reach this number'], ['1', 'Beat this number']], m?.strict ? '1' : ''),
    goal: num(m?.type === 'number' ? m.goal : ''), min: text(m?.goalMin), max: text(m?.goalMax),
    attempts: num(m?.attempts ?? 1), keep: select([['best', 'Count the best try'], ['average', 'Count the average']], m?.keep || 'best'),
    teamGoal: num(m?.teamGoal),
  };
  const both = (...x) => h('div', { class: 'pair' }, x);
  const volumeField = field('Reps for each player', f.volume, m ? 'Applies to dates you haven’t scored yet. Dates already scored keep the volume they used.' : null);
  const goalField = field('Goal: how many successes (optional)', f.goalCount);
  const forCount = h('div', {}, volumeField, field('Split into locations (optional)', f.parts, 'For example: Inside, Middle, Outside. The reps above are then for each location.'), goalField);
  const forTally = h('div', {}, both(field('Name for a success', f.good), field('Name for a miss', f.miss)), field('Goal: success rate in % (optional)', f.goalPct));
  const goalOne = both(field('Goal (optional)', f.goal), field('To meet the goal', f.strict));
  const goalRange = both(field('Goal from', f.min), field('Goal to', f.max));
  const keepField = field('With several tries', f.keep);
  const forNumber = h('div', {}, field('What’s better?', f.direction), goalOne, goalRange, both(field('Unit (optional)', f.unit), field('Precision', f.decimals)),
    both(field('Tries for each player', f.attempts), keepField));
  const sync = () => {
    const t = f.type.value, r = f.direction.value === 'range';
    forCount.hidden = t !== 'count'; forTally.hidden = t !== 'tally'; forNumber.hidden = t !== 'number';
    goalOne.hidden = r; goalRange.hidden = !r; keepField.hidden = r;
    const n = splitNames(f.parts.value).length;
    volumeField.querySelector('label').textContent = n ? 'Reps at each location' : 'Reps for each player';
  };
  // Changing the volume keeps the goal at the same percentage unless the coach types a new one.
  let goalTyped = false;
  f.goalCount.addEventListener('input', () => { goalTyped = true; });
  f.volume.addEventListener('input', () => {
    const per = readNumber(f.volume);
    if (!goalTyped && m?.goal != null && m.type === 'count' && per > 0) f.goalCount.value = L.goalCount(m, per * L.partCount(m));
  });
  f.type.addEventListener('change', sync); f.direction.addEventListener('change', sync); f.parts.addEventListener('input', sync);

  const build = () => {
    const out = { name: f.name.value.trim(), category: f.category.value.trim(), type: f.type.value, archived: false };
    if (!out.name || !out.category) throw 'Enter a name and a category.';
    const whole = (input, label, min, max, optional) => {
      const x = readNumber(input);
      if (x == null && optional) return null;
      if (!Number.isInteger(x) || x < min || x > max) throw `${label} must be a whole number from ${min} to ${max}.`;
      return x;
    };
    const real = (input, label) => { const x = readNumber(input); if (Number.isNaN(x)) throw `${label} must be a number.`; return x; };
    if (out.type === 'count') {
      out.volume = whole(f.volume, 'Reps', 1, 200);
      const parts = splitNames(f.parts.value);
      if (parts.length > 9) throw 'Use 9 locations or fewer.';
      if (parts.length) out.parts = parts;
      const all = out.volume * (parts.length || 1);
      const g = whole(f.goalCount, 'Goal', 1, all, true);
      if (g != null) out.goal = m?.goal != null && !goalTyped && m.type === 'count' ? m.goal : g / all;
    } else if (out.type === 'tally') {
      out.labels = [f.good.value.trim() || 'Made', f.miss.value.trim() || 'Missed'];
      const g = real(f.goalPct, 'Goal');
      if (g != null) { if (g <= 0 || g > 100) throw 'Goal must be between 1 and 100%.'; out.goal = g / 100; }
    } else {
      Object.assign(out, { direction: f.direction.value, unit: f.unit.value.trim(), decimals: Number(f.decimals.value), attempts: whole(f.attempts, 'Tries', 1, 20), keep: f.keep.value });
      if (out.direction === 'range') {
        out.keep = 'average';
        const [a, b] = [real(f.min, 'Goal from'), real(f.max, 'Goal to')];
        if (a == null || b == null || a >= b) throw 'Enter the low end and the high end of the range.';
        Object.assign(out, { goalMin: a, goalMax: b });
      } else {
        const g = real(f.goal, 'Goal');
        if (g != null) Object.assign(out, { goal: g, strict: f.strict.value === '1' });
      }
    }
    const t = whole(f.teamGoal, 'Players who should reach the goal', 1, 99, true);
    if (t != null) {
      if (out.goal == null && out.goalMin == null) throw 'Set a goal first, then how many players should reach it.';
      out.teamGoal = t;
    }
    const ms = all('metrics');
    const sameCat = ms.filter(x => x.category === out.category && x.id !== m?.id).map(x => x.order || 0);
    // New metrics go at the end of their category.
    out.order = m && m.category === out.category ? m.order || 0 : sameCat.length ? Math.max(...sameCat) + 1 : Math.max(0, ...ms.map(x => x.order || 0)) + 10;
    return out;
  };

  sync();
  dialog(m ? 'Edit metric' : 'Add metric', close => h('form', { onsubmit: e => {
    e.preventDefault();
    let value;
    try { value = build(); } catch (err) { if (typeof err === 'string') return fail(err); throw err; }
    if (store.write([['set', 'metrics', m?.id || newId(), value]])) { close(); toast(m ? 'Metric saved.' : `Added ${value.name}.`); }
  } },
  h('datalist', { id: 'cats' }, cats.map(c => h('option', { value: c }))),
  field('Name', f.name), field('Category', f.category, 'Pick one you have or type a new one.'),
  field('How is it scored?', f.type, locked ? 'This can’t change now that there are scores. Add a new metric instead.' : null),
  forCount, forTally, forNumber,
  field('Players who should reach the goal (optional)', f.teamGoal, 'Shows a team target on the Team tab.'),
  h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, m ? 'Save' : 'Add metric'),
    m && h('button', { type: 'button', class: 'plain', onclick: () => { store.write([['merge', 'metrics', m.id, { archived: true }]]); close(); toast(`Removed ${m.name}. Past scores are kept.`); } }, 'Remove metric'))));
}

/* ---------- Backup ---------- */

function exportBackup() {
  const { settings, ...rest } = store.data;
  const data = { ...rest, settings: settings.team ? { team: settings.team } : {} }; // coach emails stay out of the file
  saveFile(`player-progress-backup-${today()}.json`, JSON.stringify({ app: 'skills-tracker', version: 1, data }, null, 1), 'application/json');
}

function importBackup() {
  const input = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
    let data;
    try {
      const file = JSON.parse(await input.files[0].text());
      if (file.app !== 'skills-tracker') throw 0;
      data = file.data;
      const ok = x => x && typeof x === 'object' && !Array.isArray(x);
      const good = COLLECTIONS.every(c => ok(data[c]) && Object.values(data[c]).every(ok))
        && [...Object.values(data.players), ...Object.values(data.metrics)].every(x => typeof x.name === 'string')
        && Object.values(data.metrics).every(x => ['count', 'tally', 'number'].includes(x.type) && typeof x.category === 'string')
        && Object.values(data.sessions).every(x => /^\d{4}-\d\d-\d\d$/.test(x.date) && typeof x.name === 'string');
      if (!good) throw 0;
    } catch { return fail('That isn’t a backup file from this app.'); }
    delete data.settings.access;
    const ops = COLLECTIONS.flatMap(c => Object.entries(data[c]).map(([id, v]) => ['set', c, id, v]));
    confirmDialog('Restore backup?', `This brings in ${Object.keys(data.players).length} players and ${Object.keys(data.sessions).length} test dates. Matching scores already here are replaced by the ones in the file.`, 'Restore backup',
      () => { if (store.write(ops)) toast('Backup restored.'); });
  } });
  input.click();
}

/* ---------- Start ---------- */

addEventListener('hashchange', render);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
let queued = false;
const refresh = () => { if (store && !queued) { queued = true; queueMicrotask(() => { queued = false; render(); }); } };
if (firebaseConfig) {
  createCloudStore(firebaseConfig, refresh, fail).then(s => { store = s; render(); }).catch(e => {
    store = { mode: 'cloud', state: 'failed', status: '', error: `Couldn’t reach Firebase. Check your connection and js/firebase-config.js. (${e.message})`, data: { settings: {} } };
    render();
  });
} else {
  store = createLocalStore(refresh, fail);
  render();
}
