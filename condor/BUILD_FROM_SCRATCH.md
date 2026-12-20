# Build prompt — expiry-day iron condor, from nothing

Paste everything below into a fresh Claude Code session in a new project. It is
self-contained: no file, repo or conversation from the original build is needed.
It names the traps that cost the first build days, and it ends with exact
numbers so you can tell whether your rebuild is right.

---

## The ask

Build a research system for a **short iron condor on index weekly expiry day**,
in India, on NIFTY and SENSEX. It must be runnable, reproducible, honest about
what it does not know, and it must **never place an order**. Paper only.

Deliver, in this order:

1. A free data pipeline (exchange bhavcopy + 1-minute index bars).
2. A backtest that is causal — nothing after the entry minute may influence a
   decision made at the entry minute.
3. Three risk books, each with an **ungated control twin**.
4. A forward paper journal that runs daily through the same code as the backtest.
5. A verifier that re-runs every published number and fails when one moves.
6. Pages: a desk, a trade-anatomy / test page, and an independent cross-check.

Work in whatever language suits; the original is Node for the backtest and
Python for the desk, deliberately, so the two implementations are independent.

---

## 1 · Data

**Options and futures EOD — free, no key, no account.**

- NSE: `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_YYYYMMDD_F_0000.csv.zip`
  (zipped). Send a browser `User-Agent` and a `Referer` of
  `https://www.nseindia.com/all-reports-derivatives` or you get 403.
- BSE: `https://www.bseindia.com/download/BhavCopy/Derivative/BhavCopy_BSE_CM_0_0_0_YYYYMMDD_F_0000.CSV`
  (plain). Referer `https://www.bseindia.com/`.

Both venues publish the **same column layout**, so one extractor serves both.
Filter on the symbol column and on instrument type. Flatten to two compact CSVs:

```
options: tradeDate,expiry,strike,CE|PE,open,high,low,close,settle,underlying,OI,volume
futures: tradeDate,expiry,open,high,low,close,volume
```

A missing day is a holiday or a file not yet published — count it and carry on,
never fail the run.

**1-minute index bars.** You need the index's own minute path for NIFTY and
SENSEX. Any free source will do (Yahoo `^NSEI` / `^BSESN` works). Store as
`{ "YYYY-MM-DD": [["09:15", o, h, l, c], ...] }`.

> **Trap.** Vendors pad a few flat bars past the 15:30 close and often end on
> the settlement print. A NIFTY session can arrive with 385 bars, not 376. Let
> the engine read all of them, but trim at 15:30 for display, or your chart will
> show the position decaying to zero after the market shut.

**Lot sizes**: NIFTY 75, SENSEX 20. Derive them from the bhavcopy
(`median(quantity / contracts)` over rows where contracts > 0) rather than
hard-coding, so a lot-size change does not silently corrupt a year.

**Expiry weekdays**: NIFTY Tuesday, SENSEX Thursday — but **read the expiry
dates out of the chain**, never compute them from the weekday. Holidays move
them, and a shortened week moves them again.

---

## 2 · Pricing and strike selection

Black-Scholes, implied vol by bisection off a **real traded price**.

- Interest rate `r = 0.065` when the reference is a cash index; `r = 0` when the
  reference is a **future** (a future already carries the cost of carry).
- Treat the trading day as `0.26` of a calendar day when computing time to expiry
  intraday.

Pick each short strike as the one nearest a target **|delta|**, not a target
distance. Wings are also chosen by delta.

> **The single most important rule in this system.** Every input to a decision
> must be knowable at the moment the decision is taken.
>
> - Imply vol from the **opening** print, never the close.
> - Filter liquidity on the **previous** session's volume, never today's.
>
> The first version of the original build implied vol from the closing price. It
> reported a **98% win rate and a profit factor of 142**. Both evaporated on the
> fix. If your first result looks like that, you have a look-ahead bug — find it
> before you do anything else.

Reject a strike whose open is below ~₹0.50, whose implied delta is above 0.65 or
below 0.002, or whose previous-session volume is under a floor (NIFTY 100,000;
SENSEX 200,000 at the shorts, lower at the wings).

