# NIFTY intraday near-expiry short-premium toolkit

Reverse-engineered from a Zerodha-verified P&L record, rebuilt and tested on
**real NSE option prices** (445,486 bhavcopy rows, 247 trading days,
Dec 2025 – Dec 2026) and validated against **2.85M one-minute option bars**.

## The strategy

| | |
|---|---|
| Underlying | NIFTY weekly options (nearest expiry, DTE ≤ 9) |
| Entry | **09:15**, sell the CE and PE nearest **0.15 delta** |
| Tail cap | buy the CE and PE nearest **0.02 delta** (≈650-pt wings) |
| Exit | **15:30, every leg, every day. Nothing is held overnight.** |

The edge is intraday premium decay on near-expiry options. It is *not* a
view on direction, and it is *not* present if you hold the position:
carry the same structure overnight and the profit factor falls from ~7 to 1.3.

## Backtested result (201 trading days, 2 pts/leg slippage)

| | Hedged condor | Naked strangle |
|---|---|---|
| Win rate | 78.6% | 90.0% |
| Profit factor | 7.2 | 18.3 |
| P&L per lot / year | ₹1.91L | ₹3.38L |
| Margin per lot | ₹46,087 | ~₹1.20L (SPAN+exposure) |
| **Worst case per lot** | **₹1.08L — hard cap** | **UNBOUNDED** |

The naked version earns more per lot and can bankrupt you. The hedged version
needs less margin per lot, so it carries *more* size per rupee of capital, and
its margin does not balloon when VIX spikes.

## Usage

```bash
./fetch_bhavcopy.sh 2025-12-15 2026-12-17 data/niftyopt.csv   # real option prices
node backtest.js --lots=50                                     # hedged (default)
node backtest.js --lots=50 --naked                             # compare
node backtest.js --delta=0.10 --wing=0.03 --slippage=3         # sweep parameters
node sizing.js --capital=10000000                              # sizing + crash stress
node signal.js --capital=10000000 --util=0.25                  # today's four legs, live
```

`signal.js` uses Upstox's public historical-candle endpoint — no API key.
It prints legs and sizing; it places no orders.

## What the backtest does NOT prove

- **One year, and a calm one.** Largest intraday range in the sample: **2.79%**.
  India VIX averaged 14.66% against 14.84% realised — the variance risk premium
  over this period was *zero*. The structure was never stress-tested by the market.
- **No event day.** NIFTY fell 6.2% intraday on 4 Jun 2024 and 13% on 23 Mar 2020.
  Neither has an analogue in this sample. Size for those, not for the backtest.
- Entry assumes the 09:15 print. Verified against 1-minute data as a genuine,
  heavily traded price (400k–1.2M contracts in the first five minutes), but you
  will not get unlimited size at it.
- Charges modelled on Zerodha F&O rates; slippage is an explicit input, default
  2 pts/leg. Results survive to 5 pts/leg.
