#!/usr/bin/env node
'use strict';
/*
 * Intraday-MANAGED short premium: the version that reaches a high win rate.
 *
 *   node managed.js                               # the high-accuracy rule
 *   node managed.js --aggressive                  # the return-maximising rule
 *   node managed.js --market=nifty --aggressive --capital=1000000
 *   node managed.js --callDelta=0.125 --putDelta=0.125 --wing=0.005 \
 *                   --target=0.35 --stop=2 --entry=15
 *   node managed.js --stress                      # the same rule under doubt
 *   node managed.js --capital=10000000            # sized
 *
 * The difference from backtest.js is that the position is not simply held to
 * 15:30. It is closed when it can be bought back for (1 - target) x the credit,
 * or when it costs stop x the credit, whichever the real 1-minute path reaches
 * first. That single change takes the win rate from about 65% to the low 90s.
 * It does NOT make more money; it makes money more often and in smaller pieces.
 *
 * MEASUREMENT. Two win rates are printed, because they differ and the
 * difference is the whole reason published "accuracy" figures look so high:
 *
 *   accuracy (reference)  winning days / (winning + losing days), GROSS of
 *                         charges, days that booked nothing excluded. This is
 *                         how Sensibull computes the badge on a verified
 *                         profile, per its own shipped tooltip.
 *   accuracy (net)        the same count after charges.
 *
 * EXECUTION BUFFER. The structure must clear its trigger by --buffer index
 * points before the fill is believed, because the value path is a model. The
 * default of 10 points is roughly the median calibration error.
 */
const path = require('path');
const chain = require('./lib/chain');
const costs = require('./lib/costs');
const P = require('./lib/path');

const MARKETS = {
  sensex: { venue:'BSE', lot:20, R:chain.R_FUTURE, slippage:2,
            data:'data/sensexopt.csv', ref:'data/sensexfut.csv', refKind:'futures',
            minutes:'data/intraday/sensex_1m.json', brokenExpiryClose:true,
            minVolume:200000, wingVolume:5000 },
  nifty:  { venue:'NSE', lot:75, R:chain.R_INDEX, slippage:1,
            data:'data/niftyopt.csv', ref:'data/nifty_spot.json', refKind:'spot',
            minutes:'data/intraday/nifty_1m.json', brokenExpiryClose:false,
            minVolume:100000, wingVolume:20000 },
};
const STT_EXERCISE = 0.00125;
const SPLIT = '2026-06-18';
const sum = a => a.reduce((s, x) => s + x, 0);

function parseArgs(argv) {
  const a = { market:'sensex', callDelta:0.30, putDelta:0.30, wing:0.015,
              target:0.20, stop:2.0, entry:15, buffer:10, deltaTol:0.06, aggressive:false,
              capital:0, util:0.5, stress:false, json:false, letExpire:true };
  for (let i = 2; i < argv.length; i++) {
    const [k, v] = argv[i].replace(/^--/, '').split('=');
    if (k === 'stress') { a.stress = true; continue; }
    if (k === 'json')   { a.json = true; continue; }
    if (k === 'nostop')   { a.stop = null; continue; }
    if (k === 'notarget') { a.target = null; continue; }
    if (k === 'aggressive') { a.aggressive = true; continue; }
    if (k === 'delta')  { a.callDelta = a.putDelta = +v; continue; }
    if (k in a) a[k] = isNaN(+v) ? v : +v;
  }
  const key = String(a.market).toLowerCase();
  const m = MARKETS[key];
  if (!m) throw new Error('unknown --market (sensex | nifty)');
  if (a.aggressive) Object.assign(a, key === 'nifty'
    ? { callDelta:0.35, putDelta:0.35, wing:0.20, target:null, stop:1.5, entry:30 }
    : { callDelta:0.40, putDelta:0.40, wing:0.15, target:null, stop:1.5, entry:15 });
  return Object.assign({}, m, a);
}