---

## 3 · The trap that makes a day look riskless

**BSE writes the settlement index level into the `close`, `settle` and
`underlying` columns of every contract on its expiry day.** Verified on all
15,379 SENSEX expiry-day rows in a one-year sample. NSE does not do this (0 of
12,193 rows).

Left uncorrected all four legs carry the same bogus number, it cancels in the
P&L, and every SENSEX expiry looks free. On an expiry day with this quirk, value
each leg at its **intrinsic value against the settlement level** instead of at
its close:

```
CE: max(0, settlementLevel - K)      PE: max(0, K - settlementLevel)
```

Make this a per-venue flag, not a global behaviour.

---

## 4 · The rule

On expiry day only:

1. At **09:15**, read the expiring chain, imply vol on every strike.
2. Apply the **gate** (below). If it fails, record a refusal with the reason and
   trade nothing. A refusal is part of the rule and must be scored.
3. Sell the call and put nearest the short delta; buy the wings at the wing delta.
4. **Lean** (only where intraday option prices exist): direction is *not*
   predicted — in the original study the correlation between the morning move
   and the afternoon move was **−0.05**, a coin flip. What *is* predictable is
   **which side gets tested**: of 35 sessions that opened down, the put was
   breached 10 times and the call once. So if the index has moved more than
   ±0.2% by the entry minute, push the side it moved *toward* 0.10 delta further
   out and leave the other alone. Re-centring the whole structure on the entry
   level — chasing the move — made both markets materially worse. Do not do it.
5. Enter at the entry minute. Hold to the close, or exit on a profit target or a
   stop, whichever the real minute path reaches first.
6. Never carry overnight.

### The gate

`VRP = entry implied vol − 10-day realised vol`, in vol points. Realised vol is
the annualised standard deviation of the last 10 daily log returns, measured
from the **previous** session backwards.

`mom5 = 100 × (close[t−1] / close[t−6] − 1)`.

> **Trap.** Build the daily series from the minute file by taking the **last bar
> of each session**, and keep **short sessions**. A muhurat or special session
> runs about an hour, not 375 minutes. The original build filtered sessions with
> under 100 bars and deleted a real trading day; every 5- and 10-day lookback
> that spanned it then reached one session too far back and reported the wrong
> momentum. Set the floor around 20 bars — low enough to keep a real session,
> high enough to reject a failed fetch.

### The three books

| book | short Δ | wing Δ | stop | target | gate |
|---|---|---|---|---|---|
| SAFE | 0.20 | 0.05 | 2.5× credit | none | VRP ≥ 16 **and** mom5 ≤ +2% |
| MILD | 0.35 | 0.08 | 2.0× credit | none | mom5 ≤ +2% |
| AGGRESSIVE | 0.40 | 0.20 | 1.5× credit | none | mom5 ≤ +2% |

Counter-intuitive and worth surfacing on any page you build: the **aggressive
book risks the least per session**, because closer wings make a narrower spread.
Width − credit is the hard worst case. The risk ladder is not a straight line.

---

## 5 · Costs — do not net anything a broker would not net

Per leg, per side, Zerodha-style:

```
brokerage  ₹20 per order (so legs × 2 orders)
exchange   NSE 0.0000495 × premium turnover
           BSE 0.0000325 × premium turnover    (BSE is ~a third cheaper; it matters)
STT        0.001 × sell-side premium value
           plus 0.00125 × intrinsic on any leg allowed to expire in the money
SEBI       0.000001 × turnover
stamp      0.00003 × buy-side value
GST        0.18 × (brokerage + exchange + SEBI)
slippage   N points per leg — NIFTY 1, SENSEX 2 (3 in the plain held-to-close
           backtest). Charge it BOTH ways when the position is bought back,
           ONE way when it is allowed to expire: there is no exit spread on a
           leg that simply settles.
```

A leg allowed to expire in the money pays **exercise STT at 0.00125 on its
intrinsic value** and no exit brokerage, no exit stamp and no exit spread.
Letting a condor expire is materially cheaper than closing it, and a model that
ignores that overstates the cost of the books with no profit target.

