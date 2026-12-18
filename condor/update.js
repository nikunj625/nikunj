#!/usr/bin/env node
'use strict';
/*
 * Bring the data forward one session and settle it into the paper journal.
 *
 *   node update.js                  # today, Asia/Kolkata
 *   node update.js --date=...       # one named session
 *   node update.js --no-record      # fetch and merge only
 *
 * Written so the whole daily job is one command: describing the merge steps
 * in prose is how the minute files got truncated once already. Every step
 * here is idempotent and refuses to shrink a file it does not understand.
 */
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

const ROOT = __dirname;
const TMP = fs.mkdtempSync(path.join(require('os').tmpdir(), 'condor-upd-'));
const arg = k => { const h = process.argv.find(a => a.startsWith('--' + k + '=')); return h ? h.split('=')[1] : null; };
const has = k => process.argv.includes('--' + k);
const ist = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const DATE = arg('date') || ist();
const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const log = (...a) => console.log(' ', ...a);

console.log('\nupdate for ' + DATE + '\n' + '='.repeat(60));

/* ---- 1. bhavcopy: append the day's rows, never rewrite the file --------- */
function haveDate(file, d) {
  if (!fs.existsSync(file)) return false;
  // the date is the first field of every row
  return fs.readFileSync(file, 'utf8').includes('\n' + d + ',') ||
         fs.readFileSync(file, 'utf8').startsWith(d + ',');
}
for (const mkt of ['nifty', 'sensex']) {
  const opt = path.join(ROOT, 'data', mkt + 'opt.csv');
  if (haveDate(opt, DATE)) { log(mkt, 'chain: already have ' + DATE); continue; }
  const dir = fs.mkdtempSync(path.join(TMP, mkt + '-'));
  try {
    execFileSync(path.join(ROOT, 'fetch_bhavcopy.sh'), [mkt, DATE, DATE, dir],
                 { cwd: ROOT, stdio: 'pipe' });
  } catch (e) { log(mkt, 'chain: fetch failed —', String(e.message).split('\n')[0]); continue; }
  let added = 0;
  for (const kind of ['opt', 'fut']) {
    const src = path.join(dir, mkt + kind + '.csv'), dst = path.join(ROOT, 'data', mkt + kind + '.csv');
    if (!fs.existsSync(src) || !fs.existsSync(dst)) continue;
    const rows = fs.readFileSync(src, 'utf8').split('\n')
      .filter(l => l.startsWith(DATE + ','));
    if (!rows.length) continue;
    const cur = fs.readFileSync(dst, 'utf8');
    fs.writeFileSync(dst, (cur.endsWith('\n') ? cur : cur + '\n') + rows.join('\n') + '\n');
    added += rows.length;
    log(mkt + kind + ': +' + rows.length + ' rows');
  }
  if (!added) log(mkt, 'chain: nothing published for ' + DATE + ' (holiday, or not out yet)');
}

/* ---- 2. index minutes: merge only whole new sessions -------------------- */
try {
  execFileSync('node', [path.join(ROOT, 'fetch_index_minutes.js'),
                        shift(DATE, -5), shift(DATE, 1), TMP], { cwd: ROOT, stdio: 'pipe' });
} catch (e) { log('minutes: fetch failed —', String(e.message).split('\n')[0]); }
for (const mkt of ['nifty', 'sensex']) {
  const dst = path.join(ROOT, 'data/intraday', mkt + '_1m.json'), src = path.join(TMP, mkt + '_1m.json');
  if (!fs.existsSync(src)) { log(mkt, 'minutes: nothing fetched'); continue; }
  const cur = JSON.parse(fs.readFileSync(dst, 'utf8'));
  const before = Object.keys(cur).length;
  if (before < 200) { log(mkt, 'minutes: REFUSING to merge — the file holds only ' + before +
                          ' days, so it is already damaged. Restore it from git first.'); continue; }
  const nw = JSON.parse(fs.readFileSync(src, 'utf8'));
  const added = [];
  for (const d of Object.keys(nw)) if (!cur[d] && nw[d].length > 300) { cur[d] = nw[d]; added.push(d); }
  if (!added.length) { log(mkt, 'minutes: already current (' + before + ' days)'); continue; }
  fs.writeFileSync(dst, JSON.stringify(cur));
  log(mkt, 'minutes: +' + added.length + ' day(s) ' + added.join(',') + ' -> ' + (before + added.length));
}

/* ---- 3. NIFTY spot reference, derived from the same bars ---------------- */
{
  const f = path.join(ROOT, 'data/nifty_spot.json');
  const spot = JSON.parse(fs.readFileSync(f, 'utf8'));
  const mins = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/intraday/nifty_1m.json'), 'utf8'));
  const seen = new Set(spot.map(x => x.d));
  const add = [];
  for (const d of Object.keys(mins).sort()) {
    if (seen.has(d)) continue;
    const b = mins[d]; if (!b || b.length < 300) continue;
    let h = -Infinity, l = Infinity;
    for (const x of b) { if (x[2] > h) h = x[2]; if (x[3] < l) l = x[3]; }
    add.push({ d, o: b[0][1], h, l, c: b[b.length - 1][4] });
  }
  if (add.length) {
    spot.push(...add); spot.sort((a, b) => a.d < b.d ? -1 : 1);
    fs.writeFileSync(f, JSON.stringify(spot));
    log('nifty spot: +' + add.length + ' day(s) -> ' + spot.length);
  } else log('nifty spot: already current (' + spot.length + ' days)');
}

/* ---- 4. settle the session ---------------------------------------------- */
fs.rmSync(TMP, { recursive: true, force: true });
if (has('no-record')) { console.log('\n--no-record: stopping before the journal.\n'); process.exit(0); }
console.log('');
try {
  execFileSync('node', [path.join(ROOT, 'forward.js'), 'record', '--date=' + DATE],
               { cwd: ROOT, stdio: 'inherit' });
} catch (e) { console.error('record failed:', e.message); process.exit(1); }
console.log('');
