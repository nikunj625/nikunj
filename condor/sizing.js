#!/usr/bin/env node
'use strict';
/*
 * Position sizing and crash stress test.
 *   node sizing.js --capital=10000000 [--naked] [--spot=25650]
 *
 * Sizes from SURVIVAL, not from expected return. For the hedged structure the
 * worst case is arithmetic: width minus credit, and margin does not rise when
 * volatility spikes. For the naked structure the worst case is unbounded and
 * margin roughly doubles on a VIX shock, which is how accounts actually die.
 */
const E = {                      // measured on 201 real trading days, Dec 2025 - Dec 2026
  hedged: { pnlPerLot: 191085, marginPerLot: 46087, worstCasePerLot: 107659 },
  naked:  { pnlPerLot: 337700, marginPerLot: 120150, worstCasePerLot: null },
  lotSize: 75, strikeOtm: 0.0150, avgCreditPts: 82.5, wingWidthPts: 685,
};

const L = n => 'Rs ' + (n / 100000).toFixed(2) + 'L';
const pc = (n, cap) => (100 * n / cap).toFixed(0) + '%';

function run(capital, naked, spot) {
  const m = naked ? E.naked : E.hedged;
  console.log('\n' + '='.repeat(78));
  console.log((naked ? 'NAKED STRANGLE' : 'HEDGED IRON CONDOR') + '  on  ' + L(capital) + ' capital');
  console.log('='.repeat(78));
  console.log('\nEXPECTED RETURN  (what a year like Dec-2025..Dec-2026 produced)\n');
  console.log('  util   lots    qty      annual P&L     return    worst day in backtest');
  for (const u of [0.25, 0.40, 0.50, 0.60, 0.80]) {
    const lots = Math.floor(capital * u / m.marginPerLot);
    if (!lots) continue;
    const pnl = lots * m.pnlPerLot;
    const worstBt = lots * (naked ? 5200 : 3482);          // per-lot worst day observed
    console.log('  ' + String((u * 100).toFixed(0) + '%').padEnd(6) + String(lots).padStart(5) +
      String(lots * E.lotSize).padStart(8) + '   ' + L(pnl).padStart(12) +
      '   ' + (100 * pnl / capital).toFixed(0).padStart(5) + '%    ' + L(worstBt));
  }
  console.log('\nCRASH STRESS  (adverse intraday move; the backtest year never exceeded 2.79%)\n');
  const moves = [0.03, 0.04, 0.06, 0.08, 0.10, 0.13];
  let head = '  util  lots '; moves.forEach(x => head += String((x * 100) + '%').padStart(11));
  console.log(head);
  for (const u of [0.25, 0.40, 0.50, 0.60, 0.80]) {
    const lots = Math.floor(capital * u / m.marginPerLot);
    if (!lots) continue;
    let line = '  ' + String((u * 100).toFixed(0) + '%').padEnd(5) + String(lots).padStart(4) + ' ';
    for (const mv of moves) {
      let loss;
      if (naked) {
        loss = Math.max(spot * mv - spot * E.strikeOtm, 0) - E.avgCreditPts;
        loss = Math.max(loss, 0) * E.lotSize * lots;
      } else {
        const itm = Math.max(spot * mv - spot * E.strikeOtm, 0);
        loss = Math.max(Math.min(itm, E.wingWidthPts) - E.avgCreditPts, 0) * E.lotSize * lots;
      }
      const s = loss <= 0 ? 'ok' : pc(loss, capital);
      line += (loss > capital ? '*' + s : s).padStart(11);
    }
    console.log(line);
  }
  console.log('\n  (* = account gone, and you owe the broker the remainder)');
  if (naked) {
    console.log('\nMARGIN SPIRAL  — SPAN roughly doubles when VIX goes 14 -> 40:\n');
    for (const u of [0.25, 0.40, 0.50, 0.60]) {
      const lots = Math.floor(capital * u / m.marginPerLot);
      const after = lots * m.marginPerLot * 2;
      console.log('  ' + String((u * 100).toFixed(0) + '%').padEnd(5) + String(lots).padStart(4) +
        ' lots:  ' + L(lots * m.marginPerLot) + ' -> ' + L(after) +
        (after > capital ? '   MARGIN CALL: forced out at the worst possible price' : ''));
    }
  } else {
    console.log('\n  Hedged margin is the max loss itself. It does not move when VIX spikes,');
    console.log('  so there is no margin call and no forced square-off.');
  }
  console.log('');
}

const args = Object.fromEntries(process.argv.slice(2).map(s => s.replace(/^--/, '').split('=')));
run(+(args.capital || 10000000), 'naked' in args, +(args.spot || 25650));