SENSEX at ~80,000 with a lot of 20 beats NIFTY at ~26,000 with a lot of 75 on
costs twice over: cheaper exchange charge, and a point of slippage is worth a
third as much relative to the index.

---

## 6 · The intraday value model, and its honest limits

To test a stop you need the structure's value between entry and exit, and the
bhavcopy gives you only open/high/low/close. Model it:

> Each leg keeps the implied vol backed out of its **own 09:15 price** while the
> underlying walks its **true 1-minute path** and time decays toward the close.

Freezing entry IV means the model does not credit the intraday vol crush that
usually happens on expiry day, so it **understates** how fast a short position
gains. That is the conservative direction for a profit target.

> **Do not** bound the structure by summing each leg's intraday low. That assumes
> all four legs reach their extreme in the same instant. They do not, and it
> produces a 100% win rate with an infinite profit factor. The bound is useless.

**Calibrate it.** Compare the model's own 15:30 value against the bhavcopy's
actual 15:30 value. Median absolute error runs about 10–15% of the credit. So
require every trigger to be cleared by an explicit **buffer in index points**
(10 is roughly the median error) before the fill is believed, and run the whole
thing again at 20 and 30 points as a stress case. A conclusion that dies at 20
points is not a conclusion.

---

## 7 · Controls — the part most backtests skip

For every gated book, run an **identical ungated twin** on the same sessions
with the same strikes. If a book cannot beat its own twin, its gate is worth
nothing however good the P&L looks alone.

Compare on **net per traded session**, never on totals. A gate's whole job is to
trade less, so a total flatters the twin automatically.

Then ask whether the gap is real:

> **Permutation test.** The gate drops *k* of *n* sessions. Drop *k* sessions at
> random, 20,000 times, and ask how often chance alone produces a per-session
> swing at least as large as the gate's. That is your p-value. It tests one thing
> only — whether the gate picks *better days* than a coin — and says nothing
> about whether the strategy earns.

Report the p-value next to every gate claim. Note that the test is
**underpowered** when the gate drops a large fraction: "inside the noise" then
means *cannot tell*, not *disproven*.

---

## 8 · Verification — build this early, not at the end

Every figure you publish is the output of a command, and the data and the code
underneath both move: a session gets appended, a parameter gets retuned, a
filter gets added. When that happens your prose silently stops describing your
program.

Write a `verify.js` (or equivalent) that pins **the data fingerprint and the
numbers together**:

- per input file: row count, first date, last date, a short md5;
- per documented run: the summary fields;
- per control arm: net per traded session;
- any structural claim you rely on — e.g. *the two books never want margin on
  the same day*, which is what lets one pool cover both. If that ever becomes
  false, every sizing number is wrong.

Store expectations in a JSON file. Give it `--bless` to adopt the current run,
and **prove the tripwire fails** by feeding it wrong values once. Then enforce
the discipline: on a day data arrives, the fingerprints fail and the results
must still pass. Bless only the fingerprints; if a *result* moved, stop and look.

The stronger test, if your design allows it: rebuild the whole ledger from empty
and diff it **row by row** against the one that produced the published numbers.
Totals can hide a compensating pair of errors. Rows cannot.

---

## 9 · Forward paper record

Run daily after the close, through **exactly the same functions** the backtest
runs — not a reimplementation. Record every book every expiry, including the
ones that sat out and why. Push the journal to git so the record cannot be
quietly edited.

Freeze the judging criteria **before** you start, in a file you do not touch
again: how many live sessions decide, what counts as a pass, and what the prior
is. Score each market separately — a book can pass in one and fail in the other,
and in the original build exactly that happened.

---

## 10 · Pages

A page that shows what a trade *earned* is not enough; show how it was *taken*.
For one chosen session render: what was read at the open (IV, RV, VRP, momentum,
skew), what the gate said, the four legs at their fills with each leg's IV, the
position's value minute by minute with the stop and target at the levels really
used, the exact expiry payoff curve with shorts, wings and where the index
settled, then gross → charges → net.

