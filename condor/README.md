# NIFTY intraday near-expiry short-premium toolkit

Reverse-engineered from a Zerodha-verified P&L record, then rebuilt and tested on
**real NSE option prices** (445,486 bhavcopy rows, 247 trading days, Dec 2025 – Dec 2026)
and cross-checked against **2.85M one-minute option bars**.

Full report, with every table and chart: see the Data artifact produced alongside this repo.

## The strategy

| | |
|---|---|
| Underlying | NIFTY weekly index options, nearest expiry |
| Days traded | **Monday and Tuesday only** (DTE ≤ 2). 50 sessions a year. |
| Entry | **09:15** — sell the CE and PE nearest **0.20 delta** |
| Tail cap | buy the CE and PE nearest **0.02 delta** (≈557-pt wings) |
| Exit | **15:30, every leg, every day. Nothing is held overnight.** |
| Management | none. No stop, no roll, no adjustment. The wings are the stop. |
| Skip if | either short leg quotes < ₹2, or its strike traded < 100,000 contracts, or no strike is within 0.06 of the delta target |

The edge is intraday premium decay in the last two sessions of the contract.
It is not a directional view, and it is not a volatility-risk-premium harvest:
the implied-minus-realised spread over this period was **−0.18 vol points**,
i.e. zero. Carry the same structure overnight and the profit factor falls
from 142 to 1.27.

## Backtested result — per lot, 50 sessions, 2 pts/leg slippage

| | Value |
|---|---|
| Net P&L | **₹1,22,947** |
| Win rate | **98.0%** (49 of 50) |
| Profit factor | 142.3 |
| Margin blocked (avg) | ₹35,072 |
| Return on margin | 351% |
| Max drawdown | ₹870 |
| Worst single day | ₹870 (ceiling was ₹35,072) |
| Losing months | 0 of 13 |
| Charges | ₹40,230, of which **₹30,000 is slippage** and ₹8,000 brokerage |

Out of sample: first half ₹70,348 at 100% win, second half ₹52,599 at 96.2%.
Across a 70-combination parameter grid, **64 were profitable in both halves**.

## Slippage sensitivity (the number that decides everything)

| Slippage / leg | Win % | PF | Net per lot | RoM |
|---|---|---|---|---|
| 0 pt | 96.0 | 279 | ₹1,08,380* | — |
| 1 pt | 96.0 | — | ₹1,37,947 | 393% |
| 2 pt | 98.0 | 142.3 | ₹1,22,947 | 351% |
| 3 pt | 92.0 | 49.9 | ₹1,07,947 | 308% |
| 5 pt | — | — | ₹77,947 | 222% |

\* different wing width. Measure your own slippage on paper for 25 trades before sizing up.

## Capital

Sized so the **theoretical** worst day — every lot pinned at max loss, which needs
a ~3% adverse intraday move — is a fixed fraction of capital.

| Capital | Posture | Lots | Margin used | Net @2pt | Return | Theoretical worst day |
|---|---|---|---|---|---|---|
| ₹1 Cr | Conservative (10%) | 13 | ₹4.56L | ₹15.98L | 16.0% | ₹9.44L |
| ₹1 Cr | Balanced (20%) | 27 | ₹9.47L | ₹33.20L | 33.2% | ₹19.60L |
| ₹2 Cr | Balanced (20%) | 55 | ₹19.29L | ₹67.62L | 33.8% | ₹39.94L |
| ₹5 Cr | Balanced (20%) | 137 | ₹48.05L | ₹1.68 Cr | 33.7% | ₹99.48L |
| ₹5 Cr | Aggressive (35%) | 241 | ₹84.52L | ₹2.96 Cr | 59.3% | ₹1.75 Cr |

## What works

- Selling the 09:15 print and buying it back at 15:30 (PF 142 vs 1.27 held overnight)
- Restricting to DTE ≤ 2 (DTE 6 is PF 0.98 — it pays nothing after four legs of slippage)
- Buying the far wing: margin falls from ₹1.20L to ₹35,072 a lot and the tail is hard-capped
- Scale: brokerage is flat ₹20 an order, so net per lot *rises* with size

## What does not work

- Holding overnight — gap risk is unhedged and uncompensated
- Black-Scholes synthetic prices — PF 1.05, i.e. no edge by construction
- "Sell when VIX is above its 20-day average" — PF 0.51. The opposite filter gave 4.83.
- Any filter tuned to 95%+ accuracy on the full sample — it is selecting the calm half
- Naked selling — 98% win and PF 449, but unbounded loss and SPAN doubles on a VIX spike

## Files

| | |
|---|---|
| `fetch_bhavcopy.sh` | downloads NSE F&O bhavcopy for a date range and extracts NIFTY option rows |
| `backtest.js` | the engine. `--delta --wing --naked --slippage --lots --maxDte --json` |
| `sizing.js` | position sizing and crash stress. `--capital=10000000 [--naked]` |
| `signal.js` | live entry signal from Upstox public endpoints — no API key needed |
| `lib/bs.js` | Black-Scholes, delta, implied-vol inversion |
| `lib/chain.js` | option-chain loader and strike selection |
| `lib/costs.js` | Zerodha F&O cost model |

## Usage

```sh
./fetch_bhavcopy.sh 2025-12-22 2026-12-17      # writes data/niftyopt.csv
node backtest.js --lots=27 --slippage=2         # default: 0.20/0.02, DTE<=2
node backtest.js --maxDte=9 --delta=0.15        # the all-day variant
node sizing.js --capital=10000000
node signal.js                                  # today's strikes, live
```

## Caveats

- One calm year. Largest intraday range 2.79%; only two days moved more than 3%.
  The strategy has never seen a budget day, an election result or a global gap.
- 50 trades is a small sample for a 98% win rate. The 201-trade all-day variant
  is the stronger statistical evidence that the intraday edge is real.
- Entry assumes a fill at the 09:15 one-minute price. Verified against one-minute
  bars (bhavcopy open matches the 09:15 bar exactly, on 400k–1.2M contracts of
  volume, and no open exceeded the following five minutes' high) — but it remains
  the weakest assumption in the model.
- NIFTY only. The reference account's flat weekday P&L suggests it also runs
  SENSEX (Thursday expiry), which would roughly double the trading days. Not tested:
  BSE publishes no comparable free historical bhavcopy.
- This is a backtest, not advice. Paper-trade it for six months first and measure
  your own slippage.
