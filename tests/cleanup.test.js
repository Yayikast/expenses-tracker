// Daily clean-up of old slip images (cleanOldSlips in slip.gs), against the fake Sheet + Drive.
// Run: node tests/cleanup.test.js
const { createServer } = require('./fake-apps-script');

let fail = 0;
const check = (name, cond, extra) => { if (cond) console.log('ok  ', name); else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); } };

const pad = n => String(n).padStart(2, '0');
const stamp = daysAgo => { const d = new Date(Date.now() - daysAgo * 86400000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };

/** A fresh server with one slip transaction per entry of `ages` (days since it was saved). */
function serverWith(ages) {
  const server = createServer();
  server.run('setup()');
  ages.forEach((age, i) => {
    const f = server.folders.ROOT.createFile();
    server.ctx.rec = { id: 't_s' + i, date: stamp(age).slice(0, 10), type: 'expense', amount: 10 + i, category: 'Food',
      source: 'slip', slip_ref: 'REF' + (1000000000 + i), slip_url: f.getUrl(), created_at: age === null ? '' : stamp(age) };
    server.run('appendRecord_("transactions", rec)');
  });
  return server;
}
const kept = server => server.run('readTable_("transactions")').filter(t => t.slip_url).map(t => t.id);
const trashed = server => Object.values(server.files).filter(f => f.trashed).length;

// 40 slips from the last 10 days + 160 from 100 to 259 days ago
let s = serverWith([...Array(40)].map((_, i) => 10 - i / 10).concat([...Array(160)].map((_, i) => 100 + i)));
check('one daily trigger after setup', s.triggers.filter(t => t === 'cleanOldSlips').length === 1, s.triggers);
s.run('setup()');
check('setup twice does not add a second trigger', s.triggers.filter(t => t === 'cleanOldSlips').length === 1, s.triggers);
let removed = s.run('cleanOldSlips()');
check('older than 60 days and not in newest 150 are removed', removed === 50 && trashed(s) === 50, [removed, trashed(s)]);
check('newest 150 keep their image', kept(s).length === 150 && kept(s).includes('t_s0') && kept(s).includes('t_s149') && !kept(s).includes('t_s150'));
check('transactions themselves stay', s.run('readTable_("transactions")').length === 200);
check('running again removes nothing more', s.run('cleanOldSlips()') === 0 && trashed(s) === 50);

// 170 slips from the last 60 days + 30 old ones: every recent one is kept, even past 150
s = serverWith([...Array(170)].map((_, i) => i / 4).concat([...Array(30)].map((_, i) => 70 + i)));
removed = s.run('cleanOldSlips()');
check('all slips from the last 60 days are kept', removed === 30 && kept(s).length === 170, [removed, kept(s).length]);

// Few slips: nothing removed however old
s = serverWith([400, 500, 600]);
check('fewer than 150 slips: nothing removed', s.run('cleanOldSlips()') === 0 && kept(s).length === 3);

// No created_at (typed into the Sheet by hand): the transaction date is used instead
s = serverWith([...Array(150)].map(() => 5).concat([null]));
removed = s.run('cleanOldSlips()');
check('missing created_at falls back to the slip date', removed === 0, removed);
s = serverWith([...Array(150)].map(() => 5));
s.ctx.rec = { id: 't_old', date: '2020-01-05', type: 'expense', amount: 5, category: 'Food', source: 'slip', slip_url: s.folders.ROOT.createFile().getUrl(), created_at: '' };
s.run('appendRecord_("transactions", rec)');
s.ctx.rec = { id: 't_manual', date: '2020-01-05', type: 'expense', amount: 5, category: 'Food', source: 'manual', slip_url: '', created_at: '' };
s.run('appendRecord_("transactions", rec)');
removed = s.run('cleanOldSlips()');
check('old hand-typed slip removed, manual row untouched', removed === 1 && !kept(s).includes('t_old') && s.run('readTable_("transactions")').length === 152, removed);

// Photos left in _pending (app closed mid-review) are cleared after a day
{
  const s = serverWith([]);
  const pendingId = s.run('folderId_(CONFIG.PENDING_FOLDER_NAME)');
  const pending = s.folders[pendingId];
  const old = pending.createFile(), fresh = pending.createFile();
  old.created = new Date(Date.now() - 25 * 3600 * 1000);
  const saved = s.folders.ROOT.createFile(); saved.created = new Date(Date.now() - 400 * 86400000);
  s.run('cleanOldSlips()');
  check('pending photo over a day old is trashed', old.trashed);
  check('pending photo from today is kept (you may still be reviewing it)', !fresh.trashed);
  check('files outside _pending are not touched', !saved.trashed);
}

console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
process.exit(fail ? 1 : 0);
