#!/usr/bin/env node
'use strict';
/*
 * Intraday short-premium backtest on real exchange prices.
 *
 * Strategy (one cycle per qualifying session):
 *   entry  09:15  sell the CE and PE nearest to --delta on the nearest expiry,
 *                 and buy a wing at --wing delta to cap the tail
 *   exit   15:30  close everything. Nothing is ever carried overnight.
 *
 * Everything the entry depends on is knowable at 09:15: see lib/chain.js.
 *
 *   node backtest.js                      # SENSEX expiry-day condor (default)
 *   node backtest.js --market=nifty --minDte=0 --maxDte=1 --delta=0.40 --wing=0.10
 *   node backtest.js --naked --delta=0.40
 */
const path = require('path');
const chain = require('./lib/chain');
const costs = require('./lib/costs');

const MARKETS = {
  sensex: { venue:'BSE', lotSize:20, data:'data/sensexopt.csv', ref:'data/sensexfut.csv',
            refKind:'futures', brokenExpiryClose:true,  slippage:3,
            minVolume:200000, wingVolume:50000 },
  nifty:  { venue:'NSE', lotSize:75, data:'data/niftyopt.csv',  ref:'data/nifty_spot.json',
            refKind:'spot',    brokenExpiryClose:false, slippage:2,
            minVolume:100000, wingVolume:20000 },
};

function parseArgs(argv) {
  const a = { market:'sensex', delta:0.40, wing:0.10, lots:1,
              minDte:0, maxDte:0, deltaTol:0.06, json:false };
  for (let i = 2; i < argv.length; i++) {
    const [k, v] = argv[i].replace(/^--/, '').split('=');
    if (k === 'naked') { a.wing = null; continue; }
    if (k === 'json')  { a.json = true; continue; }
    if (k in a || ['data','ref','lotSize','slippage','venue','minVolume','wingVolume'].includes(k)) {
      a[k] = (v === undefined || isNaN(+v)) ? v : +v;
    }
  }
  const m = MARKETS[String(a.market).toLowerCase()];
  if (!m) throw new Error('unknown --market (sensex | nifty)');
  return Object.assign({}, m, a, {
    slippage: a.slippage !== undefined ? a.slippage : m.slippage,
    lotSize:  a.lotSize  !== undefined ? a.lotSize  : m.lotSize,
    data:     a.data     !== undefined ? a.data     : m.data,
    ref:      a.ref      !== undefined ? a.ref      : m.ref,
    minVolume:  a.minVolume  !== undefined ? a.minVolume  : m.minVolume,
    wingVolume: a.wingVolume !== undefined ? a.wingVolume : m.wingVolume,
  });
}

function backtest(cfg) {
  const by = chain.load(path.resolve(cfg.data));
  const ref = cfg.refKind === 'futures'
    ? chain.loadFutures(path.resolve(cfg.ref))
    : chain.loadSpot(path.resolve(cfg.ref));
  // A future already carries the cost of carry, so no rate is applied to it.
  const R = cfg.refKind === 'futures' ? chain.R_FUTURE : chain.R_INDEX;
  const qty = cfg.lotSize * cfg.lots;
  const trades = [];
  const dates = Object.keys(by).sort();

  for (let i = 0; i < dates.length; i++) {
    const d = dates[i], prevD = dates[i - 1];
    const r = ref[d]; if (!r) continue;
    const expiries = Object.keys(by[d]).filter(x => chain.dayDiff(d, x) >= 0).sort();
    if (!expiries.length) continue;
    const expiry = expiries[0], dte = chain.dayDiff(d, expiry);
    if (dte > cfg.maxDte || dte < cfg.minDte) continue;

    // The volume filter needs the same expiry as it stood yesterday.
    const prevCh = prevD && by[prevD] && by[prevD][expiry] ? by[prevD][expiry] : null;
    if (!prevCh) continue;

    const T = Math.max((dte + 0.26) / 365, 1e-9);
    const ch = by[d][expiry], S = r.o;
    const sc = chain.pickStrike(ch, prevCh, 'CE', S, T, cfg.delta, cfg.minVolume, R);
    const sp = chain.pickStrike(ch, prevCh, 'PE', S, T, cfg.delta, cfg.minVolume, R);
    if (!sc || !sp || sc.err > cfg.deltaTol || sp.err > cfg.deltaTol) continue;
    if (sc.row.o < 2 || sp.row.o < 2) continue;

    let wc = null, wp = null;
    if (cfg.wing) {
      wc = chain.pickStrike(ch, prevCh, 'CE', S, T, cfg.wing, cfg.wingVolume, R);
      wp = chain.pickStrike(ch, prevCh, 'PE', S, T, cfg.wing, cfg.wingVolume, R);
      if (!wc || !wp || wc.K <= sc.K || wp.K >= sp.K) continue;
    }

    const isExpiryDay = dte === 0, bx = cfg.brokenExpiryClose;
    const xc  = chain.exitPrice(sc.row, 'CE', isExpiryDay, bx);
    const xp  = chain.exitPrice(sp.row, 'PE', isExpiryDay, bx);
    const xwc = wc ? chain.exitPrice(wc.row, 'CE', isExpiryDay, bx) : 0;
    const xwp = wp ? chain.exitPrice(wp.row, 'PE', isExpiryDay, bx) : 0;

    const sold = (sc.row.o + sp.row.o) * qty, bought = (xc + xp) * qty;
    const wingBought = wc ? (wc.row.o + wp.row.o) * qty : 0;
    const wingSold   = wc ? (xwc + xwp) * qty : 0;
    const legs = wc ? 4 : 2;

    const cost = costs.roundTrip({
      sellValue: sold + wingSold, buyValue: bought + wingBought,
      legs, slippagePoints: cfg.slippage, qty, venue: cfg.venue });

    const gross  = (sold - bought) - (wingBought - wingSold);
    const credit = (sc.row.o + sp.row.o) - (wc ? wc.row.o + wp.row.o : 0);
    const width  = wc ? Math.max(wc.K - sc.K, sp.K - wp.K) : null;

    trades.push({ date:d, expiry, dte, ref:+S.toFixed(1),
      move:+(100 * (r.c - r.o) / r.o).toFixed(2),
      shortCall:sc.K, shortPut:sp.K, longCall: wc && wc.K, longPut: wp && wp.K,
      creditPoints:+credit.toFixed(2), width,
      gross: Math.round(gross), charges: Math.round(cost.total),
      brokerage: Math.round(cost.brokerage), slippage: Math.round(cost.slippage),
      maxLoss: width ? Math.round((width - credit) * qty) : null,
      pnl: Math.round(gross - cost.total) });
  }
  return trades;
}

