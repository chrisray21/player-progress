// Draws one player's progress as an image that can be texted to a parent.
import { history, goalText, isRange } from './logic.js';
import { shortDate, longDate } from './ui.js';

export async function drawReport({ team, player, metrics, sessions, sheets }) {
  await document.fonts.load('40px Anton');
  const rows = metrics.map(m => ({ m, h: history(m, player.id, sessions, sheets) })).filter(r => r.h.latest);
  const W = 1080, PAD = 56, ROW = 132, HEAD = 268, CAT = 74;
  const cats = [...new Set(rows.map(r => r.m.category))];
  const H = HEAD + cats.length * CAT + rows.length * ROW + 90;
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const c = canvas.getContext('2d');
  const sans = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const text = (s, x, y, font, color, align = 'left', max) => {
    c.font = font; c.fillStyle = color; c.textAlign = align;
    if (max && c.measureText(s).width > max) {
      while (s.length > 1 && c.measureText(s + '…').width > max) s = s.slice(0, -1);
      s = s.trimEnd() + '…';
    }
    c.fillText(s, x, y);
  };
  c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#12402f'; c.fillRect(0, 0, W, HEAD - 60);
  text(player.name, PAD, 122, '84px Anton', '#fff', 'left', W - PAD * 2);
  const dates = rows.flatMap(r => r.h.entries.map(e => e.session.date)).sort();
  const span = !dates.length ? '' : dates[0] === dates.at(-1) ? longDate(dates[0]) : `${longDate(dates[0])} to ${longDate(dates.at(-1))}`;
  text([team, span].filter(Boolean).join(', '), PAD, 172, `32px ${sans}`, '#cfe0d7', 'left', W - PAD * 2);

  const X = { first: 580, last: 725, pr: 862, change: W - PAD };
  const label = `26px ${sans}`;
  text('First', X.first, HEAD - 14, label, '#52605a', 'right');
  text('Latest', X.last, HEAD - 14, label, '#52605a', 'right');
  text('PR', X.pr, HEAD - 14, label, '#52605a', 'right');
  text('Change', X.change, HEAD - 14, label, '#52605a', 'right');

  let y = HEAD;
  for (const cat of cats) {
    text(cat, PAD, y + 52, '38px Anton', '#12402f');
    y += CAT;
    for (const { m, h } of rows.filter(r => r.m.category === cat)) {
      c.fillStyle = '#d5ddd8'; c.fillRect(PAD, y, W - PAD * 2, 2);
      text(m.name.split(',')[0], PAD, y + 54, `600 32px ${sans}`, '#17211c', 'left', 420);
      const met = h.latest.meets ? (isRange(m) ? 'In range on ' : 'Goal met on ') + shortDate(h.latest.session.date) : goalText(m);
      if (met) text(met, PAD, y + 96, `26px ${sans}`, h.latest.meets ? '#17693f' : '#52605a', 'left', 420);
      const cell = (e, x) => {
        c.font = '44px Anton';
        const small = e.small ? (c.font = `26px ${sans}`, c.measureText(e.small).width) : 0;
        if (small) text(e.small, x, y + 82, `26px ${sans}`, '#52605a', 'right');
        text(e.big, x - small - (small ? 3 : 0), y + 82, '44px Anton', '#17211c', 'right');
      };
      cell(h.baseline, X.first);
      cell(h.latest, X.last);
      if (h.pr) {
        if (h.latest.newPR) { c.fillStyle = '#f7c62f'; c.fillRect(X.pr - 116, y + 24, 128, 84); }
        cell(h.pr, X.pr);
      }
      if (h.change) text(h.change.text, X.change, y + 82, '40px Anton', h.change.better ? '#17693f' : '#17211c', 'right');
      y += ROW;
    }
  }
  text('A gold PR was set on the latest test. "pts" means percentage points.', PAD, H - 34, `24px ${sans}`, '#52605a');
  return new Promise(done => canvas.toBlob(done, 'image/png'));
}
