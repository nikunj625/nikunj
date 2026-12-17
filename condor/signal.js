#!/usr/bin/env node
'use strict';
/*
 * Generates today's four legs from LIVE market data.
 *   node signal.js --capital=10000000 --util=0.25
 *
 * Data: Upstox's public historical-candle endpoint (no API key, ~1 min delayed)
 * plus their instrument master. Prints the exact strikes, the credit, the hard
 * max loss and the lot count your capital supports. It places no orders.
 */
const https = require('https');
const zlib = require('zlib');
const bs = require('./lib/bs');
const R = 0.065, LOT_FALLBACK = 75;

const get = (url, gunzip = false) => new Promise((res, rej) => {
  https.get(url, { headers: { 'user-agent': 'Mozilla/5.0' } }, r => {
    const chunks = [];
    r.on('data', c => chunks.push(c));
    r.on('end', () => {
      let b = Buffer.concat(chunks);
      if (gunzip) { try { b = zlib.gunzipSync(b); } catch (e) {} }
      try { res(JSON.parse(b.toString())); } catch (e) { rej(new Error('bad JSON from ' + url)); }
    });
  }).on('error', rej);
});

const ymd = d => d.toISOString().slice(0, 10);
const enc = k => encodeURIComponent(k);

async function lastPrice(key, days = 5) {
  const to = ymd(new Date()), from = ymd(new Date(Date.now() - days * 864e5));
  const j = await get(`https://api.upstox.com/v3/historical-candle/${enc(key)}/minutes/1/${to}/${from}`);
  const c = j.data && j.data.candles;
  if (!c || !c.length) return null;
  return { price: c[0][4], at: c[0][0], volume: c[0][5] };
}

function impliedVol(price, S, K, T, type) {
  if (price <= 0.05 || T <= 0) return null;
  let lo = 0.01, hi = 3;
  for (let i = 0; i < 70; i++) {
    const m = (lo + hi) / 2;
    bs.price(S, K, T, m, R, type === 'CE' ? 'c' : 'p') < price ? lo = m : hi = m;
  }
  return (lo + hi) / 2;
}

(async () => {
  const args = Object.fromEntries(process.argv.slice(2).map(s => s.replace(/^--/, '').split('=')));
  const capital = +(args.capital || 10000000), util = +(args.util || 0.25);
  const shortDelta = +(args.delta || 0.15), wingDelta = +(args.wing || 0.02);

  process.stderr.write('fetching instrument master...\n');
  const master = await get('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz', true);
  const opts = master.filter(x => x.segment === 'NSE_FO' && x.asset_symbol === 'NIFTY'
                                && ['CE', 'PE'].includes(x.instrument_type));
  if (!opts.length) throw new Error('no NIFTY options in master');

  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const expiries = [...new Set(opts.map(x => ymd(new Date(x.expiry))))].sort()
                   .filter(e => new Date(e) >= today);
  const expiry = expiries[0];
  const dte = Math.round((new Date(expiry) - today) / 864e5);
  const lotSize = opts[0].lot_size || LOT_FALLBACK;

  const idx = await lastPrice('NSE_INDEX|Nifty 50');
  if (!idx) throw new Error('no spot');
  const S = idx.price, T = Math.max((dte + 0.26) / 365, 1e-9);

  process.stderr.write(`spot ${S} | expiry ${expiry} (${dte} DTE) | pricing chain...\n`);

  // Candidate strikes: +/- 5% around spot, which comfortably brackets 0.15d and 0.02d.
  const chain = opts.filter(x => ymd(new Date(x.expiry)) === expiry
      && Math.abs(x.strike_price / S - 1) < 0.06);
  const quotes = [];
  for (const c of chain) {
    const q = await lastPrice(c.instrument_key, 3);
    if (!q || q.price < 0.5) continue;
    const iv = impliedVol(q.price, S, c.strike_price, T, c.instrument_type);
    if (!iv) continue;
    const d = Math.abs(bs.delta(S, c.strike_price, T, iv, R, c.instrument_type === 'CE' ? 'c' : 'p'));
    quotes.push({ ...c, px: q.price, iv, delta: d });
  }
  const pick = (type, tgt) => quotes.filter(q => q.instrument_type === type)
      .sort((a, b) => Math.abs(a.delta - tgt) - Math.abs(b.delta - tgt))[0];

  const sc = pick('CE', shortDelta), sp = pick('PE', shortDelta);
  const wc = pick('CE', wingDelta),  wp = pick('PE', wingDelta);
  if (!sc || !sp || !wc || !wp) throw new Error('could not resolve all four legs');

  const credit = sc.px + sp.px - wc.px - wp.px;
  const width = Math.max(wc.strike_price - sc.strike_price, sp.strike_price - wp.strike_price);
  const maxLossPerLot = Math.round((width - credit) * lotSize);
  const lots = Math.floor(capital * util / maxLossPerLot);

  console.log('\n' + '='.repeat(66));
  console.log(`NIFTY intraday iron condor   spot ${S}   expiry ${expiry} (${dte} DTE)`);
  console.log('quote as of ' + idx.at);
  console.log('='.repeat(66));
  console.log('\n  SELL  ' + sc.strike_price + ' CE   Rs ' + sc.px.toFixed(2) + '   delta ' + sc.delta.toFixed(3) + '   IV ' + (sc.iv * 100).toFixed(1) + '%');
  console.log('  SELL  ' + sp.strike_price + ' PE   Rs ' + sp.px.toFixed(2) + '   delta ' + sp.delta.toFixed(3) + '   IV ' + (sp.iv * 100).toFixed(1) + '%');
  console.log('  BUY   ' + wc.strike_price + ' CE   Rs ' + wc.px.toFixed(2) + '   delta ' + wc.delta.toFixed(3) + '   (tail cap)');
  console.log('  BUY   ' + wp.strike_price + ' PE   Rs ' + wp.px.toFixed(2) + '   delta ' + wp.delta.toFixed(3) + '   (tail cap)');
  console.log('\n  net credit         ' + credit.toFixed(2) + ' pts  = Rs ' + Math.round(credit * lotSize).toLocaleString() + ' per lot');
  console.log('  wing width         ' + width + ' pts');
  console.log('  MAX LOSS per lot   Rs ' + maxLossPerLot.toLocaleString() + '   (hard cap, = margin)');
  console.log('  breakevens         ' + Math.round(sp.strike_price - credit) + '  /  ' + Math.round(sc.strike_price + credit));
  console.log('\n  capital Rs ' + (capital / 1e5).toFixed(0) + 'L at ' + (util * 100) + '% utilisation');
  console.log('  -> ' + lots + ' lots (' + (lots * lotSize).toLocaleString() + ' qty)');
  console.log('  -> margin blocked      Rs ' + ((lots * maxLossPerLot) / 1e5).toFixed(2) + 'L');
  console.log('  -> absolute worst day  Rs ' + ((lots * maxLossPerLot) / 1e5).toFixed(2) + 'L  (' +
              (100 * lots * maxLossPerLot / capital).toFixed(0) + '% of capital)');
  console.log('\n  EXIT ALL FOUR LEGS BY 15:30. Never carry this overnight.\n');
})().catch(e => { console.error('error: ' + e.message); process.exit(1); });
