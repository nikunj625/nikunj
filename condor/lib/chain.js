'use strict';
// Loads the compact NIFTY option file produced by fetch_bhavcopy.sh and
// provides strike selection by real-price-implied delta.
const fs = require('fs');
const bs = require('./bs');
const R = 0.065;

function load(file) {
  const by = {};
  for (const line of fs.readFileSync(file, 'utf8').trim().split('\n')) {
    const p = line.split(',');
    const r = { d:p[0], x:p[1], K:+p[2], t:p[3], o:+p[4], h:+p[5], l:+p[6],
                c:+p[7], s:+p[8], u:+p[9], oi:+p[10], v:+p[11] };
    if (!r.u || !r.K) continue;
    (by[r.d] = by[r.d] || {});
    (by[r.d][r.x] = by[r.d][r.x] || { CE:{}, PE:{} });
    by[r.d][r.x][r.t][r.K] = r;
  }
  return by;
}

// Implied vol backed out of a REAL traded price (bisection).
function impliedVol(price, S, K, T, type) {
  if (price <= 0.05 || T <= 0) return null;
  let lo = 0.01, hi = 3.0;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    bs.price(S, K, T, mid, R, type === 'CE' ? 'c' : 'p') < price ? lo = mid : hi = mid;
  }
  const v = (lo + hi) / 2;
  return (v < 0.02 || v > 2.9) ? null : v;
}

// Nearest strike to a target |delta|, judged on real market prices.
function pickStrike(chain, type, S, T, targetDelta, minVolume) {
  let best = null;
  for (const K of Object.keys(chain[type]).map(Number).sort((a, b) => a - b)) {
    const row = chain[type][K];
    if (row.v < minVolume || row.c <= 0.5) continue;
    const iv = impliedVol(row.c, S, K, T, type);
    if (!iv) continue;
    const d = Math.abs(bs.delta(S, K, T, iv, R, type === 'CE' ? 'c' : 'p'));
    if (d > 0.6 || d < 0.005) continue;
    const err = Math.abs(d - targetDelta);
    if (!best || err < best.err) best = { K, row, iv, delta: d, err };
  }
  return best;
}

const dayDiff = (a, b) => (new Date(b) - new Date(a)) / 86400000;
module.exports = { load, impliedVol, pickStrike, dayDiff, R };
