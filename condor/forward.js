#!/usr/bin/env node
'use strict';
/*
 * Forward paper trading.
 *
 *   node forward.js plan                  what to do today, before the open
 *   node forward.js record --date=...     settle a session into the journal
 *   node forward.js journal               the running paper record
 *
 * The backtest and the journal share one code path: `record` runs exactly the
 * functions managed.js runs, on a day that was not in the sample the books
 * were chosen on. Nothing here can see past 09:15 when it picks a strike, or
 * past the entry minute when it applies a gate.
 */
const fs = require('fs'), path = require('path');
const M = require('./managed');
const P = require('./lib/path');
const chain = require('./lib/chain');
const regime = require('./lib/regime');

const JOURNAL = 'data/forward/journal.json';
const TIERS = ['safe', 'mild', 'aggressive'];
const MARKETS = ['nifty', 'sensex'];
const L = n => (n < 0 ? '-Rs' : 'Rs') + Math.abs(Math.round(n)).toLocaleString('en-IN');
const arg = k => { const h = process.argv.find(a => a.startsWith('--' + k + '=')); return h ? h.split('=')[1] : null; };
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

function loadJournal() {
  try { return JSON.parse(fs.readFileSync(JOURNAL, 'utf8')); }
  catch { return { started: istToday(), entries: [] }; }
}
function saveJournal(j) {
  fs.mkdirSync(path.dirname(JOURNAL), { recursive: true });
  j.entries.sort((a, b) => (a.date + a.tier + a.market) < (b.date + b.tier + b.market) ? -1 : 1);
  fs.writeFileSync(JOURNAL, JSON.stringify(j, null, 1));
}

/* Expiries the chain already lists, so the calendar is the exchange's, not a
 * guess about which weekday expiry falls on. */
function expiries(market) {
  const by = chain.load(path.resolve(M.MARKETS[market].data));
  const last = Object.keys(by).sort().pop();
  return { asOf: last, dates: Object.keys(by[last]).sort() };
}

function cfgFor(tier, market) {
  const argv = ['node', 'managed.js', '--tier=' + tier, '--market=' + market];
  const cfg = M.parseArgs(argv);
  cfg._min = P.loadMinutes(path.resolve(cfg.minutes));
  cfg._ser = regime.series(cfg._min);
  return cfg;
}

/* ---- plan ---------------------------------------------------------------- */
function plan() {
  const today = arg('date') || istToday();
  console.log('\n' + '='.repeat(78));
  console.log('FORWARD PLAN for ' + today);
  console.log('='.repeat(78));
  let anything = false;
  for (const market of MARKETS) {
    const e = expiries(market);
    const isExpiry = e.dates.includes(today);
    const next = e.dates.find(d => d >= today);
    console.log('\n' + market.toUpperCase() + '   chain as of ' + e.asOf +
                '   next expiry ' + (next || 'unknown'));
    if (!isExpiry) { console.log('  not an expiry day — no position'); continue; }
    anything = true;
    const cfg0 = cfgFor('safe', market);
    const f = regime.features(cfg0._ser, cfg0._min, today, cfg0.entry);
    for (const tier of TIERS) {
      const c = cfgFor(tier, market);
      console.log('\n  ' + c.tierLabel);
      console.log('    enter 09:' + (15 + c.entry) + '  sell ' + c.callDelta + 'd call and ' +
                  c.putDelta + 'd put, buy ' + c.wing + 'd wings on both sides');
      console.log('    exit:  ' + (c.target != null
        ? 'take ' + (c.target * 100) + '% of the credit' : 'hold to the close') +
        ', stop at ' + c.stop + 'x the credit, otherwise let it expire');
      console.log('    lean:  if the index is more than ' + (c.leanThreshold * 100).toFixed(1) +
                  '% from its 09:15 print at entry, move the side it moved TOWARD out by ' +
                  c.lean + ' delta; leave the other side alone');
      const gates = [];
      if (c.minVrp  != null) gates.push('entry IV minus 10-day realised vol is at least ' + c.minVrp);
      if (c.maxMom5 != null) gates.push('5-day index momentum is at most +' + c.maxMom5 + '%');
      if (c.maxSkew != null) gates.push('put IV minus call IV is at most ' + c.maxSkew);
      console.log('    trade only if: ' + (gates.length ? gates.join(', and ') : 'always trade'));
      if (f) {
        const known = [];
        known.push('5-day momentum ' + f.mom5.toFixed(2) + '%' +
          (c.maxMom5 != null ? (f.mom5 > c.maxMom5 ? '  SIT OUT' : '  pass') : ''));
        known.push('10-day realised vol ' + f.rv10.toFixed(1) + '%');
        if (c.minVrp != null) known.push('needs entry IV >= ' + (f.rv10 + c.minVrp).toFixed(1) + '% to trade');
        console.log('    known now:  ' + known.join('  |  '));
      } else {
        console.log('    known now:  no regime reading (index history not loaded through ' + today + ')');
      }
    }
  }
  if (!anything) console.log('\nNothing to trade today. Both books only hold positions on their own expiry day.');
  console.log('');
}

