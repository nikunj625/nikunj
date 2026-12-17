'use strict';
/*
 * Loads the compact option file produced by fetch_bhavcopy.sh and picks strikes
 * by delta implied from REAL traded prices.
 *
 * CAUSALITY RULE, and the reason this file was rewritten: every input to the
 * strike choice must be knowable at 09:15. Implied volatility therefore comes
 * from the OPENING print, never the close, and the liquidity filter looks at
 * the PREVIOUS session's volume, never today's. An earlier version of this
 * code implied vol from the closing price; it reported a 98% win rate and a
 * profit factor of 142 that did not survive the fix. See README.
 */
const fs = require('fs');
const bs = require('./bs');

// Interest rate. Use 0.065 when the underlying reference is a cash index, and 0
// when it is a futures price (a future already carries the cost of carry).
const R_INDEX = 0.065;
const R_FUTURE = 0;

// tradeDate,expiry,strike,CE|PE,open,high,low,close,settle,underlying,OI,volume
function load(file) {
  const by = {};
  for (const line of fs.readFileSync(file, 'utf8').trim().split('\n')) {
    const p = line.split(',');
    const r = { d:p[0], x:p[1], K:+p[2], t:p[3], o:+p[4], h:+p[5], l:+p[6],
                c:+p[7], s:+p[8], u:+p[9], oi:+p[10], v:+p[11] };
    if (!r.u || !r.K || (r.t !== 'CE' && r.t !== 'PE')) continue;
    (by[r.d] = by[r.d] || {});
    (by[r.d][r.x] = by[r.d][r.x] || { CE:{}, PE:{} });
    by[r.d][r.x][r.t][r.K] = r;
  }
  return by;
}

// tradeDate,expiry,open,high,low,close,volume -> nearest unexpired future per day.
function loadFutures(file) {
  const by = {};
  for (const line of fs.readFileSync(file, 'utf8').trim().split('\n')) {
    const p = line.split(',');
    const d = p[0], x = p[1], o = +p[2], c = +p[5];
    if (!o || x < d) continue;
    if (!by[d] || x < by[d].x) by[d] = { x, o, c };
  }
  return by;
}

// [{d,o,c},...] from a spot bar file -> the same shape as loadFutures.
function loadSpot(file) {
  const by = {};
  for (const b of JSON.parse(fs.readFileSync(file, 'utf8'))) by[b.d] = { x:b.d, o:b.o, c:b.c };
  return by;
}

// Implied vol backed out of a real traded price (bisection).
function impliedVol(price, S, K, T, type, R) {
  if (price <= 0.05 || T <= 0) return null;
  let lo = 0.005, hi = 5.0;
  for (let i = 0; i < 90; i++) {
    const mid = (lo + hi) / 2;
    if (bs.price(S, K, T, mid, R, type === 'CE' ? 'c' : 'p') < price) lo = mid; else hi = mid;
  }
  const v = (lo + hi) / 2;
  return (v < 0.01 || v > 4.9) ? null : v;
}

/*
 * Nearest strike to a target |delta|.
 *   chain     today's CE/PE maps for the expiry being traded
 *   prevChain the SAME expiry as it stood yesterday, for the volume filter
 * Both the price used for the IV inversion and the volume used for the filter
 * are available before the position is opened.
 */
function pickStrike(chain, prevChain, type, S, T, targetDelta, minVolume, R) {
  let best = null;
  for (const Ks of Object.keys(chain[type])) {
    const K = +Ks, row = chain[type][K];
    if (!(row.o > 0.5)) continue;                       // entry is the OPEN print
    const prevVol = prevChain && prevChain[type] && prevChain[type][K]
      ? prevChain[type][K].v : 0;
    if (prevVol < minVolume) continue;                  // YESTERDAY's volume
    const iv = impliedVol(row.o, S, K, T, type, R);     // OPEN, not close
    if (!iv) continue;
    const d = Math.abs(bs.delta(S, K, T, iv, R, type === 'CE' ? 'c' : 'p'));
    if (d > 0.65 || d < 0.002) continue;
    const err = Math.abs(d - targetDelta);
    if (!best || err < best.err) best = { K, row, iv, delta:d, err, prevVol };
  }
  return best;
}

/*
 * Value of one leg at the 15:30 exit.
 *
 * The BSE derivative bhavcopy writes the SETTLEMENT INDEX LEVEL into the close,
 * settle and underlying columns of every contract on its expiry day — verified
 * on all 15,379 SENSEX expiry-day rows in the test period. NSE does not (0 of
 * 12,193). Left uncorrected, all four legs of a condor carry the same bogus
 * number, it cancels, and the day looks riskless. On that day the exit is the
 * contract's intrinsic value against the settlement level instead.
 */
function exitPrice(row, type, isExpiryDay, brokenExpiryClose) {
  if (isExpiryDay && brokenExpiryClose) {
    return type === 'CE' ? Math.max(0, row.u - row.K) : Math.max(0, row.K - row.u);
  }
  return row.c;
}

const dayDiff = (a, b) => (new Date(b) - new Date(a)) / 86400000;
module.exports = { load, loadFutures, loadSpot, impliedVol, pickStrike, exitPrice,
                   dayDiff, R_INDEX, R_FUTURE };
