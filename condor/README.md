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

## Reproducing every number in this file

    node verify.js            # re-run every published claim, PASS/FAIL, exit 1 on any FAIL
    node verify.js --list     # what is checked
    node verify.js --bless    # adopt the current run as the new expected values

Every figure in this README and in the desk's `JUDGE.md` is the output of a
command, and both the data and the code underneath those commands move: a
session gets appended to the bhavcopy, a tier gets retuned, a filter is added.
When that happens the prose silently stops describing the program. `verify.js`
is the tripwire. It pins **the data fingerprint and the numbers together** —
row counts and first/last dates for each input file, then the summary of each
documented run, then the per-session cross-check arms, then the structural
claim that the NIFTY and SENSEX books never want margin on the same day.

21 claims, about 15 seconds, no network. A FAIL is not automatically a bug —
appending a session legitimately moves every total — but it forces the choice:
fix the code, or re-bless the number and correct the prose in the same commit.

The desk's own replay (the `JUDGE.md` prior table) is checked separately and
harder: `condor_desk.py --rebuild` from an empty ledger reproduces all 630 rows
byte for byte, same md5. That is the stronger test of the two, because it
compares every individual trade rather than the totals.

### Seeing it rather than reading it

    node anatomy.js --date=2026-12-15 --tier=mild --market=nifty   # one trade, as JSON
    node anatomy.js --all                                          # every trade in the journal
    node buildtests.js > .../swiftedge/quantdata/flow/ui/condortests.html

`anatomy.js` emits what the desk read, what the gate said, the four legs at
their fills, the minute-by-minute value of the position with its stop and
target, and the exact expiry payoff curve. `buildtests.js` turns that, the
forward journal, the replay year and the `verify.js` run into one page at
`/pulse/ui/condortests.html`. Data is inlined, not fetched, because `*.json`
under `flow/ui` is gitignored in the SwiftEdge repo — regenerate the page after
any run that changes the record.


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
| `managed.js` | the intraday-managed runner: tiers, gates, lean, stop, stress |
| `signal.js` | today's legs from live Upstox quotes |
| `sizing.js` | position sizing and crash stress |
| `verify.js` | re-runs every published number and fails if one moved |
| `verify.expected.json` | the pinned values `verify.js` checks against |
| `anatomy.js` | one trade opened up: legs, gate, minute path, payoff, as JSON |
| `buildtests.js` | generates the SwiftEdge page `condortests.html` from all of the above |
| `data/` | extracted bhavcopy rows for both indices |

## Three books, and what the data says about direction

A study of 90 expiry sessions asked whether anything knowable before entry
tells you where the day is going. Three answers, all in `lib/regime.js`:

**Direction is a coin flip.** The correlation between the 09:15-to-entry move
and the entry-to-close move is -0.05, and only 46% of sessions that had moved
by entry carried on the same way. Nothing here predicts direction, and the
books do not try.

**Which side gets tested is not.** Of 35 sessions that opened down, the put
was breached 10 times and the call once; of 27 that opened up, the call 4
times and the put twice. So the books widen *only* the side the index has
already moved toward, by 0.10 delta, past a 0.2% move, and leave the other
alone. Re-centring the whole structure on the entry level — chasing the move —
made both markets materially worse (NIFTY PF 2.68 to 2.27, SENSEX 3.14 to
2.19), so that is not what this does.

**Two conditions say when to sit out.** Losing sessions arrive with thin
premium and after a run-up. Gating on the variance risk premium (entry IV
minus 10-day realised vol) and on 5-day momentum lifts pooled accuracy from
61.1% to 70.6% and the profit factor from 3.32 to 5.49, while halving the
drawdown.

With those three in place the books separate cleanly:

