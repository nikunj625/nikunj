'use strict';
/*
 * Zerodha-style F&O cost model, in rupees, for one round trip.
 * sellValue / buyValue are premium turnover (price x quantity).
 *
 * The exchange transaction charge differs by venue, and it matters: BSE is
 * about a third cheaper than NSE on options.
 */
const VENUE = {
  NSE: { exchange: 0.0000495, brokeragePerOrder: 20 },
  BSE: { exchange: 0.0000325, brokeragePerOrder: 20 },
};

function roundTrip({ sellValue, buyValue, legs, slippagePoints, qty, venue = 'NSE' }) {
  const v = VENUE[venue];
  if (!v) throw new Error('unknown venue: ' + venue);
  const orders    = legs * 2;                      // entry + exit per leg
  const brokerage = v.brokeragePerOrder * orders;
  const turnover  = sellValue + buyValue;
  const exchange  = v.exchange * turnover;
  const stt       = 0.001 * sellValue;             // 0.10% on the sell side
  const sebi      = 0.000001 * turnover;
  const stamp     = 0.00003 * buyValue;
  const gst       = 0.18 * (brokerage + exchange + sebi);
  const slippage  = slippagePoints * legs * qty;   // points lost per leg, both ways
  const total     = brokerage + exchange + stt + sebi + stamp + gst + slippage;
  return { total, brokerage, exchange, stt, sebi, stamp, gst, slippage };
}
module.exports = { roundTrip, VENUE };
