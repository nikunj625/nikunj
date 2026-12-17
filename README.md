# Nifty barrier probability tools

Reference implementation supporting the desk note *Nifty probability of test:
futures vs options*.

## What this is

`heston_one_touch_qe.py` computes the risk-neutral probability that spot
touches a barrier before expiry, under Heston dynamics, using Andersen's QE
variance scheme with a Brownian-bridge continuity correction.

There is no closed-form first-passage law under Heston, so this is Monte Carlo.
The bridge correction is not optional: without it a daily grid understates
touch probability by 5 to 11 points for a near barrier, silently.

Convention: `one_touch_qe` returns `P_Q(tau_L <= T)`. The deferred-payment
one-touch (pays 1 at T if touched) is worth `exp(-rT)` times that probability.
The pay-at-hit variant is `E[exp(-r*tau) * 1{tau <= T}]`, which is not a
probability and reads low.

## Usage

```python
from heston_one_touch_qe import Heston, one_touch_qe

hp = Heston(v0=0.0256, kappa=2.0, theta=0.0324, sigma_v=0.9, rho=-0.75)
out = one_touch_qe(S0=26000, L=25000, T=21/365, r=0.065, q=0.012, hp=hp,
                   n_steps=252, n_paths=1_000_000, seed=42)
# touch_prob 0.2963, ci95 (0.2954, 0.2971), one_touch_deferred 0.2951
```

Heston parameters above are illustrative. Calibrate to your own surface before
quoting anything.

## Validation

`python validate.py --quick` runs in about 10 seconds and is what CI gates on.
`python validate.py` is the full run, about 90 seconds, with larger path counts
and an extra 1008-step convergence point. Both exit non-zero if any check fails.

Four checks:

| Check | Method | Expected |
| --- | --- | --- |
| GBM limit | `sigma_v` to 1e-6, `rho = 0`, three barriers against the closed form | within ~0.5 MC standard errors |
| Martingale | `E[S_T]` against `S0 * exp((r-q)T)`, `rho = -0.75` | within a few bp |
| Bridge correction | daily grid, bridge on versus off | on is materially higher |
| Step convergence | 21 to 1008 steps, bridge on | stable to within ~0.5 pt |

Last full run: GBM limit matched to z = +0.07 / -0.51 / +0.17; martingale error
-0.0014%; bridge correction worth 5.1 to 11.5 points; step convergence 0.293 to
0.298.

The suite is adversarially checked: disabling the bridge correction in the
estimator makes seven of these checks fail, across three of the four tests.

## Requirements

numpy for the Monte Carlo. scipy only for `gbm_touch_prob`, the validator.

## Caveat

Heston does not reproduce the steep short-dated skew on Nifty weeklies.
Calibrated parameters come out unstable there and the touch number inherits
that instability. For weekly barriers treat the output as indicative.