function summarise(trades, cfg) {
  const p = trades.map(t => t.pnl), sum = a => a.reduce((s, x) => s + x, 0);
  const w = p.filter(x => x > 0), l = p.filter(x => x < 0);
  let c = 0, peak = 0, dd = 0;
  for (const x of p) { c += x; if (c > peak) peak = c; if (peak - c > dd) dd = peak - c; }
  const maxLoss = trades.filter(t => t.maxLoss).map(t => t.maxLoss);
  // Out of sample: the halves of the test year, scored separately.
  const mid = trades.length ? trades[Math.floor(trades.length / 2)].date : null;
  const h1 = sum(trades.filter(t => t.date < mid).map(t => t.pnl));
  const h2 = sum(trades.filter(t => t.date >= mid).map(t => t.pnl));
  return {
    market: cfg.market, venue: cfg.venue,
    structure: cfg.wing ? `iron condor (short ${cfg.delta}d / long ${cfg.wing}d)`
                        : `naked strangle (${cfg.delta}d)`,
    dteBand: cfg.minDte + '-' + cfg.maxDte,
    lots: cfg.lots, qty: cfg.lotSize * cfg.lots, slippagePointsPerLeg: cfg.slippage,
    tradingDays: p.length,
    totalPnl: sum(p), winRatePct: p.length ? +(100 * w.length / p.length).toFixed(1) : null,
    avgWin: Math.round(sum(w) / (w.length || 1)), avgLoss: Math.round(sum(l) / (l.length || 1)),
    worstDay: p.length ? Math.min(...p) : null, maxDrawdown: Math.round(dd),
    profitFactor: l.length ? +(sum(w) / -sum(l)).toFixed(2) : null,
    avgCreditPoints: p.length ? +(sum(trades.map(t => t.creditPoints)) / p.length).toFixed(1) : null,
    avgWidthPoints: maxLoss.length ? Math.round(sum(trades.map(t => t.width)) / p.length) : null,
    marginPerLot: maxLoss.length ? Math.round(sum(maxLoss) / maxLoss.length / cfg.lots) : null,
    maxMarginPerLot: maxLoss.length ? Math.round(Math.max(...maxLoss) / cfg.lots) : null,
    worstCaseLossPerLot: maxLoss.length ? Math.round(Math.max(...maxLoss) / cfg.lots) : 'UNBOUNDED',
    firstHalfPnl: h1, secondHalfPnl: h2, robust: h1 > 0 && h2 > 0,
  };
}

if (require.main === module) {
  const cfg = parseArgs(process.argv);
  const trades = backtest(cfg);
  if (!trades.length) { console.error('No trades. Check --data and --ref paths and the DTE band.'); process.exit(1); }
  const s = summarise(trades, cfg);
  if (cfg.json) { console.log(JSON.stringify({ summary:s, trades }, null, 2)); }
  else {
    const L = n => (n / 100000).toFixed(2) + 'L';
    console.log('\n' + s.market.toUpperCase() + ' ' + s.structure + '   |   DTE ' + s.dteBand +
                '   |   ' + s.lots + ' lot(s) = ' + s.qty + ' qty   |   ' +
                s.slippagePointsPerLeg + ' pts/leg slippage\n');
    console.log('  sessions traded   ', s.tradingDays);
    console.log('  total P&L          Rs ' + L(s.totalPnl));
    console.log('  win rate           ' + s.winRatePct + '%');
    console.log('  profit factor      ' + s.profitFactor);
    console.log('  avg win / avg loss Rs ' + L(s.avgWin) + '  /  Rs ' + L(s.avgLoss));
    console.log('  worst day          Rs ' + L(s.worstDay));
    console.log('  max drawdown       Rs ' + L(s.maxDrawdown));
    console.log('  credit / width     ' + s.avgCreditPoints + ' pts  /  ' + (s.avgWidthPoints || '-') + ' pts');
    console.log('  margin per lot     ' + (s.marginPerLot
      ? 'Rs ' + s.marginPerLot.toLocaleString() + '  (worst day Rs ' + s.maxMarginPerLot.toLocaleString() + ')'
      : 'SPAN+exposure, estimated'));
    console.log('  worst case per lot ' + (typeof s.worstCaseLossPerLot === 'number'
        ? 'Rs ' + s.worstCaseLossPerLot.toLocaleString() + '  (hard cap)' : 'UNBOUNDED  <-- ruin risk'));
    console.log('  H1 / H2            Rs ' + L(s.firstHalfPnl) + '  /  Rs ' + L(s.secondHalfPnl) +
                '   ' + (s.robust ? '[profitable in both halves]' : '[NOT profitable in both halves]'));
    console.log('');
  }
}
module.exports = { backtest, summarise, parseArgs, MARKETS };