| | | SAFE | MILD | AGGRESSIVE |
|---|---|---|---|---|
| **NIFTY** | short / wing | 0.20 / 0.05 | 0.35 / 0.08 | 0.40 / 0.20 |
| | exit | hold | hold | hold |
| | stop | 2.5x | 2.0x | 1.5x |
| | gate | IV-RV>=16, mom<=2% | mom<=2% | mom<=2% |
| | sessions | 23 | 41 | 38 |
| | accuracy | **87.0%** | 75.6% | 63.2% |
| | profit factor | 3.78 | 3.17 | 2.67 |
| | net per lot | Rs20,184 | Rs76,685 | Rs42,384 |
| | peak margin | Rs23,844 | Rs19,807 | Rs8,290 |
| | return on margin | 85% | 387% | **511%** |
| | max drawdown | Rs3,529 | Rs10,510 | Rs4,761 |
| **SENSEX** | short / wing | 0.25 / 0.05 | 0.40 / 0.15 | 0.40 / 0.15 |
| | exit | take 50% | take 65% | hold |
| | stop | 2.5x | 1.5x | 1.5x |
| | gate | IV-RV>=18 | IV-RV>=16 | IV-RV>=16 |
| | sessions | 28 | 32 | 32 |
| | accuracy | **96.4%** | 81.3% | 71.9% |
| | profit factor | 6.74 | 4.69 | 4.73 |
| | net per lot | Rs31,658 | Rs68,969 | Rs90,231 |
| | peak margin | Rs36,732 | Rs21,492 | Rs21,492 |
| | return on margin | 86% | 321% | **420%** |
| | max drawdown | Rs5,511 | Rs7,074 | Rs7,074 |

Each is the winner of an 18,090-cell sweep under a stated objective — SAFE,
highest accuracy at PF >= 3 and drawdown <= 30% of net; MILD, best return on
margin at accuracy >= 75%; AGGRESSIVE, best return on margin at PF >= 2.5 —
and only among configurations whose two halves of the sample are both
positive. All 36 stress scenarios pass: 20- and 30-point execution buffers,
entry IV at +10% and +25%, and buffer and IV together.

A seventh configuration reached 90% on NIFTY and was dropped: its 25% profit
target did not survive a 20-point buffer (PF 3.15 to 1.55). The book that
replaced it reads 87% and is unchanged at 20 points, because holding to the
close never pays an exit spread.

    node managed.js --tier=safe   --market=sensex
    node managed.js --tier=mild   --market=nifty --capital=1000000
    node managed.js --tier=aggressive --market=sensex --stress

`--nofilter` drops the gates, `--nolean` drops the lean, so the contribution
of each is measurable rather than asserted.

## Forward paper trading

    node forward.js plan                   # what to do today, before the open
    node forward.js record --date=...      # settle a session into the journal
    node forward.js journal                # the running paper record

`plan` reads the exchange's own expiry list out of the chain, so it knows
which book is live today without a hardcoded weekday, and prints the part of
each gate that is already decided before the open. `record` runs the same
functions the backtest runs on a session the books were not chosen on, and
appends it to `data/forward/journal.json`.

The whole daily job is one command:

    node update.js                  # today, Asia/Kolkata
    node update.js --date=...       # one named session
    node update.js --no-record      # fetch and merge only

It fetches the day's NSE and BSE bhavcopy and the day's 1-minute index bars,
merges them into the data files, rebuilds the NIFTY spot reference from the
same bars, and settles the session into the journal. Every step is idempotent,
and the minute merge refuses to touch a file holding fewer than 200 days,
because that file is already damaged and wants restoring from git rather than
merging into.

It runs by itself at **19:11 IST every weekday**, after both exchanges have
published, as a scheduled task bound to the session that built this. Each run
fetches, settles, commits and pushes, and refreshes the desk. It records what
the rules did; it never tunes them.

## The desk, on this machine

    node desk/serve.js            # http://localhost:8787
    node desk/serve.js --port=9000

The same page that is published as the artifact, served locally with no
account and no network. `desk/dash-local.js` is a small stand-in for the hosted
dashboard runtime -- it implements only the five calls the page uses (`params`,
`calc`, `draw`, `onData`, `data`) and loads each dataset from `desk/data/`.

`desk/index.html` is the page source and `desk/data/*.json` the frozen
backtest datasets. The one dataset that is not frozen is the forward record:
`serve.js` reads it straight out of `data/forward/journal.json` on every
request, so the local desk always shows what the runner has settled so far.

## Two rules, not one

`managed.js` ships two configurations. They are the same machine — short strangle
with long wings, one 1-minute path, one stop — tuned for opposite objectives.

### High accuracy (default)

    node managed.js

