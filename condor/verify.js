#!/usr/bin/env node
'use strict';
/*
 * verify.js — re-run every published number and check it still comes out.
 *
 *   node verify.js            # run every claim, print PASS/FAIL, exit 1 on any FAIL
 *   node verify.js --list     # just list what is checked
 *   node verify.js --bless    # rewrite EXPECTED from the current run (use only
 *                             # after you have read the diff and agree with it)
 *
 * WHY THIS EXISTS. Every figure in README.md and in the desk's JUDGE.md is the
 * output of a command. Both the data and the code underneath those commands
 * move: the bhavcopy gets another session appended, a tier gets retuned, a
 * filter is added. When that happens the prose silently stops describing the
 * program. This file is the tripwire. It pins the data fingerprint AND the
 * numbers, so a change shows up as a named failure instead of as a document
 * that is quietly wrong.
 *
 * A FAIL is not automatically a bug. Appending a session legitimately moves
 * every total. The point is that you then have to look, decide, and either fix
 * the code or re-bless the number and update the prose in the same commit.
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const EXPECTED_FILE = path.join(HERE, 'verify.expected.json');

/* ---------- the data fingerprint ------------------------------------------ */
/* Row count and first/last date, not a checksum of the whole file: a checksum
 * tells you something moved, these tell you what. */
function csvFingerprint(rel) {
  const txt = fs.readFileSync(path.join(HERE, rel), 'utf8').trim().split('\n');
  const dates = txt.map(l => l.slice(0, 10));
  return { rows: txt.length, first: dates[0], last: dates[dates.length - 1],
           md5: crypto.createHash('md5').update(txt.join('\n')).digest('hex').slice(0, 12) };
}
function jsonDatesFingerprint(rel, key) {
  const a = JSON.parse(fs.readFileSync(path.join(HERE, rel), 'utf8'));
  const ds = (Array.isArray(a) ? a.map(r => r[key]) : Object.keys(a)).map(String).sort();
  return { rows: ds.length, first: ds[0], last: ds[ds.length - 1] };
}

/* ---------- the runs ------------------------------------------------------ */
function run(script, args) {
  const out = execFileSync('node', [path.join(HERE, script), ...args, '--json'],
                           { cwd: HERE, maxBuffer: 1 << 28, encoding: 'utf8' });
  return JSON.parse(out);
}
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));

/* Net per TRADED session is the only fair way to read a gate against its
 * ungated twin: the gate's whole job is to trade less, so a total flatters the
 * twin automatically. This is the number the cross-check page reports. */
function perSession(r) {
  const n = r.trades.length;
  return { sessions: n, netPerSession: Math.round(r.trades.reduce((s, t) => s + t.pnl, 0) / n) };
}

/* The SENSEX cross-check arms. These mirror the DESK's books (condordesk), not
 * this repo's tiers, which are tuned differently on purpose — that is the whole
 * point of the cross-check, two independent parameterisations of one rule.
 * Held to expiry, no stop, no target, no lean, because BSE publishes no
 * intraday option prices and the desk cannot lean or stop without them. */
const XC = {
  safe:       ['--callDelta=0.20', '--putDelta=0.20', '--wing=0.05', '--minVrp=16', '--maxMom5=2'],
  mild:       ['--callDelta=0.35', '--putDelta=0.35', '--wing=0.08', '--maxMom5=2'],
  aggressive: ['--callDelta=0.40', '--putDelta=0.40', '--wing=0.20', '--maxMom5=2'],
};
const XC_BASE = ['--market=sensex', '--notarget', '--nostop', '--nolean'];
const xcUngated = k => XC[k].filter(a => !/^--(minVrp|maxMom5|maxSkew)=/.test(a)).concat('--nofilter');

/* The README's "Maximum return" table predates --aggressive becoming an alias
 * for --tier=aggressive (which gates and leans). These flags are what that
 * table actually measured, kept here so the table stays checkable. */
const LEGACY_AGG = {
  nifty:  ['--market=nifty',  '--callDelta=0.35', '--putDelta=0.35', '--wing=0.20', '--entry=30'],
  sensex: ['--market=sensex', '--callDelta=0.40', '--putDelta=0.40', '--wing=0.15', '--entry=15'],
};
const LEGACY_BASE = ['--notarget', '--stop=1.5', '--nofilter', '--nolean'];

const SUMMARY_KEYS = ['sessions', 'accuracyReference', 'accuracyNet', 'net',
                      'profitFactor', 'maxDrawdown', 'worst', 'maxMargin'];

