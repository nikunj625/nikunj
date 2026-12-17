# condor — intraday short premium on NIFTY and SENSEX

A backtest, a live signal generator and a sizing tool for selling an intraday
iron condor on the nearest weekly expiry and closing it the same afternoon.
Everything here is measured on real exchange bhavcopy prices from
**22 Dec 2025 to 17 Dec 2026** — 247 NSE sessions and 245 BSE sessions.

---

## Correction: the earlier numbers in this file were wrong

A previous commit reported a **98% win rate and a profit factor of 142**. That
came from two defects, both now fixed. The honest result is roughly **65%
accuracy and a profit factor near 2**.

**1. Look-ahead in strike selection.** `lib/chain.js` implied volatility from
each contract's *closing* price to find the target-delta strike, then entered at
the open. It was using the afternoon to decide the morning's trade. Implying
from the 09:15 open instead — nothing else changed:

| selection | sessions | win % | profit factor | net per lot |
|---|---|---|---|---|
| close-based (wrong) | 49 | 98.0 | 141.54 | ₹1,21,629 |
| open-based (causal) | 95 | 66.3 | 0.88 | −₹14,898 |

The liquidity filter had the same flaw and now reads the **previous** session's
volume. Reproduce with
`node backtest.js --market=nifty --minDte=0 --maxDte=1 --delta=0.20 --wing=0.02 --slippage=2`.

**2. A broken column in the BSE file.** On SENSEX expiry day the BSE bhavcopy
writes the settlement *index level* into `ClsPric`, `SttlmPric` and
`UndrlygPric` for every contract — all 15,379 expiry-day rows in the test
period. NSE does not (0 of 12,193). In a four-legged position those identical
bogus values cancel, so the day looked riskless: 97.8% win, PF 999. Expiry-day
exits now use intrinsic value against the official settlement level, and the
same book scores 63.0% / PF 1.84.

Of **1,092** configurations tested across both indices — six DTE bands, seven
deltas, four wing choices, three slippage levels, each scored separately on the
two halves of the year — only **78** were profitable in both halves. Most of
this parameter space loses money.

---

## The configuration that survived

**SENSEX weekly options, expiry day only.** Lot size 20, BSE charges.

1. **When** — Thursday, or Wednesday in a holiday-shortened week. 46 sessions
   in the test year. Nothing on any other day.
2. **09:15** — on the expiring contract: sell the CE and the PE nearest
   **0.40 delta**, buy the CE and the PE nearest **0.10 delta** as wings.
   Median credit 356 points, median width 967 points. The short strikes sit
   only +0.20% / −0.27% from the futures open: close to the money by design.
3. **15:30** — close everything, or let it settle. Never carried overnight.
4. **Skip** if either short leg quotes below ₹2, or its strike traded under
   200,000 contracts in the *previous* session, or no strike is within 0.06 of
   the delta target.

| | measured |
|---|---|
| Sessions | 46 |
| Win rate | 65.2% |
| Profit factor | 1.97 |
| Net per lot, 12 months | ₹79,410 |
| Margin reserved per lot | ₹41,907 (worst day); ₹12,227 typical |
| Max drawdown per lot | ₹20,467 |
| Worst session per lot | −₹11,759 |
| First half / second half | ₹48,457 / ₹30,953 |
| Losing months | 4 of 13 |

The NIFTY equivalent — last two sessions before expiry, same deltas, 1 point of
slippage — returns ₹72,055 per lot at 61.2% and PF 1.54. Close, but SENSEX wins
on three structural points: BSE's exchange charge is 0.0325% against NSE's
0.0495%; the index trades near 80,000 so a point of slippage costs about a third
of what it does on NIFTY at 26,000; and the Thursday expiry is the most liquid
0DTE book available (median 189M contracts at the short strike).

---

## Usage

```bash
# fetch data (NSE bhavcopy is zipped, BSE is plain CSV; both free, no key)
./fetch_bhavcopy.sh sensex 2025-12-22 2026-12-17 data
./fetch_bhavcopy.sh nifty  2025-12-22 2026-12-17 data

# backtest — defaults to the SENSEX expiry-day condor above
node backtest.js
node backtest.js --json > out.json

# alternatives
node backtest.js --market=nifty --minDte=0 --maxDte=1 --delta=0.40 --wing=0.10 --slippage=1
node backtest.js --market=nifty --minDte=0 --maxDte=1 --delta=0.40 --naked --slippage=2

# today's four legs from live quotes (places no orders)
node signal.js
node signal.js --market=nifty --capital=10000000 --util=0.25

# size it and stress it
node sizing.js --capital=10000000
node sizing.js --capital=10000000 --market=nifty --naked
```

`backtest.js` flags: `--market` `--delta` `--wing` `--naked` `--minDte` `--maxDte`
`--slippage` `--lots` `--minVolume` `--wingVolume` `--deltaTol` `--json`.

---

## What a crash does

Loss per lot against the adverse move, at the median credit and width:

| move | −0.75% | −1% | −1.5% | −3% | −6% | −10% |
|---|---|---|---|---|---|---|
| per lot | −₹560 | −₹4,560 | −₹12,220 | −₹12,220 | −₹12,220 | −₹12,220 |

Flat beyond 1.5% because the wings cap it. But note where it starts: a
0.40-delta strangle is already losing at a 0.75% move. It wins by decay, not by
distance, and it is wrong about a third of the time.

On ₹1 crore at 25% utilisation — 59 lots, reserving the worst day's margin —
the year returned ₹46.85L, with a ₹12.08L peak-to-trough drawdown and a worst
session of −₹6.94L. Hedged margin is the max loss itself, so it does not rise
when volatility spikes and there is no forced square-off.

---

## Caveats

- **46 trades.** A 65% win rate on 46 observations has a confidence interval of
  roughly 51% to 78%. The edge is plausible, not established.
- **The variance risk premium over the period was ≈0 vol points.** This is not
  "selling expensive volatility"; it is one session of terminal decay bought
  with short gamma.
- **No event day in the sample.** Largest NIFTY intraday range was 2.79%. A
  budget, an election result or a global gap is untested.
- **Entry assumes a fill at the first traded print.** Measure your own slippage
  on paper before sizing up. At 3 points per leg, slippage is 55% of all costs.
- **Naked margin figures are SPAN estimates**, not arithmetic, and they rise
  with volatility. Hedged margin is exact.
- **This is a backtest, not advice.**

## Files

| file | purpose |
|---|---|
| `fetch_bhavcopy.sh` | downloads NSE/BSE bhavcopy, extracts option and futures rows |
| `lib/bs.js` | Black-Scholes price and delta |
| `lib/chain.js` | loading, implied vol, **causal** strike selection, expiry-day exit fix |
| `lib/costs.js` | venue-aware brokerage, exchange, STT, stamp, GST, slippage |
| `backtest.js` | the backtest and its summary |
| `signal.js` | today's legs from live Upstox quotes |
| `sizing.js` | position sizing and crash stress |
| `data/` | extracted bhavcopy rows for both indices |