SENSEX expiry day, 0.30d strangle, 0.015d wings, enter 09:30, take profit at 20%
of credit, stop at 2x credit. 50 sessions, 94% accuracy on the reference
definition, PF 2.24, Rs21,166 net per lot on Rs86,637 of worst-day margin.
The win rate is bought with a profit target that caps every winner, so the
return on margin is 24%.

(This read 49 sessions / 93.9% / PF 2.20 / Rs20,514 until the 2026-12-17 expiry
was appended to the bhavcopy. That one session added Rs652 and nothing else
moved. Checked by `verify.js`.)

### Maximum return

Closer strikes, closer wings, no profit target, hold to the close, stop at
1.5x credit. **No regime gate and no lean** — this is the ungated rule.

    node managed.js --market=nifty  --callDelta=0.35 --putDelta=0.35 --wing=0.20 \
                    --entry=30 --notarget --stop=1.5 --nofilter --nolean
    node managed.js --market=sensex --callDelta=0.40 --putDelta=0.40 --wing=0.15 \
                    --entry=15 --notarget --stop=1.5 --nofilter --nolean

| | NIFTY | SENSEX |
|---|---|---|
| short / wing delta | 0.35 / 0.20 | 0.40 / 0.15 |
| entry | 09:45 | 09:30 |
| sessions | 45 | 46 |
| accuracy (reference def) | 66.7% | 65.2% |
| accuracy (net of charges) | 64.4% | 63.0% |
| profit factor | 3.08 | 3.11 |
| net per lot, 12 months | Rs53,296 | Rs1,02,885 |
| worst-day margin per lot | Rs10,129 | Rs21,492 |
| return on margin | 526% | 479% |
| max drawdown | Rs7,668 | Rs11,362 |
| worst session | -Rs2,947 | -Rs5,118 |

Both survive every stress scenario (`--stress`): 20- and 30-point execution
buffers, entry IV +10% and +25%, and buffer plus IV together. Both halves of
the sample are positive in every one.

**`--aggressive` no longer runs this rule.** It became an alias for
`--tier=aggressive`, which adds a regime gate and leans the tested side, and on
NIFTY it moved the short delta from 0.35 to 0.40. It is a different, smaller,
more selective book:

| `--aggressive` today | NIFTY | SENSEX |
|---|---|---|
| gate | 5-day momentum <= +2% | IV-RV >= 16 |
| sat out | 6 of 44 | 15 of 47 |
| sessions | 38 | 32 |
| accuracy (reference def) | 63.2% | 71.9% |
| profit factor | 2.67 | 4.73 |
| net per lot, 12 months | Rs42,384 | Rs90,231 |

Read the two tables as what they are: the ungated rule earns more in total
because it trades more, and the gated one earns more per session it takes. The
controls in `JUDGE.md` are the place that argument gets settled, and so far the
gates have not won it.

One detail worth knowing, because it moves a published number: the ungated
NIFTY book shows 45 sessions here and showed 46 when the table was first
written. The lost session is **2025-12-16**, the second day in the file, worth
-Rs313. It is now skipped because the regime module cannot compute a 10-day
realised vol with one prior day of history, and `managed.js` refuses a session
it cannot describe even when the gates are off. Every one of the other 45
sessions is unchanged to the rupee.

The profit target is what separates the two rules. Removing it roughly triples
net per lot and halves the win rate. The 1.5x stop is load-bearing: `--nostop`
cuts the profit factor to ~2.3 and doubles the drawdown.

### Running both books

NIFTY expiry is Tuesday, SENSEX expiry is Thursday. Over the sample the two
books share **zero** sessions, so one margin pool covers both. Sizing each book
to the same pool at 50% utilisation: 91 sessions, 62.6% accuracy, PF 3.03,
488% a year, max drawdown 53.7% of capital. Sizing both to the larger (SENSEX)
margin instead gives 350% a year for a 39% drawdown.

### What the backtest cannot tell you

The worst day ever observed is far smaller than the worst day the structure
permits: -Rs2,947 against an arithmetic -Rs10,129 on NIFTY (3.4x), -Rs5,118
against -Rs21,492 on SENSEX (4.2x). The sample contains no budget day, no
election result and no overnight gap into expiry. At 50% utilisation the
arithmetic worst day is half the account.
