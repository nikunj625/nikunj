#!/usr/bin/env node
'use strict';
/*
 * anatomy.js — one trade, opened up. Everything the desk saw and did, minute
 * by minute, as data a page can draw.
 *
 *   node anatomy.js --date=2026-12-15 --tier=mild --market=nifty
 *   node anatomy.js --all                  # every trade in the forward journal
 *
 * WHY. The desk page shows what a trade EARNED. It does not show how the trade
 * was taken: which strikes, read off which chain, at which minute, against
 * which stop, and where the position's value actually went between entry and
 * exit. Without that the record is a row of numbers you either believe or do
 * not. This emits the whole thing.
 *
 * WHAT IS REAL AND WHAT IS MODELLED, because the two must not be confused:
 *   real        the strikes, the chain they were read from, the underlying's
 *               1-minute path, the expiry settlement, the charges
 *   modelled    the structure's value BETWEEN entry and exit. Each leg holds
 *               the IV backed out of its own 09:15 price while the underlying
 *               walks its true path and time decays. That is what makes a stop
 *               testable at all, and it is why every trigger needs a buffer.
 *               lib/path.js states the error: median ~10-15% of the credit.
 *
 * The payoff curve, by contrast, is arithmetic and exact: at expiry an option
 * is worth its intrinsic value and nothing else.
 */
const fs = require('fs'), path = require('path');
const M = require('./managed');
const P = require('./lib/path');
const regime = require('./lib/regime');

const arg = k => { const h = process.argv.find(a => a.startsWith('--' + k + '=')); return h ? h.split('=')[1] : null; };

function cfgFor(tier, market) {
  const cfg = M.parseArgs(['node', 'managed.js', '--tier=' + tier, '--market=' + market]);
  cfg._min = P.loadMinutes(path.resolve(cfg.minutes));
  cfg._ser = regime.series(cfg._min);
  return cfg;
}

/* P&L per lot at expiry for every underlying level across the wings and a
 * little beyond, so the flat shoulders and the two breakevens are both on the
 * picture. Exact: no model, just intrinsic value. */
function payoff(legs, credit, lot, lo, hi, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const S = lo + (hi - lo) * i / n;
    let v = 0;
    for (const l of legs) v += l.sign * (l.t === 'CE' ? Math.max(0, S - l.K) : Math.max(0, l.K - S));
    out.push([+S.toFixed(0), Math.round((credit - v) * lot)]);
  }
  return out;
}

