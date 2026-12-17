#!/usr/bin/env node
'use strict';
/*
 * Intraday near-expiry short-premium backtest on real NSE option prices.
 *
 * Strategy (one cycle per trading day):
 *   entry  09:15  sell the CE and PE nearest to --delta on the NEAREST expiry
 *                 (optionally buy a far wing at --wing delta to cap the tail)
 *   exit   15:30  close everything. Nothing is ever carried overnight.
 *
 * Prices come from the NSE bhavcopy: the OPEN is the first traded print of the
 * day and the CLOSE is the last. Both are real, executable prices; an explicit
 * slippage allowance is charged on top.
 */
const path = require('path');
const chain = require('./lib/chain');
const costs = require('./lib/costs');

function parseArgs(argv) {
  const a = { data:'data/niftyopt.csv', spot:'data/nifty_spot.json', delta:0.15, wing:0.02,
              lots:1, lotSize:75, slippage:2, maxDte:9, minVolume:100000, deltaTol:0.06, json:false };
  for (let i = 2; i < argv.length; i++) {
    const [k, v] = argv[i].replace(/^--/, '').split('=');
    if (k === 'naked') { a.wing = null; continue; }
    if (k === 'json')  { a.json = true; continue; }
    if (k in a) a[k] = isNaN(+v) ? v : +v;
  }
  return a;
}

function backtest(cfg) {
  const by = chain.load(cfg.data);
  const spotRows = require(path.resolve(cfg.spot));
  const spot = {}; spotRows.forEach(b => spot[b.d] = b);
  const qty = cfg.lotSize * cfg.lots;
  const trades = [];

  for (const d of Object.keys(by).sort()) {
    const sp = spot[d]; if (!sp) continue;
    const expiries = Object.keys(by[d]).filter(x => chain.dayDiff(d, x) >= 0).sort();
    if (!expiries.length) continue;
    const expiry = expiries[0], dte = chain.dayDiff(d, expiry);
    if (dte > cfg.maxDte) continue;

    const T = Math.max((dte + 0.26) / 365, 1e-9);
    const ch = by[d][expiry], S = sp.o;
    const sc = chain.pickStrike(ch, 'CE', S, T, cfg.delta, cfg.minVolume);
    const sp2 = chain.pickStrike(ch, 'PE', S, T, cfg.delta, cfg.minVolume);
    if (!sc || !sp2 || sc.err > cfg.deltaTol || sp2.err > cfg.deltaTol) continue;
    if (sc.row.o < 2 || sp2.row.o < 2) continue;

    let wc = null, wp = null;
    if (cfg.wing) {
      wc = chain.pickStrike(ch, 'CE', S, T, cfg.wing, cfg.minVolume / 5);
      wp = chain.pickStrike(ch, 'PE', S, T, cfg.wing, cfg.minVolume / 5);
      if (!wc || !wp || wc.K <= sc.K || wp.K >= sp2.K) continue;
    }

    const sellOpen  = (sc.row.o + sp2.row.o) * qty;
    const sellClose = (sc.row.c + sp2.row.c) * qty;
    const wingOpen  = wc ? (wc.row.o + wp.row.o) * qty : 0;
    const wingClose = wc ? (wc.row.c + wp.row.c) * qty : 0;
    const legs = wc ? 4 : 2;

    const cost = costs.roundTrip({
      sellValue: sellOpen + wingClose, buyValue: sellClose + wingOpen,
      legs, slippagePoints: cfg.slippage, qty });

    const pnl = (sellOpen - sellClose) - (wingOpen - wingClose) - cost;
    const width = wc ? Math.max(wc.K - sc.K, sp2.K - wp.K) : null;
    const credit = (sc.row.o + sp2.row.o) - (wc ? wc.row.o + wp.row.o : 0);

    trades.push({ date:d, expiry, dte, spot:S, shortCall:sc.K, shortPut:sp2.K,
      longCall: wc && wc.K, longPut: wp && wp.K, creditPoints:+credit.toFixed(2),
      maxLoss: width ? Math.round((width - credit) * qty) : null,
      pnl: Math.round(pnl) });
  }
  return trades;
}

function summarise(trades, cfg) {
  const p = trades.map(t => t.pnl), sum = a => a.reduce((s, x) => s + x, 0);
  const w = p.filter(x => x > 0), l = p.filter(x => x < 0);
  let c = 0, peak = 0, dd = 0;
  for (const x of p) { c += x; if (c > peak) peak = c; if (peak - c > dd) dd = peak - c; }
  const maxLoss = trades.filter(t => t.maxLoss).map(t => t.maxLoss);
  return {
    structure: cfg.wing ? `iron condor (short ${cfg.delta}d / long ${cfg.wing}d)`
                        : `naked strangle (${cfg.delta}d)`,
    lots: cfg.lots, qty: cfg.lotSize * cfg.lots, slippagePointsPerLeg: cfg.slippage,
    tradingDays: p.length,
    totalPnl: sum(p), winRatePct: +(100 * w.length / p.length).toFixed(1),
    avgWin: Math.round(sum(w) / (w.length || 1)), avgLoss: Math.round(sum(l) / (l.length || 1)),
    worstDay: Math.min(...p), maxDrawdown: Math.round(dd),
    profitFactor: l.length ? +(sum(w) / -sum(l)).toFixed(2) : null,
    marginPerLot: maxLoss.length ? Math.round(maxLoss.reduce((s,x)=>s+x,0)/maxLoss.length/cfg.lots) : null,
    worstCaseLossPerLot: maxLoss.length ? Math.round(Math.max(...maxLoss) / cfg.lots) : 'UNBOUNDED',
  };
}

if (require.main === module) {
  const cfg = parseArgs(process.argv);
  const trades = backtest(cfg);
  if (!trades.length) { console.error('No trades. Check --data and --spot paths.'); process.exit(1); }
  const s = summarise(trades, cfg);
  if (cfg.json) { console.log(JSON.stringify({ summary:s, trades }, null, 2)); }
  else {
    const L = n => (n / 100000).toFixed(2) + 'L';
    console.log('\n' + s.structure + '   |   ' + s.lots + ' lot(s) = ' + s.qty + ' qty   |   ' +
                s.slippagePointsPerLeg + ' pts/leg slippage\n');
    console.log('  trading days      ', s.tradingDays);
    console.log('  total P&L          Rs ' + L(s.totalPnl));
    console.log('  win rate           ' + s.winRatePct + '%');
    console.log('  avg win / avg loss Rs ' + L(s.avgWin) + '  /  Rs ' + L(s.avgLoss));
    console.log('  worst day          Rs ' + L(s.worstDay));
    console.log('  max drawdown       Rs ' + L(s.maxDrawdown));
    console.log('  profit factor      ' + s.profitFactor);
    console.log('  margin per lot     ' + (s.marginPerLot ? 'Rs ' + s.marginPerLot.toLocaleString() : 'SPAN+exposure (~Rs 1.2L)'));
    console.log('  worst case per lot ' + (typeof s.worstCaseLossPerLot === 'number'
        ? 'Rs ' + s.worstCaseLossPerLot.toLocaleString() + '  (hard cap)' : 'UNBOUNDED  <-- ruin risk'));
    console.log('');
  }
}
module.exports = { backtest, summarise, parseArgs };
