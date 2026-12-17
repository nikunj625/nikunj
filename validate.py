import numpy as np
from heston_one_touch_qe import Heston, one_touch_qe, gbm_touch_prob

print("=== TEST 1: GBM limit (sigma_v -> 0, rho = 0) ===")
sigma = 0.16
S0, T, r, q = 26000.0, 21/365, 0.065, 0.012
hp = Heston(v0=sigma**2, kappa=1.0, theta=sigma**2, sigma_v=1e-6, rho=0.0)
for L in (25000.0, 25500.0, 27000.0):
    mc = one_touch_qe(S0, L, T, r, q, hp, n_steps=252, n_paths=400_000, seed=7)
    an = gbm_touch_prob(S0, L, T, r, q, sigma)
    err = mc["touch_prob"] - an
    print(f"  L={L:>8.0f}  MC={mc['touch_prob']:.5f} (se {mc['std_error']:.5f})  "
          f"analytic={an:.5f}  diff={err:+.5f}  z={err/mc['std_error']:+.2f}")

print("\n=== TEST 2: martingale check E[S_T] vs S0*exp((r-q)T) ===")
hp2 = Heston(v0=0.0256, kappa=2.0, theta=0.0324, sigma_v=0.9, rho=-0.75)
mc = one_touch_qe(S0, 1.0, T, r, q, hp2, n_steps=252, n_paths=400_000, seed=11)
target = S0*np.exp((r-q)*T)
print(f"  E[S_T] = {mc['terminal_mean_spot']:.2f}   target = {target:.2f}   "
      f"rel err = {(mc['terminal_mean_spot']/target - 1)*100:+.4f}%")

print("\n=== TEST 3: bridge correction size (near barrier, daily grid) ===")
for L in (25000.0, 25500.0, 25800.0):
    on  = one_touch_qe(S0, L, T, r, q, hp2, n_steps=21, n_paths=400_000, seed=3, bridge=True)
    off = one_touch_qe(S0, L, T, r, q, hp2, n_steps=21, n_paths=400_000, seed=3, bridge=False)
    print(f"  L={L:>8.0f}  bridge={on['touch_prob']:.4f}  "
          f"no-bridge={off['touch_prob']:.4f}  understated by {100*(on['touch_prob']-off['touch_prob']):.2f} pts")

print("\n=== TEST 4: step-count convergence with bridge on ===")
for n in (21, 63, 252, 1008):
    mc = one_touch_qe(S0, 25000.0, T, r, q, hp2, n_steps=n, n_paths=400_000, seed=5)
    print(f"  n_steps={n:>5}  touch={mc['touch_prob']:.4f} (se {mc['std_error']:.4f})")

print("\n=== TEST 5: Nifty illustrative case vs the doc's 2x rule ===")
mc = one_touch_qe(S0, 25000.0, T, r, q, hp2, n_steps=252, n_paths=1_000_000, seed=42)
print(f"  Heston QE touch prob = {mc['touch_prob']:.4f}  95% CI {mc['ci95'][0]:.4f}-{mc['ci95'][1]:.4f}")
print(f"  deferred one-touch   = {mc['one_touch_deferred']:.4f}")
