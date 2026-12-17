'use strict';
// Zerodha-style F&O cost model, in rupees, for one round trip.
// sellValue / buyValue are premium turnover (price x quantity).
function roundTrip({ sellValue, buyValue, legs, slippagePoints, qty }) {
  const orders   = legs * 2;                       // entry + exit per leg
  const brokerage = 20 * orders;
  const turnover  = sellValue + buyValue;
  const exchange  = 0.000495 * turnover;           // NSE F&O option txn charges
  const stt       = 0.001 * sellValue;             // 0.10% on the sell side
  const sebi      = 0.000001 * turnover;
  const stamp     = 0.00003 * buyValue;
  const gst       = 0.18 * (brokerage + exchange + sebi);
  const slippage  = slippagePoints * legs * qty;   // points lost per leg, both ways
  return brokerage + exchange + stt + sebi + stamp + gst + slippage;
}
module.exports = { roundTrip };
