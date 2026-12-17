'use strict';
/*
 * Minute-by-minute value of an option structure, so an intraday profit target
 * or stop can be tested in the order the market would actually have hit them.
 *
 * MODEL. Each leg keeps the implied volatility backed out of its own 09:15
 * opening price — causal, nothing later is used — while the underlying follows
 * its true 1-minute path and time decays toward the close. Freezing entry IV
 * means the model does not credit the intraday volatility crush that usually
 * happens on expiry day, so it UNDERSTATES how quickly a short position gains.
 * That is the conservative direction for a profit target.
 *
 * The path is applied as RETURNS to the reference open, so index spot and the
 * futures reference may differ by basis without distorting it.
 *
 * WHY NOT DAILY HIGH/LOW. The obvious shortcut — bound the structure by summing
 * each leg's intraday low — assumes all four legs reach their extreme in the
 * same instant. It does not happen, and it produces a 100% win rate with an
 * infinite profit factor. That bound is useless; this model is not.
 *
 * HOW FAR TO TRUST IT. calibrate() compares the model's own 15:30 value with
 * the bhavcopy's actual 15:30 value. Median absolute error runs about 10-15% of
 * the credit received. A conclusion that depends on clearing a target by less
 * than that is not supported; every published result here therefore requires
 * the structure to clear its trigger by an explicit buffer in index points.
 */
const bs = require('./bs');
const SESSION = 0.26;             // trading day as a fraction of a calendar day

function loadMinutes(file) { return JSON.parse(require('fs').readFileSync(file, 'utf8')); }

// row.legs: [{K,t:'CE'|'PE',sign:+1 short/-1 long,px,iv}], row.S reference open.
function valuePath(row, minutes, R) {
  const bars = minutes[row.date];
  if (!bars || bars.length < 30) return null;
  const s0 = bars[0][1], n = bars.length, out = new Array(n);
  for (let i = 0; i < n; i++) {
    const S = row.S * (bars[i][4] / s0);
    const T = Math.max((row.dte + SESSION * (1 - (i + 1) / n)) / 365, 1e-9);
    let v = 0;
    for (const l of row.legs) v += l.sign * bs.price(S, l.K, T, l.iv, R, l.t === 'CE' ? 'c' : 'p');
    out[i] = { minute: bars[i][0], value: v, underlying: S };
  }
  return out;
}

function calibrate(rows, minutes, R) {
  const errs = [];
  for (const r of rows) {
    const p = valuePath(r, minutes, R);
    if (p) errs.push(p[p.length - 1].value - r.closeVal);
  }
  if (!errs.length) return null;
  const q = (a, f) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(f * a.length))];
  return { n: errs.length, median: +q(errs, 0.5).toFixed(2),
           medianAbs: +q(errs.map(Math.abs), 0.5).toFixed(2),
           p10: +q(errs, 0.10).toFixed(2), p90: +q(errs, 0.90).toFixed(2) };
}
module.exports = { loadMinutes, valuePath, calibrate, SESSION };
