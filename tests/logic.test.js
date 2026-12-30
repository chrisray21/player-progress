// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_METRICS, score, history, meetsGoal, goalText, change, reachedGoal, volumeConflicts, csv, sheetId } from '../js/logic.js';

const M = Object.fromEntries(STARTER_METRICS.map(m => [m.id, m]));
const sessions = [
  { id: 'c', date: '2027-02-20', name: 'Day 3' },
  { id: 'a', date: '2027-01-09', name: 'Day 1' },
  { id: 'b', date: '2027-01-30', name: 'Day 2' },
];
// rows: [sessionId, per, v]
const sheets = (metric, rows, pid = 'p1') => Object.fromEntries(rows.map(([s, per, v]) =>
  [sheetId(s, metric.id), { per, scores: { [pid]: { v } } }]));
const hist = (id, rows) => history(M[id], 'p1', sessions, sheets(M[id], rows));

test('line drives: 3 at baseline then 7 is improved by 4 and a new PR', () => {
  const h = hist('line-drive-streak', [['a', 1, [3]], ['b', 1, [7]]]);
  assert.equal(h.change.text, '+4');
  assert.equal(h.change.better, true);
  assert.equal(h.pr.value, 7);
  assert.deepEqual(h.entries.map(e => e.newPR), [false, true]);
});
test('baseline is the earliest date even if entered out of order, and a missed day is skipped', () => {
  const h = hist('fly-balls', [['c', 10, [9]], ['b', 10, [4]]]);
  assert.equal(h.baseline.session.id, 'b');
  assert.equal(h.change.text, '+5');
});
test('a later drop keeps the older PR', () => {
  const h = hist('fly-balls', [['a', 10, [5]], ['b', 10, [8]], ['c', 10, [6]]]);
  assert.equal(h.pr.made, 8);
  assert.deepEqual(h.entries.map(e => e.isPR), [false, true, false]);
  assert.equal(h.change.text, '+1');
});
test('a single result is a baseline, not a highlighted PR; zero is a real score', () => {
  const h = hist('fly-balls', [['a', 10, [0]]]);
  assert.equal(h.pr.made, 0);
  assert.equal(h.entries[0].isPR, false);
  assert.equal(h.change, null);
});
test('changed volume compares by percentage: 4 of 5 beats 7 of 10', () => {
  const h = hist('ground-balls', [['a', 10, [7]], ['b', 5, [4]]]);
  assert.equal(h.pr.text, '4 of 5');
  assert.equal(h.change.text, '+10 pts');
});
test('changing the metric volume leaves old scores alone', () => {
  const m = { ...M['ground-balls'], volume: 5 };
  assert.equal(history(m, 'p1', sessions, sheets(m, [['a', 10, [7]]])).latest.text, '7 of 10');
});
test('pitching totals three locations; goal is 10 of 15', () => {
  const m = M['pitches-on-target'];
  assert.equal(goalText(m), 'Goal 10 of 15');
  assert.equal(meetsGoal(m, score(m, 5, { v: [4, 3, 3] }).value), true);
  assert.equal(meetsGoal(m, score(m, 5, { v: [3, 3, 3] }).value), false);
  assert.equal(score(m, 5, { v: [4, null, 3] }), null);
  assert.equal(goalText({ ...m, volume: 4 }), 'Goal 8 of 12');
});
test('pop time keeps the fastest throw and faster is better', () => {
  const h = hist('pop-time', [['a', 3, [2.31, 2.24, null]], ['b', 3, [2.2, 2.1, 2.15]]]);
  assert.equal(h.baseline.text, '2.24 s');
  assert.equal(h.change.text, '−0.14');
  assert.equal(h.change.better, true);
  assert.equal(h.pr.text, '2.10 s');
});
test('range metrics have no PR and no good/bad direction, only in or out', () => {
  const h = hist('attack-angle', [['a', 1, [16]], ['b', 1, [12]], ['c', 1, [10]]]);
  assert.equal(h.pr, null);
  assert.ok(h.entries.every(e => !e.isPR && !e.newPR));
  assert.equal(h.change.better, null);
  assert.deepEqual(h.entries.map(e => e.meets), [false, false, true]);
});
test('OPE must be over 65, not equal', () => {
  assert.equal(meetsGoal(M.ope, 65), false);
  assert.equal(meetsGoal(M.ope, 65.1), true);
});
test('catching pitchers compares catch rate across different pitch counts', () => {
  const h = hist('catching-pitchers', [['a', null, [24, 6]], ['b', null, [27, 3]]]);
  assert.equal(h.change.text, '+10 pts');
  assert.equal(score(M['catching-pitchers'], null, { v: [0, 0] }), null);
});
test('team goal counts pitchers whose best day reached the goal', () => {
  const m = M['pitches-on-target'];
  const s = { [sheetId('a', m.id)]: { per: 5, scores: { x: { v: [5, 5, 0] }, y: { v: [1, 1, 1] } } },
    [sheetId('b', m.id)]: { per: 5, scores: { x: { v: [2, 2, 2] } } } };
  assert.deepEqual(reachedGoal(m, [{ id: 'x' }, { id: 'y' }], sessions, s).map(p => p.id), ['x']);
});
test('volume cannot drop below a recorded score', () => {
  const sheet = { scores: { x: { v: [7] }, y: { v: [4] } } };
  assert.deepEqual(volumeConflicts(M['fly-balls'], sheet, 5), ['x']);
  assert.deepEqual(volumeConflicts(M['pop-time'], { scores: { x: { v: [2.1, 2.2, 2.3] }, y: { v: [2.1, null, null] } } }, 2), ['x']);
});
test('no floating point noise in changes', () => {
  assert.equal(change(M['pop-time'], { value: 2.3 }, { value: 2.1 }).text, '−0.20');
  assert.equal(change(M['pop-time'], { value: 0.3 }, { value: 0.1 + 0.2 }).text, 'Even');
});
test('spreadsheet export escapes commas and formula-like names', () => {
  const m = M['fly-balls'];
  const out = csv({ sessions: { a: sessions[1] }, metrics: { m }, players: { p1: { id: 'p1', name: '=A,1' } }, sheets: sheets(m, [['a', 10, [7]]]) });
  assert.match(out, /"'=A,1"/);
  assert.match(out, /,7,10,70,/);
});
