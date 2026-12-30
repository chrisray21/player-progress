// Scoring rules: no screens, no storage. Everything here is covered by tests/logic.test.js.
//
// Vocabulary
//   metric : what is measured. type is one of
//              count  - successes out of a set number of reps (7 of 10)
//              tally  - made and missed, any number of reps (caught 28, dropped 2)
//              number - a measurement (streak, angle, seconds)
//   session: a test date
//   sheet  : all scores for one metric on one date. sheet.per is the volume used that
//            day, so changing a metric's volume later never rewrites old scores.
//            sheet.scores[playerId].v is the raw entry.

const EPS = 1e-9;
export const sheetId = (sessionId, metricId) => `${sessionId}__${metricId}`;
export const partCount = m => (m.type === 'count' && m.parts?.length) || 1;
export const defaultPer = m => (m.type === 'count' ? m.volume : m.type === 'number' ? m.attempts || 1 : null);
export const isRange = m => m.type === 'number' && m.direction === 'range';
const lowerWins = m => m.type === 'number' && m.direction === 'lower';

export function fmtNumber(value, decimals = 0) {
  const fixed = value.toFixed(decimals);
  return decimals === 1 ? fixed.replace(/\.0$/, '') : fixed;
}
const pct = v => `${Math.round(v * 100)}%`;
const unitText = m => (!m.unit ? '' : /^[%°]/.test(m.unit) ? m.unit : ` ${m.unit}`);

/** Turn a raw entry into a comparable value, or null if there is nothing to score. */
export function score(metric, per, raw) {
  const v = raw?.v;
  if (!Array.isArray(v)) return null;
  if (metric.type === 'count') {
    if (!v.length || v.some(x => x == null)) return null;
    const total = per * v.length;
    const made = v.reduce((a, b) => a + b, 0);
    if (!total) return null;
    return { value: made / total, made, total, big: String(made), small: `/${total}`, text: `${made} of ${total}` };
  }
  if (metric.type === 'tally') {
    const made = v[0] || 0, missed = v[1] || 0, total = made + missed;
    if (!total) return null;
    return { value: made / total, made, total, big: pct(made / total), small: '', text: `${pct(made / total)} (${made} of ${total})` };
  }
  const tries = v.filter(x => typeof x === 'number' && Number.isFinite(x));
  if (!tries.length) return null;
  const average = metric.keep === 'average' || isRange(metric);
  const value = average ? tries.reduce((a, b) => a + b, 0) / tries.length
    : lowerWins(metric) ? Math.min(...tries) : Math.max(...tries);
  const big = fmtNumber(value, metric.decimals || 0);
  return { value, big, small: '', text: big + unitText(metric) };
}

export function beats(metric, a, b) {
  return lowerWins(metric) ? a < b - EPS : a > b + EPS;
}

/** true / false, or null when the metric has no goal. */
export function meetsGoal(metric, value) {
  if (isRange(metric)) {
    if (metric.goalMin == null || metric.goalMax == null) return null;
    return value >= metric.goalMin - EPS && value <= metric.goalMax + EPS;
  }
  if (metric.goal == null) return null;
  if (lowerWins(metric)) return metric.strict ? value < metric.goal - EPS : value <= metric.goal + EPS;
  return metric.strict ? value > metric.goal + EPS : value >= metric.goal - EPS;
}

/** Successes needed to reach the goal at a given total number of reps. */
export const goalCount = (metric, total) => Math.ceil(metric.goal * total - 1e-6);

export function goalText(metric) {
  if (isRange(metric)) {
    return metric.goalMin == null || metric.goalMax == null ? '' : `Goal ${metric.goalMin} to ${metric.goalMax}${unitText(metric)}`;
  }
  if (metric.goal == null) return '';
  if (metric.type === 'count') {
    const total = metric.volume * partCount(metric);
    return `Goal ${goalCount(metric, total)} of ${total}`;
  }
  if (metric.type === 'tally') return `Goal ${pct(metric.goal)}`;
  const n = `${metric.goal}${unitText(metric)}`;
  if (lowerWins(metric)) return metric.strict ? `Goal under ${n}` : `Goal ${n} or less`;
  return metric.strict ? `Goal over ${n}` : `Goal ${n}`;
}

/** Difference between two scores. better is null when up/down has no good or bad (range metrics, no change). */
export function change(metric, from, to) {
  let delta, text;
  const sign = d => (d > 0 ? '+' : d < 0 ? '−' : '');
  if (metric.type === 'number') {
    const dec = metric.decimals || 0;
    delta = Number((to.value - from.value).toFixed(dec));
    text = sign(delta) + fmtNumber(Math.abs(delta), dec);
  } else if (metric.type === 'count' && from.total === to.total) {
    delta = to.made - from.made;
    text = sign(delta) + Math.abs(delta);
  } else {
    delta = Math.round(to.value * 100) - Math.round(from.value * 100);
    text = `${sign(delta)}${Math.abs(delta)} pts`;
  }
  const better = isRange(metric) || delta === 0 ? null : lowerWins(metric) ? delta < 0 : delta > 0;
  return { delta, text: delta === 0 ? 'Even' : text, better };
}

