# One-touch barrier probability under Heston.
# Andersen QE variance scheme + Brownian-bridge continuity correction.
# Returns P_Q(tau_L <= T). Deferred one-touch value = exp(-rT) * that.
# numpy only; scipy used solely by the GBM validator.

from dataclasses import dataclass
import numpy as np


@dataclass(frozen=True)
class Heston:
    v0: float        # initial VARIANCE, not vol
    kappa: float     # mean-reversion speed
    theta: float     # long-run variance
    sigma_v: float   # vol of vol
    rho: float       # spot/vol correlation; strongly negative for equity indices


def _qe_variance_step(v, kappa, theta, sigma_v, dt, z_v, u, psi_c=1.5):
    # Moment-matches v_{t+dt} | v_t: squared-normal below psi_c, mass-at-zero
    # plus exponential above it. Never returns a negative variance.
    e = np.exp(-kappa * dt)
    m = theta + (v - theta) * e
    s2 = ((v * sigma_v**2 * e / kappa) * (1.0 - e)
          + (theta * sigma_v**2 / (2.0 * kappa)) * (1.0 - e) ** 2)
    psi = s2 / np.maximum(m * m, 1e-300)
    out = np.empty_like(v)

    quad = psi <= psi_c
    if np.any(quad):
        inv = 2.0 / psi[quad]
        b2 = np.maximum(inv - 1.0 + np.sqrt(inv) * np.sqrt(inv - 1.0), 0.0)
        a = m[quad] / (1.0 + b2)
        out[quad] = a * (np.sqrt(b2) + z_v[quad]) ** 2

    expo = ~quad
    if np.any(expo):
        psi_e = psi[expo]
        p = (psi_e - 1.0) / (psi_e + 1.0)
        beta = (1.0 - p) / m[expo]
        uu = u[expo]
        res = np.zeros_like(uu)
        above = uu > p
        res[above] = np.log((1.0 - p[above]) / (1.0 - uu[above])) / beta[above]
        out[expo] = res

    return out


def one_touch_qe(S0, L, T, r, q, hp, n_steps=252, n_paths=200_000,
                 seed=None, antithetic=True, bridge=True, psi_c=1.5):
    # bridge=False biases the probability DOWN, badly for a near barrier.
    # Run both to size your discretisation error.
    if n_steps < 1 or n_paths < 2:
        raise ValueError('n_steps >= 1 and n_paths >= 2 required')
    if S0 == L:
        return {'touch_prob': 1.0, 'std_error': 0.0,
                'one_touch_deferred': float(np.exp(-r * T))}

    dt = T / n_steps
    rng = np.random.default_rng(seed)
    kappa, theta, sigma_v, rho = hp.kappa, hp.theta, hp.sigma_v, hp.rho

    # Andersen log-spot constants, central discretisation (gamma1 = gamma2 = 1/2).
    g1 = g2 = 0.5
    K0 = -rho * kappa * theta * dt / sigma_v
    K1 = g1 * dt * (kappa * rho / sigma_v - 0.5) - rho / sigma_v
    K2 = g2 * dt * (kappa * rho / sigma_v - 0.5) + rho / sigma_v
    K3 = g1 * dt * (1.0 - rho**2)
    K4 = g2 * dt * (1.0 - rho**2)

    signs = (1.0, -1.0) if antithetic else (1.0,)
    n_base = n_paths // len(signs)

    v = np.full(n_base, hp.v0)
    log_L = np.log(L)
    x = np.full((len(signs), n_base), np.log(S0))
    survive = np.ones((len(signs), n_base))
    down = L < S0

    for _ in range(n_steps):
        z_v = rng.standard_normal(n_base)
        u = rng.random(n_base)
        v_next = _qe_variance_step(v, kappa, theta, sigma_v, dt, z_v, u, psi_c)

        z_s = rng.standard_normal(n_base)
        drift = (r - q) * dt + K0 + K1 * v + K2 * v_next
        vol = np.sqrt(np.maximum(K3 * v + K4 * v_next, 0.0))
        v_bar = 0.5 * (v + v_next)

        for i, sgn in enumerate(signs):
            x_new = x[i] + drift + vol * (sgn * z_s)
            d0, d1 = x[i] - log_L, x_new - log_L
            alive = (d0 > 0) & (d1 > 0) if down else (d0 < 0) & (d1 < 0)

            if bridge:
                # d0*d1 > 0 on either side of the barrier, so one form serves both.
                p_cross = np.zeros(n_base)
                ok = alive & (v_bar > 0)
                p_cross[ok] = np.exp(-2.0 * d0[ok] * d1[ok] / (v_bar[ok] * dt))
                survive[i] *= np.where(alive, 1.0 - p_cross, 0.0)
            else:
                survive[i] *= alive

            x[i] = x_new

        v = v_next

    touched = 1.0 - survive.ravel()
    prob = float(touched.mean())
    se = float(touched.std(ddof=1) / np.sqrt(touched.size))
    return {
        'touch_prob': prob,
        'std_error': se,
        'ci95': (prob - 1.96 * se, prob + 1.96 * se),
        'one_touch_deferred': float(np.exp(-r * T) * prob),
        'terminal_mean_spot': float(np.exp(x).mean()),   # martingale check
    }


def gbm_touch_prob(S0, L, T, r, q, sigma):
    # Closed-form GBM first passage. Validation target: set sigma_v tiny,
    # v0 = theta = sigma**2, rho = 0 and one_touch_qe must reproduce this.
    from scipy.stats import norm
    sd = sigma * np.sqrt(T)
    m = (r - q - 0.5 * sigma**2) * T
    if L < S0:
        b = np.log(S0 / L)
        return float(norm.cdf((-b - m) / sd)
                     + np.exp(-2.0 * m * b / sd**2) * norm.cdf((-b + m) / sd))
    b = np.log(L / S0)
    return float(norm.cdf((-b + m) / sd)
                 + np.exp(2.0 * m * b / sd**2) * norm.cdf((-b - m) / sd))