function collect() {
  const got = {};

  got['data/niftyopt.csv']   = csvFingerprint('data/niftyopt.csv');
  got['data/sensexopt.csv']  = csvFingerprint('data/sensexopt.csv');
  got['data/sensexfut.csv']  = csvFingerprint('data/sensexfut.csv');
  got['data/nifty_spot.json'] = jsonDatesFingerprint('data/nifty_spot.json', 'd');

  got['backtest.js'] = pick(run('backtest.js', []).summary,
    ['tradingDays', 'totalPnl', 'winRatePct', 'profitFactor', 'maxDrawdown',
     'worstDay', 'marginPerLot', 'maxMarginPerLot', 'firstHalfPnl', 'secondHalfPnl']);

  got['managed.js (default, SENSEX)'] = pick(run('managed.js', []).summary, SUMMARY_KEYS);
  /* The three-book table in README's "Three books" section. --aggressive is an
   * alias for --tier=aggressive, so those two rows cover it as well. */
  for (const m of ['nifty', 'sensex'])
    for (const t of ['safe', 'mild', 'aggressive'])
      got[`managed.js --tier=${t} --market=${m}`] =
        pick(run('managed.js', [`--market=${m}`, `--tier=${t}`]).summary, SUMMARY_KEYS);

  for (const m of ['nifty', 'sensex']) {
    got[`README max-return table, ${m.toUpperCase()}`] =
      pick(run('managed.js', [...LEGACY_AGG[m], ...LEGACY_BASE]).summary, SUMMARY_KEYS);
  }

  for (const k of Object.keys(XC)) {
    got[`cross-check SENSEX ${k}`] =
      perSession(run('managed.js', [...XC_BASE, ...XC[k]]));
    got[`cross-check SENSEX ${k}-nogate`] =
      perSession(run('managed.js', [...XC_BASE, ...xcUngated(k)]));
  }

  /* Structural, not a P&L: the two books must never want margin on the same
   * day, or one pool cannot cover both and every sizing number is wrong. */
  const dn = run('managed.js', [...LEGACY_AGG.nifty,  ...LEGACY_BASE]).trades.map(t => t.date);
  const ds = run('managed.js', [...LEGACY_AGG.sensex, ...LEGACY_BASE]).trades.map(t => t.date);
  const overlap = dn.filter(d => ds.includes(d));
  got['NIFTY and SENSEX books share no session'] =
    { niftySessions: dn.length, sensexSessions: ds.length, overlap: overlap.length };

  return got;
}

/* ---------- compare ------------------------------------------------------- */
function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--list')) {
    const e = JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8'));
    Object.keys(e).forEach(k => console.log('  ' + k));
    return;
  }
  const got = collect();
  if (argv.includes('--bless')) {
    fs.writeFileSync(EXPECTED_FILE, JSON.stringify(got, null, 2) + '\n');
    console.log('blessed ' + Object.keys(got).length + ' claims into ' + EXPECTED_FILE);
    return;
  }
  if (!fs.existsSync(EXPECTED_FILE)) {
    console.error('no ' + EXPECTED_FILE + ' — run: node verify.js --bless'); process.exit(2);
  }
  const want = JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8'));
  if (argv.includes('--json')) {
    const claims = Object.keys(want).map(k => {
      const a = want[k], b = got[k] || {};
      const fields = Object.keys(a).map(f => ({ field: f, expected: a[f], got: b[f],
                                                pass: JSON.stringify(a[f]) === JSON.stringify(b[f]) }));
      return { claim: k, pass: fields.every(f => f.pass), fields };
    });
    console.log(JSON.stringify({ ranAt: new Date().toISOString(),
                                 passed: claims.filter(c => c.pass).length,
                                 total: claims.length, claims }, null, 1));
    process.exit(claims.every(c => c.pass) ? 0 : 1);
  }
  let fails = 0;
  const width = Math.max(...Object.keys(want).map(k => k.length));
  for (const k of Object.keys(want)) {
    const a = want[k], b = got[k];
    if (b === undefined) { console.log('MISSING  ' + k); fails++; continue; }
    const bad = Object.keys(a).filter(f => JSON.stringify(a[f]) !== JSON.stringify(b[f]));
    if (!bad.length) { console.log('PASS     ' + k); continue; }
    fails++;
    console.log('FAIL     ' + k.padEnd(width));
    bad.forEach(f => console.log('           ' + f + ': expected ' +
                                 JSON.stringify(a[f]) + ', got ' + JSON.stringify(b[f])));
  }
  const extra = Object.keys(got).filter(k => !(k in want));
  extra.forEach(k => console.log('NEW      ' + k + '  (not in expected; --bless to adopt)'));
  console.log('\n' + (Object.keys(want).length - fails) + '/' + Object.keys(want).length +
              ' claims reproduce' + (fails ? '  — ' + fails + ' FAILED' : ''));
  process.exit(fails ? 1 : 0);
}
main();