export const sortSessions = sessions =>
  [...sessions].sort((a, b) => a.date.localeCompare(b.date) || (a.created || 0) - (b.created || 0) || a.id.localeCompare(b.id));

/** One player's history on one metric, oldest first, with baseline, PR and progress worked out. */
export function history(metric, playerId, sessions, sheets) {
  const entries = [];
  for (const session of sortSessions(sessions)) {
    const sheet = sheets[sheetId(session.id, metric.id)];
    const s = sheet && score(metric, sheet.per, sheet.scores?.[playerId]);
    if (s) entries.push({ session, ...s, meets: meetsGoal(metric, s.value) });
  }
  let best = null;
  if (!isRange(metric)) {
    entries.forEach((e, i) => {
      e.newPR = i > 0 && beats(metric, e.value, best.value);
      if (!best || e.newPR) best = e;
    });
  }
  // The first result alone is a baseline, so nothing is highlighted until there is something to beat.
  for (const e of entries) e.isPR = !!best && entries.length > 1 && Math.abs(e.value - best.value) < EPS;
  const baseline = entries[0] || null, latest = entries.at(-1) || null;
  return { entries, baseline, latest, pr: best, change: entries.length > 1 ? change(metric, baseline, latest) : null };
}

/** Players whose best result (or latest, for range metrics) reaches the goal. */
export function reachedGoal(metric, players, sessions, sheets) {
  return players.filter(p => {
    const h = history(metric, p.id, sessions, sheets);
    const e = h.pr || h.latest;
    return e && e.meets;
  });
}

/** Players whose existing entries would not fit if this date's volume became newPer. */
export function volumeConflicts(metric, sheet, newPer) {
  return Object.entries(sheet?.scores || {}).filter(([, s]) => {
    const v = s?.v || [];
    return metric.type === 'count' ? v.some(x => x > newPer) : v.slice(newPer).some(x => x != null);
  }).map(([id]) => id);
}

export function csv(data) {
  // A leading = + - @ in a name would be run as a formula by spreadsheet apps.
  const cell = x => {
    let s = x == null ? '' : String(x);
    if (typeof x === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['Date', 'Session', 'Player', 'Category', 'Metric', 'Score', 'Out of', 'Percent', 'Unit', 'Raw entry', 'Goal met']];
  const sessions = sortSessions(Object.values(data.sessions));
  for (const s of sessions) for (const m of Object.values(data.metrics)) {
    const sheet = data.sheets[sheetId(s.id, m.id)];
    for (const p of Object.values(data.players)) {
      const raw = sheet?.scores?.[p.id];
      const r = sheet && score(m, sheet.per, raw);
      if (!r) continue;
      const met = meetsGoal(m, r.value);
      const isNum = m.type === 'number';
      rows.push([s.date, s.name, p.name, m.category, m.name, isNum ? Number(r.big) : r.made, isNum ? '' : r.total,
        isNum ? '' : Math.round(r.value * 1000) / 10, isNum ? m.unit || '' : '', raw.v.map(x => x ?? '').join(' / '), met == null ? '' : met ? 'Yes' : 'No']);
    }
  }
  return rows.map(r => r.map(cell).join(',')).join('\r\n');
}

export const STARTER_METRICS = [
  { id: 'line-drive-streak', category: 'Hitting', name: 'Line drive streak', type: 'number', direction: 'higher', goal: 10, decimals: 0, attempts: 1, keep: 'best' },
  { id: 'ope', category: 'Hitting', name: 'On-plane efficiency', type: 'number', direction: 'higher', goal: 65, strict: true, unit: '%', decimals: 1, attempts: 1, keep: 'best' },
  { id: 'connection', category: 'Hitting', name: 'Connection', type: 'number', direction: 'range', goalMin: 85, goalMax: 105, unit: '°', decimals: 1, attempts: 1, keep: 'average' },
  { id: 'attack-angle', category: 'Hitting', name: 'Attack angle', type: 'number', direction: 'range', goalMin: 5, goalMax: 10, unit: '°', decimals: 1, attempts: 1, keep: 'average' },
  { id: 'pitches-on-target', category: 'Pitching', name: 'Pitches on target', type: 'count', volume: 5, parts: ['Inside', 'Middle', 'Outside'], goal: 10 / 15, teamGoal: 5 },
  { id: 'balls-blocked', category: 'Catching', name: 'Balls blocked', type: 'count', volume: 10 },
  { id: 'pop-time', category: 'Catching', name: 'Pop time to 2B', type: 'number', direction: 'lower', unit: 's', decimals: 2, attempts: 3, keep: 'best' },
  { id: 'catching-pitchers', category: 'Catching', name: 'Catching our pitchers', type: 'tally', labels: ['Caught', 'Dropped'] },
  { id: 'first-base-throws', category: 'First base', name: 'Throws caught', type: 'count', volume: 10 },
  { id: 'first-base-scoops', category: 'First base', name: 'Scoops', type: 'count', volume: 10 },
  { id: 'ground-balls', category: 'Fielding', name: 'Ground balls, fielded and thrown to 1st', type: 'count', volume: 10 },
  { id: 'fly-balls', category: 'Fielding', name: 'Fly balls caught', type: 'count', volume: 10 },
].map((m, i) => ({ ...m, order: (i + 1) * 10 }));
