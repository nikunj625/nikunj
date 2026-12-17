"""Validation suite for the Heston QE one-touch estimator.

Exits non-zero if any check fails, so CI can gate on it.

    python validate.py            # full run, ~90s
    python validate.py --quick    # reduced path counts, ~15s, same assertions
"""

import argparse
import sys

import numpy as np

from heston_one_touch_qe import Heston, one_touch_qe, gbm_touch_prob

S0, T, R, Q = 26000.0, 21 / 365, 0.065, 0.012
HP = Heston(v0=0.0256, kappa=2.0, theta=0.0324, sigma_v=0.9, rho=-0.75)

_failures = []


def check(name, ok, detail):
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {detail}")
    if not ok:
        _failures.append(name)


def test_gbm_limit(n_paths):
    # With vol-of-vol driven to zero and no correlation, Heston degenerates to
    # GBM and must reproduce the closed-form first-passage probability.
    print("\nTEST 1: GBM limit (sigma_v -> 0, rho = 0)")
    sigma = 0.16
    hp = Heston(v0=sigma**2, kappa=1.0, theta=sigma**2, sigma_v=1e-6, rho=0.0)
    for L in (25000.0, 25500.0, 27000.0):
        mc = one_touch_qe(S0, L, T, R, Q, hp, n_steps=252, n_paths=n_paths, seed=7)
        analytic = gbm_touch_prob(S0, L, T, R, Q, sigma)
        z = (mc["touch_prob"] - analytic) / mc["std_error"]
        check(f"L={L:.0f}", abs(z) <= 4.0,
              f"MC={mc['touch_prob']:.5f} analytic={analytic:.5f} z={z:+.2f} (tol |z|<=4)")


def test_martingale(n_paths):
    # Discounted spot must be a martingale under Q.
    print("\nTEST 2: martingale, E[S_T] vs S0*exp((r-q)T)")
    mc = one_touch_qe(S0, 1.0, T, R, Q, HP, n_steps=252, n_paths=n_paths, seed=11)
    target = S0 * np.exp((R - Q) * T)
    rel = mc["terminal_mean_spot"] / target - 1.0
    check("martingale", abs(rel) <= 5e-4, f"rel err {rel*100:+.4f}% (tol 0.05%)")


def test_bridge(n_paths):
    # The bridge correction must materially raise the estimate on a coarse grid.
    print("\nTEST 3: bridge correction on a 21-step grid")
    for L in (25000.0, 25500.0, 25800.0):
        on = one_touch_qe(S0, L, T, R, Q, HP, n_steps=21, n_paths=n_paths, seed=3, bridge=True)
        off = one_touch_qe(S0, L, T, R, Q, HP, n_steps=21, n_paths=n_paths, seed=3, bridge=False)
        gap = on["touch_prob"] - off["touch_prob"]
        check(f"L={L:.0f}", gap >= 0.02,
              f"on={on['touch_prob']:.4f} off={off['touch_prob']:.4f} gap={gap*100:.2f}pts (tol >=2pts)")


def test_convergence(n_paths, step_counts):
    # With the bridge on, the estimate must be near step-count independent.
    print("\nTEST 4: step-count convergence, bridge on")
    probs = []
    for n in step_counts:
        mc = one_touch_qe(S0, 25000.0, T, R, Q, HP, n_steps=n, n_paths=n_paths, seed=5)
        probs.append(mc["touch_prob"])
        print(f"    n_steps={n:>5}  touch={mc['touch_prob']:.4f} (se {mc['std_error']:.4f})")
    spread = max(probs) - min(probs)
    check("convergence", spread <= 0.015, f"spread {spread:.4f} (tol 0.015)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true",
                    help="reduced path and step counts for CI")
    args = ap.parse_args()

    n_paths = 100_000 if args.quick else 400_000
    step_counts = (21, 63, 252) if args.quick else (21, 63, 252, 1008)

    print(f"Heston QE one-touch validation ({'quick' if args.quick else 'full'}, "
          f"n_paths={n_paths:,})")
    test_gbm_limit(n_paths)
    test_martingale(n_paths)
    test_bridge(n_paths)
    test_convergence(n_paths, step_counts)

    print()
    if _failures:
        print(f"FAILED: {len(_failures)} check(s): {', '.join(_failures)}")
        return 1
    print("All checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
