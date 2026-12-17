#!/usr/bin/env node
'use strict';
/*
 * Position sizing and crash stress test.
 *   node sizing.js --capital=10000000 [--market=nifty] [--naked]
 *
 * Sizes from SURVIVAL, not from expected return. For the hedged structure the
 * worst case is arithmetic — width minus credit — and margin does not rise when
 * volatility spikes. For the naked structure the worst case is unbounded and
 * margin roughly doubles on a VIX shock, which is how accounts actually die.
 *
 * Constants measured by backtest.js on real exchange prices, 22 Dec 2025 to
 * 17 Dec 2026, with causal strike selection. They are far smaller than the
 * numbers this file carried before the look-ahead bug was found; see README.
 */
const BOOKS = {
  sensex: {
    label: 'SENSEX expiry-day condor (0.40d short / 0.10d wing, 3 pts/leg)',
    lotSize: 20, spot: 85000,
    hedged: { pnlPerLot: 79410, marginPerLot: 41907, typicalMarginPerLot: 12227,
              worstCasePerLot: 41907, worstDayPerLot: -11759, maxDrawdownPerLot: 20467,
              sessions: 46, winPct: 65.2, pf: 1.97 },
    // Naked SENSEX margin is a SPAN estimate, not arithmetic. Treat it as soft.
    naked:  { pnlPerLot: 92180, marginPerLot: 160000, typicalMarginPerLot: 160000,
              worstCasePerLot: null, worstDayPerLot: -34900, maxDrawdownPerLot: 61400,
              sessions: 46, winPct: 69.6, pf: 1.42 },
    avgCreditPts: 356, wingWidthPts: 967, strikeOtm: 0.0027,
  },
  nifty: {
    label: 'NIFTY last-two-sessions condor (0.40d short / 0.10d wing, 1 pt/leg)',
    lotSize: 75, spot: 26000,
    hedged: { pnlPerLot: 72055, marginPerLot: 35513, typicalMarginPerLot: 13925,
              worstCasePerLot: 35513, worstDayPerLot: -17060, maxDrawdownPerLot: 37073,
              sessions: 85, winPct: 61.2, pf: 1.54 },
    naked:  { pnlPerLot: 111359, marginPerLot: 120000, typicalMarginPerLot: 120000,
              worstCasePerLot: null, worstDayPerLot: -41200, maxDrawdownPerLot: 74500,
              sessions: 69, winPct: 69.4, pf: 1.66 },
    avgCreditPts: 116.7, wingWidthPts: 302, strikeOtm: 0.0036,
  },
};

const L = n => 'Rs ' + (n / 100000).toFixed(2) + 'L';
const pc = (n, cap) => (100 * n / cap).toFixed(0) + '%';

function run(capital, marketKey, naked) {
  const B = BOOKS[marketKey];
  if (!B) throw new Error('unknown --market (sensex | nifty)');
  const m = naked ? B.naked : B.hedged;
  const spot = B.spot;

  console.log('\n' + '='.repeat(78));
  console.log((naked ? 'NAKED STRANGLE' : 'HEDGED IRON CONDOR') + '  on  ' + L(capital) + ' capital');
  console.log(B.label);
  console.log('='.repeat(78));
  console.log('\n  measured: ' + m.sessions + ' sessions, ' + m.winPct + '% win, profit factor ' + m.pf);
  console.log('  Sizing reserves the WORST day\'s margin, Rs ' + m.marginPerLot.toLocaleString() +
              ' per lot; a typical day blocks Rs ' + m.typicalMarginPerLot.toLocaleString() + '.');

  console.log('\nEXPECTED RETURN  (what the Dec-2025..Dec-2026 year produced)\n');
  console.log('  util   lots    qty      annual P&L     return    worst day seen    max DD seen');
  for (const u of [0.25, 0.40, 0.50, 0.60, 0.80]) {
    const lots = Math.floor(capital * u / m.marginPerLot);
    if (!lots) continue;
    const pnl = lots * m.pnlPerLot;
    console.log('  ' + String((u * 100).toFixed(0) + '%').padEnd(6) + String(lots).padStart(5) +
      String(lots * B.lotSize).padStart(8) + '   ' + L(pnl).padStart(12) +
      '   ' + (100 * pnl / capital).toFixed(0).padStart(5) + '%    ' +
      L(lots * m.worstDayPerLot).padStart(12) + '   ' + L(lots * m.maxDrawdownPerLot).padStart(12));
  }

  console.log('\nCRASH STRESS  (adverse intraday move; the test year never exceeded 2.79%)\n');
  const moves = [0.0075, 0.01, 0.015, 0.03, 0.06, 0.10];
  let head = '  util  lots '; moves.forEach(x => head += String((x * 100) + '%').padStart(11));
  console.log(head);
  for (const u of [0.25, 0.40, 0.50, 0.60, 0.80]) {
    const lots = Math.floor(capital * u / m.marginPerLot);
    if (!lots) continue;
    let line = '  ' + String((u * 100).toFixed(0) + '%').padEnd(5) + String(lots).padStart(4) + ' ';
    for (const mv of moves) {
      const itm = Math.max(spot * mv - spot * B.strikeOtm, 0);
      const perLot = naked
        ? Math.max(itm - B.avgCreditPts, 0) * B.lotSize
        : Math.max(Math.min(itm, B.wingWidthPts) - B.avgCreditPts, 0) * B.lotSize;
      const loss = perLot * lots;
      const s = loss <= 0 ? 'ok' : pc(loss, capital);
      line += (loss > capital ? '*' + s : s).padStart(11);
    }
    console.log(line);
  }
  console.log('\n  (* = account gone, and you owe the broker the remainder)');
  console.log('  A 0.40-delta strangle sits close to the money: it is already losing at a');
  console.log('  0.75% move. It wins by decay, not by distance.');

  if (naked) {
    console.log('\nMARGIN SPIRAL  — SPAN roughly doubles when volatility goes 14 -> 40:\n');
    for (const u of [0.25, 0.40, 0.50, 0.60]) {
      const lots = Math.floor(capital * u / m.marginPerLot);
      if (!lots) continue;
      const after = lots * m.marginPerLot * 2;
      console.log('  ' + String((u * 100).toFixed(0) + '%').padEnd(5) + String(lots).padStart(4) +
        ' lots:  ' + L(lots * m.marginPerLot) + ' -> ' + L(after) +
        (after > capital ? '   MARGIN CALL: forced out at the worst possible price' : ''));
    }
  } else {
    console.log('\n  Hedged margin is the max loss itself. It does not move when volatility');
    console.log('  spikes, so there is no margin call and no forced square-off.');
  }
  console.log('');
}

const args = Object.fromEntries(process.argv.slice(2).map(s => s.replace(/^--/, '').split('=')));
run(+(args.capital || 10000000), String(args.market || 'sensex').toLowerCase(), 'naked' in args);