/* ---- record -------------------------------------------------------------- */
function record() {
  const date = arg('date') || istToday();
  const j = loadJournal();
  let wrote = 0;
  for (const market of MARKETS) for (const tier of TIERS) {
    const cfg = cfgFor(tier, market);
    const all = M.buildLegs(cfg);
    const row = all.find(r => r.date === date);
    if (!row) continue;
    const key = e => e.date === date && e.tier === tier && e.market === market;
    j.entries = j.entries.filter(e => !key(e));
    if (row.gated) {
      j.entries.push({ date, tier, market, traded: false, reason: row.gated,
        vrp: row.vrp, mom5: row.mom5, skew: row.skew });
      wrote++;
      console.log(date + '  ' + tier.padEnd(11) + market.padEnd(7) + 'SAT OUT — ' + row.gated);
      continue;
    }
    const t = M.run(cfg, [row], cfg._min, 0)[0];
    if (!t) continue;
    j.entries.push({ date, tier, market, traded: true, ...t });
    wrote++;
    console.log(date + '  ' + tier.padEnd(11) + market.padEnd(7) +
      'short ' + t.shortPut + '/' + t.shortCall + '  credit ' + t.credit +
      '  ' + t.outcome.padEnd(8) + ' at ' + t.exitAt +
      '  net ' + L(t.pnl) + '  margin ' + L(t.margin));
  }
  if (!wrote) { console.log('Nothing to record for ' + date + ' — not an expiry day, or no data for it yet.'); return; }
  saveJournal(j);
  console.log('\n' + wrote + ' row(s) written to ' + JOURNAL);
}

/* ---- journal ------------------------------------------------------------- */
function journal() {
  const j = loadJournal();
  if (!j.entries.length) { console.log('\nNo forward sessions recorded yet. Journal starts ' + j.started + '.\n'); return; }
  console.log('\nFORWARD PAPER RECORD   started ' + j.started + '\n');
  console.log('  date        tier        market   outcome      credit       net      margin');
  for (const e of j.entries) {
    if (!e.traded) { console.log('  ' + e.date + '  ' + e.tier.padEnd(11) + e.market.padEnd(8) +
      'sat out (' + e.reason + ')'); continue; }
    console.log('  ' + e.date + '  ' + e.tier.padEnd(11) + e.market.padEnd(8) +
      e.outcome.padEnd(10) + String(e.credit).padStart(8) + L(e.pnl).padStart(11) + L(e.margin).padStart(12));
  }
  console.log('\n  tier         market   traded  satOut   won    acc       net   peak margin');
  for (const tier of TIERS) for (const market of MARKETS) {
    const g = j.entries.filter(e => e.tier === tier && e.market === market);
    if (!g.length) continue;
    const t = g.filter(e => e.traded), w = t.filter(e => e.pnl > 0).length;
    const net = t.reduce((s, e) => s + e.pnl, 0);
    const mx = t.length ? Math.max(...t.map(e => e.margin)) : 0;
    console.log('  ' + tier.padEnd(13) + market.padEnd(9) + String(t.length).padStart(5) +
      String(g.length - t.length).padStart(8) + String(w).padStart(6) +
      (t.length ? (100 * w / t.length).toFixed(0) + '%' : '  -').padStart(7) +
      L(net).padStart(10) + L(mx).padStart(14));
  }
  console.log('');
}

const cmd = process.argv[2] || 'plan';
if (cmd === 'plan') plan();
else if (cmd === 'record') record();
else if (cmd === 'journal') journal();
else { console.error('usage: forward.js [plan|record|journal] [--date=YYYY-MM-DD]'); process.exit(2); }