/* Candidate expiry-day positions with every leg fully specified. */
function buildLegs(cfg) {
  const by = chain.load(path.resolve(cfg.data));
  const ref = cfg.refKind === 'futures'
    ? chain.loadFutures(path.resolve(cfg.ref)) : chain.loadSpot(path.resolve(cfg.ref));
  const out = [], dates = Object.keys(by).sort();
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i], prevD = dates[i - 1], r = ref[d];
    if (!r) continue;
    const expiries = Object.keys(by[d]).filter(x => chain.dayDiff(d, x) >= 0).sort();
    if (!expiries.length) continue;
    const expiry = expiries[0];
    if (chain.dayDiff(d, expiry) !== 0) continue;             // expiry day only
    const prevCh = prevD && by[prevD] && by[prevD][expiry] ? by[prevD][expiry] : null;
    if (!prevCh) continue;
    const T = Math.max(P.SESSION / 365, 1e-9), ch = by[d][expiry], S = r.o;
    const sc = chain.pickStrike(ch, prevCh, 'CE', S, T, cfg.callDelta, cfg.minVolume, cfg.R);
    const sp = chain.pickStrike(ch, prevCh, 'PE', S, T, cfg.putDelta,  cfg.minVolume, cfg.R);
    if (!sc || !sp || sc.err > cfg.deltaTol || sp.err > cfg.deltaTol) continue;
    if (sc.row.o < 2 || sp.row.o < 2) continue;
    const wc = chain.pickStrike(ch, prevCh, 'CE', S, T, cfg.wing, cfg.wingVolume, cfg.R);
    const wp = chain.pickStrike(ch, prevCh, 'PE', S, T, cfg.wing, cfg.wingVolume, cfg.R);
    if (!wc || !wp || wc.K <= sc.K || wp.K >= sp.K) continue;
    const settle = sc.row.u || r.c;
    const mk = (p, t, sign) => ({ K:p.K, t, sign, px:p.row.o, iv:p.iv,
      close: t === 'CE' ? Math.max(0, settle - p.K) : Math.max(0, p.K - settle) });
    const legs = [mk(sc,'CE',1), mk(sp,'PE',1), mk(wc,'CE',-1), mk(wp,'PE',-1)];
    out.push({ date:d, dte:0, S:+S.toFixed(2), settle, refClose:r.c,
      openVal:+sum(legs.map(l => l.sign * l.px)).toFixed(2),
      closeVal:+sum(legs.map(l => l.sign * l.close)).toFixed(2),
      width: Math.max(wc.K - sc.K, sp.K - wp.K),
      shortCall:sc.K, shortPut:sp.K, longCall:wc.K, longPut:wp.K, legs });
  }
  return out;
}

/* Charges. A position left to expire crosses the spread once, not twice, and
 * pays no exit brokerage; a long wing finishing in the money is exercised and
 * pays STT on its intrinsic value. */
function chargeFor(legs, exitVal, lot, venue, slip, expire, settle) {
  const C = costs.VENUE[venue], q = lot, n = legs.length;
  const so = sum(legs.filter(l => l.sign > 0).map(l => l.px));
  const bo = sum(legs.filter(l => l.sign < 0).map(l => l.px));
  let brokerage = C.brokeragePerOrder * n, exitTurn = 0,
      stt = 0.001 * so * q, exerciseStt = 0, slipMult = 0.5;
  if (expire) {
    for (const l of legs) {
      const intr = l.t === 'CE' ? Math.max(0, settle - l.K) : Math.max(0, l.K - settle);
      if (intr > 0 && l.sign < 0) exerciseStt += STT_EXERCISE * intr * q;
    }
  } else {
    brokerage += C.brokeragePerOrder * n;
    const gp = so - bo, k = gp > 0 ? exitVal / gp : 1;
    exitTurn = (so * k + bo * k) * q;
    stt += 0.001 * bo * k * q;
    slipMult = 1;
  }
  const turnover = (so + bo) * q + exitTurn;
  const exchange = C.exchange * turnover, sebi = 0.000001 * turnover,
        stamp = 0.00003 * (bo * q + (expire ? 0 : so * q)),
        gst = 0.18 * (brokerage + exchange + sebi);
  return brokerage + exchange + stt + sebi + stamp + gst + exerciseStt + slip * n * q * slipMult;
}