function anatomy(date, tier, market) {
  const cfg = cfgFor(tier, market);
  const row = M.buildLegs(cfg).find(r => r.date === date);
  if (!row) return { date, tier, market, error: 'no session built for this date' };

  const f = regime.features(cfg._ser, cfg._min, date, cfg.entry);
  const gate = [];
  if (cfg.minVrp  != null) gate.push({ name:'VRP >= ' + cfg.minVrp, read:+row.vrp.toFixed(1),
                                       pass: row.vrp >= cfg.minVrp, unit:'vol pts' });
  if (cfg.maxMom5 != null) gate.push({ name:'5-day momentum <= +' + cfg.maxMom5 + '%',
                                       read:+row.mom5.toFixed(2), pass: row.mom5 <= cfg.maxMom5, unit:'%' });
  if (cfg.maxSkew != null) gate.push({ name:'skew <= ' + cfg.maxSkew, read:+row.skew.toFixed(1),
                                       pass: row.skew <= cfg.maxSkew, unit:'pts' });

  const p = P.valuePath(row, cfg._min, cfg.R);
  if (!p) return { date, tier, market, error: 'no minute path' };
  const i0 = Math.min(cfg.entry, p.length - 30);
  const credit = p[i0].value;
  const scale = cfg.entry === 0 ? 1 : credit / Math.max(row.openVal, 1e-9);
  const tgt = cfg.target != null ? credit * (1 - cfg.target) : null;
  const stp = cfg.stop   != null ? credit * cfg.stop         : null;

  let exitIdx = null, outcome = null;
  for (let i = i0; i < p.length; i++) {
    if (stp != null && p[i].value >= stp + cfg.buffer) { exitIdx = i; outcome = 'stop';   break; }
    if (tgt != null && p[i].value <= tgt - cfg.buffer) { exitIdx = i; outcome = 'target'; break; }
  }
  const expired = exitIdx == null;
  if (expired) { exitIdx = p.length - 1; outcome = cfg.letExpire ? 'expired' : 'close'; }
  const exitVal = outcome === 'stop' ? stp : outcome === 'target' ? tgt : row.closeVal;

  /* The four legs as a broker would list them, priced at the entry minute. */
  const legs = row.legs.map(l => ({
    side: l.sign > 0 ? 'SELL' : 'BUY', type: l.t, strike: l.K,
    price: +(l.px * scale).toFixed(2), iv: +(l.iv * 100).toFixed(1),
    atExpiry: +(l.t === 'CE' ? Math.max(0, row.settle - l.K) : Math.max(0, l.K - row.settle)).toFixed(2),
  }));

  const wings = row.legs.filter(l => l.sign < 0).map(l => l.K);
  const lo = Math.min(...wings) - row.width * 0.6, hi = Math.max(...wings) + row.width * 0.6;

  return {
    date, tier, market, lot: cfg.lot, venue: cfg.venue,
    rule: { shortDelta: cfg.callDelta, wingDelta: cfg.wing,
            entryMinute: '09:' + String(15 + cfg.entry).padStart(2, '0'),
            target: cfg.target, stop: cfg.stop, buffer: cfg.buffer,
            lean: cfg.lean, leanThreshold: cfg.leanThreshold },
    read: { entryIV: +row.entryIV.toFixed(1), rv10: f ? +f.rv10.toFixed(1) : null,
            vrp: +row.vrp.toFixed(1), mom5: +row.mom5.toFixed(2), skew: +row.skew.toFixed(1),
            orRet: +row.orRet.toFixed(2), leaned: row.leaned },
    gate, traded: gate.every(g => g.pass),
    legs, credit: +credit.toFixed(2), width: row.width,
    maxLoss: Math.round((row.width - credit) * cfg.lot),
    breakevens: [ +(row.shortPut - credit).toFixed(0), +(row.shortCall + credit).toFixed(0) ],
    shortPut: row.shortPut, shortCall: row.shortCall,
    stopAt: stp == null ? null : +stp.toFixed(2),
    targetAt: tgt == null ? null : +tgt.toFixed(2),
    entryIdx: i0, exitIdx, outcome,
    exitAt: (outcome === 'stop' || outcome === 'target') ? p[exitIdx].minute : '15:30',
    exitVal: +exitVal.toFixed(2),
    settle: +row.settle.toFixed(2),
    /* The vendor's 1-minute file runs a few flat bars past the 15:30 close and
     * ends on the settlement print. The backtest reads the whole thing, so the
     * stop search above does too; a chart that drew it would show the model
     * decaying to zero after the market had shut. sessionEnd is where to stop
     * DRAWING. It changes no decision. */
    sessionEnd: (() => { let k = p.length - 1; while (k > 0 && p[k].minute > '15:30') k--; return k; })(),
    /* [minute, structure value per unit, underlying] — the whole session, so
     * the chart can show the half hour before entry the desk deliberately sat out. */
    path: p.map(x => [x.minute, +x.value.toFixed(2), +x.underlying.toFixed(1)]),
    payoff: payoff(row.legs, credit, cfg.lot, lo, hi, 120),
  };
}

function main() {
  if (process.argv.includes('--all')) {
    const j = JSON.parse(fs.readFileSync('data/forward/journal.json', 'utf8'));
    const seen = new Set(), out = [];
    for (const e of j.entries) {
      const k = e.date + e.tier + e.market;
      if (seen.has(k)) continue; seen.add(k);
      out.push(anatomy(e.date, e.tier, e.market));
    }
    console.log(JSON.stringify(out, null, 1));
    return;
  }
  const date = arg('date'), tier = arg('tier') || 'mild', market = arg('market') || 'nifty';
  if (!date) { console.error('need --date=YYYY-MM-DD (or --all)'); process.exit(2); }
  console.log(JSON.stringify(anatomy(date, tier, market), null, 1));
}
main();
