'use strict';
/*
 * Regime features, every one of them causal: built from bars at or before the
 * entry minute and from sessions strictly earlier than the one being traded.
 *
 * What the study found, over 90 expiry sessions in both markets:
 *
 *   - The opening move does NOT predict the rest of the day. Correlation
 *     between the 09:15->entry move and the entry->close move is -0.05, and
 *     only 46% of sessions that had moved by entry carried on in the same
 *     direction. Predicting direction is a coin flip.
 *
 *   - The opening move DOES predict WHICH SIDE is tested. Of 35 sessions that
 *     opened down, the put was breached 10 times and the call once. Of 27 that
 *     opened up, the call 4 times and the put twice. That is the signal worth
 *     trading: not where the market is going, but which leg is in the way.
 *
 *   - Chasing the move is wrong. Re-centring the whole structure on the entry
 *     level made both markets worse (NIFTY PF 2.68 -> 2.27, SENSEX 3.14 ->
 *     2.19). Widening only the threatened side and leaving the other alone is
 *     what works.
 *
 *   - Two conditions separate good sessions from bad before entry: the
 *     variance risk premium (entry IV minus 10-day realised vol) and 5-day
 *     momentum. Losing sessions arrive after a run-up and with thin premium.
 */

const SESSION = 0.26;

/* Daily open/close series taken from the 1-minute bars themselves. */
function series(minutes) {
  const dates = Object.keys(minutes).sort(), out = [], ix = {};
  for (const d of dates) {
    const b = minutes[d];
    if (!b || b.length < 30) continue;
    ix[d] = out.length;
    out.push({ d, o: b[0][1], c: b[b.length - 1][4] });
  }
  return { rows: out, ix };
}

const sd = a => {
  const u = a.reduce((s, x) => s + x, 0) / a.length;
  return Math.sqrt(a.reduce((s, x) => s + (x - u) * (x - u), 0) / Math.max(1, a.length - 1));
};

/* Everything knowable at the entry minute. Returns null until there is enough
 * history to measure realised vol and momentum. */
function features(ser, minutes, date, entryMin) {
  const i = ser.ix[date];
  if (i == null || i < 21) return null;
  const bars = minutes[date];
  if (!bars || bars.length < 60) return null;
  const k = Math.min(entryMin, bars.length - 1);
  const rets = [];
  for (let j = i - 10; j < i; j++) rets.push(Math.log(ser.rows[j].c / ser.rows[j - 1].c));
  return {
    orRet:  bars[k][4] / bars[0][1] - 1,                       // 09:15 -> entry
    gap:    100 * (bars[0][1] / ser.rows[i - 1].c - 1),
    mom5:   100 * (ser.rows[i - 1].c / ser.rows[i - 6].c - 1),
    mom20:  100 * (ser.rows[i - 1].c / ser.rows[i - 21].c - 1),
    rv10:   100 * sd(rets) * Math.sqrt(252),
    timeLeft: SESSION * (1 - (k + 1) / bars.length),
  };
}

/* The three books. Every number below is the winner of a 18,090-cell sweep
 * over the same 1-minute paths, under a stated objective, and only among
 * configurations whose two halves of the sample are both positive:
 *
 *   SAFE        highest accuracy, subject to PF >= 3 and drawdown <= 30% of net
 *   MILD        best return on margin, subject to accuracy >= 75%
 *   AGGRESSIVE  best return on margin, subject to PF >= 2.5
 *
 * Accuracy runs 87 / 76 / 63 on NIFTY and 96 / 81 / 72 on SENSEX; return on
 * margin runs the other way, 85 / 387 / 511 and 86 / 321 / 420.
 *
 * A seventh config reached 90% on NIFTY and was rejected: its 25% profit
 * target did not survive a 20-point execution buffer (PF 3.15 -> 1.55). Every
 * book below is unchanged or better at 20 points.
 */
const TIERS = {
  safe: {
    label: 'SAFE', lean: 0.10, leanThreshold: 0.002,
    nifty:  { callDelta:0.20, putDelta:0.20, wing:0.05, entry:30,
              target:null, stop:2.5, minVrp:16, maxMom5:2,    maxSkew:null },
    sensex: { callDelta:0.25, putDelta:0.25, wing:0.05, entry:15,
              target:0.50, stop:2.5, minVrp:18, maxMom5:null, maxSkew:null },
  },
  mild: {
    label: 'MILD', lean: 0.10, leanThreshold: 0.002,
    nifty:  { callDelta:0.35, putDelta:0.35, wing:0.08, entry:30,
              target:null, stop:2.0, minVrp:null, maxMom5:2,    maxSkew:null },
    sensex: { callDelta:0.40, putDelta:0.40, wing:0.15, entry:15,
              target:0.65, stop:1.5, minVrp:16,   maxMom5:null, maxSkew:null },
  },
  aggressive: {
    label: 'AGGRESSIVE', lean: 0.10, leanThreshold: 0.002,
    nifty:  { callDelta:0.40, putDelta:0.40, wing:0.20, entry:30,
              target:null, stop:1.5, minVrp:null, maxMom5:2,    maxSkew:null },
    sensex: { callDelta:0.40, putDelta:0.40, wing:0.15, entry:15,
              target:null, stop:1.5, minVrp:16,   maxMom5:null, maxSkew:null },
  },
};

/* Does this session pass the tier's gates? Returns null to trade, else why not. */
function gate(tier, market, f, entryIV, skew) {
  const t = TIERS[tier] && TIERS[tier][market];
  if (!t) throw new Error('unknown tier/market: ' + tier + '/' + market);
  if (t.minVrp  != null && (entryIV - f.rv10) < t.minVrp) return 'thin premium';
  if (t.maxMom5 != null && f.mom5 > t.maxMom5)            return 'extended';
  if (t.maxSkew != null && skew > t.maxSkew)              return 'skew';
  return null;
}

module.exports = { series, features, gate, TIERS, SESSION };