function run(cfg, rows, minutes, ivBump) {
  const out = [];
  for (const r0 of rows) {
    const r = ivBump ? { ...r0, legs: r0.legs.map(l => ({ ...l, iv: l.iv * (1 + ivBump) })) } : r0;
    const p = P.valuePath(r, minutes, cfg.R);
    if (!p || p.length < 60) continue;
    const i0 = Math.min(cfg.entry, p.length - 30);
    const openVal = cfg.entry === 0 ? r0.openVal : p[i0].value;
    if (!(openVal > 1)) continue;
    const scale = cfg.entry === 0 ? 1 : openVal / Math.max(r0.openVal, 1e-9);
    const legs = r0.legs.map(l => ({ ...l, px: l.px * scale }));
    const tgt = cfg.target != null ? openVal * (1 - cfg.target) : null;
    const stp = cfg.stop   != null ? openVal * cfg.stop        : null;
    let exitVal = null, outcome = null, at = null;
    for (let i = i0; i < p.length; i++) {
      const v = p[i].value;
      if (stp != null && v >= stp + cfg.buffer) { exitVal = stp; outcome = 'stop';   at = p[i].minute; break; }
      if (tgt != null && v <= tgt - cfg.buffer) { exitVal = tgt; outcome = 'target'; at = p[i].minute; break; }
    }
    const expire = exitVal == null && cfg.letExpire;
    if (exitVal == null) { exitVal = r0.closeVal; outcome = expire ? 'expired' : 'close'; at = '15:30'; }
    const gross = (openVal - exitVal) * cfg.lot;
    const chg = chargeFor(legs, exitVal, cfg.lot, cfg.venue, cfg.slippage, expire, r0.settle);
    out.push({ date:r0.date, shortCall:r0.shortCall, shortPut:r0.shortPut,
      longCall:r0.longCall, longPut:r0.longPut, credit:+openVal.toFixed(2), width:r0.width,
      outcome, exitAt:at, gross:Math.round(gross), charges:Math.round(chg),
      pnl:Math.round(gross - chg), margin:Math.round((r0.width - openVal) * cfg.lot) });
  }
  return out;
}

function summarise(t) {
  const up = t.filter(x => x.gross > 0).length, dn = t.filter(x => x.gross < 0).length;
  const netUp = t.filter(x => x.pnl > 0).length, netDn = t.filter(x => x.pnl < 0).length;
  const p = t.map(x => x.pnl), w = p.filter(x => x > 0), l = p.filter(x => x < 0);
  let c = 0, pk = 0, dd = 0;
  for (const x of p) { c += x; if (c > pk) pk = c; if (pk - c > dd) dd = pk - c; }
  const marg = t.map(x => x.margin);
  const h1 = sum(t.filter(x => x.date < SPLIT).map(x => x.pnl));
  const h2 = sum(t.filter(x => x.date >= SPLIT).map(x => x.pnl));
  const medWin = w.length ? [...w].sort((a, b) => a - b)[Math.floor(w.length / 2)] : 0;
  const avgLoss = l.length ? sum(l) / l.length : 0;
  const outcomes = {}; t.forEach(x => outcomes[x.outcome] = (outcomes[x.outcome] || 0) + 1);
  return { sessions:p.length, up, down:dn,
    accuracyReference: (up + dn) ? +(100 * up / (up + dn)).toFixed(1) : null,
    accuracyNet: (netUp + netDn) ? +(100 * netUp / (netUp + netDn)).toFixed(1) : null,
    net:sum(p), gross:sum(t.map(x => x.gross)), charges:sum(t.map(x => x.charges)),
    profitFactor: l.length ? +(sum(w) / -sum(l)).toFixed(2) : null,
    maxDrawdown:Math.round(dd), worst:Math.min(...p),
    medianWin:Math.round(medWin), avgLoss:Math.round(avgLoss),
    tailRatio: medWin ? +(Math.abs(avgLoss) / medWin).toFixed(1) : null,
    avgMargin:Math.round(sum(marg) / marg.length), maxMargin:Math.max(...marg),
    returnOnMargin: +(100 * sum(p) / Math.max(...marg)).toFixed(0),
    ddVsMargin: +(100 * dd / Math.max(...marg)).toFixed(1),
    firstHalf:Math.round(h1), secondHalf:Math.round(h2), robust: h1 > 0 && h2 > 0,
    outcomes };
}