Do the same for sessions the book **refused**, marked as blocked, so a refusal
can be inspected rather than taken on trust.

Label three categories separately and never let them blur:

- **real** — strikes, the chain, the underlying's path, settlement, charges;
- **modelled** — the structure's value between entry and exit;
- **exact** — the expiry payoff, which is arithmetic, not a model.

---

## 11 · Expected results, so you can check your rebuild

One year, 2025-12-15 → 2026-12-17. One lot. Charges in. Held per each book's own
rule. Your numbers will not match to the rupee — different data vintage, vendor
and minute source — but the **shape** should:

| book | traded | win rate | PF | net/lot | peak margin |
|---|---|---|---|---|---|
| NIFTY safe | 23 | 87.0% | 3.78 | ₹20,184 | ₹23,844 |
| NIFTY mild | 41 | 75.6% | 3.17 | ₹76,685 | ₹19,807 |
| NIFTY aggressive | 38 | 63.2% | 2.67 | ₹42,384 | ₹8,290 |
| SENSEX safe | 28 | 96.4% | 6.74 | ₹31,658 | ₹36,732 |
| SENSEX mild | 32 | 81.3% | 4.69 | ₹68,969 | ₹21,492 |
| SENSEX aggressive | 32 | 71.9% | 4.73 | ₹90,231 | ₹21,492 |

A plain ungated condor held to the close, 0.40 short / 0.10 wings on SENSEX:
46 sessions, 65.2%, PF 1.97, ₹79,410 per lot, max drawdown ₹20,467.

**Sanity checks that matter more than matching:** both halves of the sample
positive; the result survives a 20- and a 30-point buffer; win rate falls as
short delta rises; the aggressive book's peak margin is the *smallest*.

---

## 12 · What the original build actually concluded

State this plainly wherever you publish numbers, because the win rates invite
the opposite reading:

- **The win rates are real and they are mostly arithmetic.** A condor wins the
  large majority of the time by construction and pays for it in the tail. 96% is
  not evidence of skill.
- **Not one gate beat chance.** Six arms across two markets, permutation test on
  each: p ran 0.11 (best, SENSEX VRP) to 0.60. The controls were built to detect
  exactly that, and they did.
- **A reproducible backtest of a bad rule reproduces perfectly.** Verification
  proves the machinery, not the edge.
- **The sample has no budget day, no election result and no overnight gap into
  expiry.** The worst day observed is 3–4× smaller than the worst day the
  structure permits.
- An outside study claiming 87% and ₹20,184 per lot on NIFTY was the best of
  18,090 combinations on this same year and **did not survive an independent
  re-implementation**. If you sweep a parameter grid, say how many cells you
  tried, every time you quote the winner.

---

## 13 · Hard rules

- **Paper only.** Never place, stage or suggest a live order. Never wire a
  broker's order API. A quote feed is fine; an order endpoint is not.
- Never commit `.env`, tokens or keys. Never put a secret in a URL, a log or a
  page.
- Never commit raw exchange archives. Gitignore them by directory *and* by
  extension — gitignore is case-sensitive on Linux and BSE serves `.CSV`.
- Never silently drop a session. Record it with a reason.
- Never hand-patch a data file to make a run succeed. A missing day is better
  than a fabricated one.
- No heavy batch work during market hours.

---

## 14 · Order of work

1. Fetcher + flattener. Check row counts and date ranges before anything else.
2. Black-Scholes, implied vol, delta strike picker. **Causality audit.**
3. Single-book backtest held to the close. Look at the win rate: if it is
   absurd, you have a look-ahead bug.
4. The BSE expiry-close fix. Count how many expiry-day rows are affected and say
   so in a comment.
5. The minute value model, then **calibrate it** and publish the error.
6. Stops, targets, buffers, stress runs.
7. The gate, then the **control twins**, then the permutation test.
8. The verifier, with a deliberate failure to prove it works.
9. The forward journal and the frozen judge.
10. The pages.

Do not skip 7 or 8 to get to 10 faster. They are the only parts that stop the
whole thing from being a story about the past.