if (require.main === module) {
  const cfg = parseArgs(process.argv);
  const rows = buildLegs(cfg);
  if (!rows.length) { console.error('No candidate sessions. Check data paths.'); process.exit(1); }
  const minutes = P.loadMinutes(path.resolve(cfg.minutes));
  const R = P.calibrate(rows, minutes, cfg.R);
  const t = run(cfg, rows, minutes, 0);
  const s = summarise(t);
  if (cfg.json) { console.log(JSON.stringify({ config:cfg, calibration:R, summary:s, trades:t }, null, 2)); process.exit(0); }

  const L = n => (n < 0 ? '-Rs' : 'Rs') + Math.abs(Math.round(n)).toLocaleString('en-IN');
  console.log('\n' + '='.repeat(84));
  console.log(cfg.market.toUpperCase() + ' expiry day  |  short ' + cfg.callDelta + 'd call / ' +
              cfg.putDelta + 'd put  |  ' + cfg.wing + 'd wings');
  console.log('enter 09:' + (15 + cfg.entry) + '  |  ' +
              (cfg.target != null ? 'take profit at ' + (cfg.target * 100) + '% of credit'
                                  : 'hold to the close') +
              '  |  stop ' + (cfg.stop ? cfg.stop + 'x credit' : 'none') +
              '  |  ' + cfg.buffer + '-pt buffer');
  console.log('='.repeat(84));
  if (R) console.log('\n  value-model calibration at 15:30: median error ' + R.median +
                     ' pts, median absolute ' + R.medianAbs + ' pts');
  console.log('\n  sessions                ' + s.sessions + '   (' +
              Object.entries(s.outcomes).map(([k, v]) => k + ' ' + v).join(', ') + ')');
  console.log('  ACCURACY, reference def ' + s.accuracyReference + '%   (' + s.up + ' up / ' + s.down + ' down, gross)');
  console.log('  accuracy, net of charges ' + s.accuracyNet + '%');
  console.log('  profit factor           ' + s.profitFactor);
  console.log('  net per lot, 12 months  ' + L(s.net) + '   (gross ' + L(s.gross) + ', charges ' + L(s.charges) + ')');
  console.log('  margin per lot          ' + L(s.avgMargin) + ' typical, ' + L(s.maxMargin) + ' worst day');
  console.log('  return on margin        ' + s.returnOnMargin + '%');
  console.log('  max drawdown            ' + L(s.maxDrawdown) + '  (' + s.ddVsMargin + '% of margin)');
  console.log('  worst session           ' + L(s.worst));
  console.log('  median win / avg loss   ' + L(s.medianWin) + ' / ' + L(s.avgLoss) +
              '   tail ratio ' + s.tailRatio + 'x');
  console.log('  H1 / H2                 ' + L(s.firstHalf) + ' / ' + L(s.secondHalf) +
              (s.robust ? '   [both halves +]' : '   [NOT both halves +]'));

  if (cfg.capital) {
    const lots = Math.floor(cfg.capital * cfg.util / s.maxMargin);
    console.log('\n  on ' + L(cfg.capital) + ' at ' + (cfg.util * 100) + '% utilisation: ' + lots +
                ' lots (' + lots * cfg.lot + ' qty)');
    console.log('    margin blocked  ' + L(lots * s.maxMargin));
    console.log('    net per year    ' + L(lots * s.net) + '   (' +
                (100 * lots * s.net / cfg.capital).toFixed(1) + '% of capital)');
    console.log('    max drawdown    ' + L(lots * s.maxDrawdown) + '   worst day ' + L(lots * s.worst));
  }

  if (cfg.stress) {
    console.log('\n  STRESS — the value path is a model; these ask what survives if it is wrong\n');
    console.log('    scenario                    acc%    PF    net/lot       DD   worst   both halves');
    const scen = [['raw', cfg.buffer, 0], ['20-pt buffer', 20, 0], ['30-pt buffer', 30, 0],
                  ['entry IV +10%', cfg.buffer, 0.10], ['entry IV +25%', cfg.buffer, 0.25],
                  ['20-pt buffer + IV +10%', 20, 0.10]];
    for (const [nm, buf, bump] of scen) {
      const ss = summarise(run({ ...cfg, buffer:buf }, rows, minutes, bump));
      console.log('    ' + nm.padEnd(26) + String(ss.accuracyReference).padStart(5) +
        String(ss.profitFactor).padStart(7) + L(ss.net).padStart(11) +
        L(ss.maxDrawdown).padStart(10) + L(ss.worst).padStart(9) +
        (ss.robust && ss.net > 0 ? '        yes' : '         no'));
    }
  }
  console.log('');
}
module.exports = { buildLegs, run, summarise, parseArgs, MARKETS };
