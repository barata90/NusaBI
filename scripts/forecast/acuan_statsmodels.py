#!/usr/bin/env python3
"""
Acuan peramalan Sub-fase 3D: menghitung nilai pembanding dengan statsmodels untuk test
`src/forecast/forecast.test.ts`, lalu menulisnya ke `src/test/fixtures/forecast-statsmodels.json`.

Yang dibandingkan:
- Rekursi ETS dengan parameter dan keadaan awal tertentu (`initialization_method='known'`):
  nilai dugaan satu langkah, SSE, dan ramalan, dari `ExponentialSmoothing` (bentuk komponen
  Holt-Winters) dan `ETSModel` (bentuk inovasi; β ETSModel = α·β*).
- Faktor varians ramalan (interval prediksi bentuk tertutup) dari `ETSModel.get_prediction`:
  ((batas atas − rata-rata) / z)² / σ², dengan σ² statsmodels = SSE / n.
- SSE minimum hasil optimasi statsmodels dengan keadaan awal yang sama dan batas φ [0,8; 0,98];
  optimasi NusaBI harus mencapai SSE yang sama atau lebih kecil.
- Keadaan awal heuristik ditulis ulang di sini secara terpisah dari `src/forecast/ets.ts`
  (rata-rata bergerak terpusat 2×m, regresi sepuluh nilai pertama pada waktu sebenarnya).

Catatan: ramalan `ExponentialSmoothing` (statsmodels 0.15.0) pada langkah h = m, 2m, ... memakai
indeks musiman satu siklus lebih lama dari rumus Hyndman dkk. (2008) s[n + ((h − 1) mod m) + 1 − m];
`ETSModel` mengikuti rumus itu. Ramalan NusaBI karena itu dibandingkan dengan `ETSModel` di semua
langkah, dan dengan `ExponentialSmoothing` hanya pada langkah yang bukan kelipatan m.

Jalankan: python3 scripts/forecast/acuan_statsmodels.py   (butuh numpy, pandas, statsmodels)
"""
import json
import os
import warnings

import numpy as np
import pandas as pd
import statsmodels
from statsmodels.tsa.exponential_smoothing.ets import ETSModel
from statsmodels.tsa.holtwinters import ExponentialSmoothing

warnings.filterwarnings("ignore")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "src", "test", "fixtures", "forecast-statsmodels.json")
Z95 = 1.959963984540054

FAMILIES = {
    "ses": ("none", False),
    "holt": ("additive", False),
    "damped": ("damped", False),
    "seasonal": ("none", True),
    "hw": ("additive", True),
    "hwDamped": ("damped", True),
}


def series():
    """Deret uji deterministik (disimpan di fixture, tidak dibangkitkan ulang di TypeScript)."""
    rng = np.random.default_rng(20261218)
    out = []
    t = np.arange(48)
    out.append({"id": "kuartalan", "m": 4, "y": (200 + 1.5 * t + 12 * np.cos(2 * np.pi * t / 4) + rng.normal(0, 3, 48)).round(4).tolist()})
    t = np.arange(72)
    season = np.array([-8, -10, -3, 2, 6, 9, 11, 10, 5, 0, -6, -16], dtype=float)
    out.append({"id": "bulanan", "m": 12, "y": (500 + 0.8 * t + season[t % 12] * 2 + rng.normal(0, 4, 72)).round(4).tolist()})
    t = np.arange(36)
    out.append({"id": "tanpa_musim", "m": 1, "y": (50 + 0.6 * t + np.cumsum(rng.normal(0, 1.2, 36))).round(4).tolist()})
    return out


def centered_ma(x, m):
    out = [None] * len(x)
    if m % 2 == 1:
        h = (m - 1) // 2
        for i in range(h, len(x) - h):
            out[i] = sum(x[i - h : i + h + 1]) / m
    else:
        h = m // 2
        for i in range(h, len(x) - h):
            out[i] = (0.5 * x[i - h] + 0.5 * x[i + h] + sum(x[i - h + 1 : i + h])) / m
    return out


def heuristic_init(y, trend, seasonal, m):
    if seasonal:
        cycles = min(5, len(y) // m)
        x = list(y[: cycles * m])
        ma = centered_ma(x, m)
        idx = [[] for _ in range(m)]
        for i, v in enumerate(ma):
            if v is not None:
                idx[i % m].append(x[i] - v)
        s = np.array([np.mean(v) for v in idx])
        s = s - s.mean()
        pts = [(i + 1, v) for i, v in enumerate(ma) if v is not None][:10]
    else:
        s = np.array([])
        pts = [(i + 1, v) for i, v in enumerate(y[:10])]
    ts = np.array([p[0] for p in pts], dtype=float)
    vs = np.array([p[1] for p in pts], dtype=float)
    if trend == "none":
        return float(vs.mean()), 0.0, s.tolist()
    b = np.sum((ts - ts.mean()) * (vs - vs.mean())) / np.sum((ts - ts.mean()) ** 2)
    a = vs.mean() - b * ts.mean()
    return float(a), float(b), s.tolist()


def sm_kwargs(trend, seasonal, m):
    return dict(
        trend=None if trend == "none" else "add",
        damped_trend=trend == "damped",
        seasonal="add" if seasonal else None,
        seasonal_periods=m if seasonal else None,
    )


def known(l0, b0, s0, trend, seasonal):
    kw = dict(initialization_method="known", initial_level=l0)
    if trend != "none":
        kw["initial_trend"] = b0
    if seasonal:
        kw["initial_seasonal"] = s0
    return kw


def main():
    cases = []
    for ser in series():
        y = np.array(ser["y"])
        n = len(y)
        m = ser["m"]
        for fam, (trend, seasonal) in FAMILIES.items():
            if seasonal and m < 2:
                continue
            l0, b0, s0 = heuristic_init(y, trend, seasonal, m)
            alpha, beta, gamma, phi = 0.35, 0.15 if trend != "none" else 0.0, 0.2 if seasonal else 0.0, 0.9 if trend == "damped" else 1.0
            hw = ExponentialSmoothing(y, **sm_kwargs(trend, seasonal, m), **known(l0, b0, s0, trend, seasonal))
            fixed = dict(smoothing_level=alpha)
            if trend != "none":
                fixed["smoothing_trend"] = beta
            if seasonal:
                fixed["smoothing_seasonal"] = gamma
            if trend == "damped":
                fixed["damping_trend"] = phi
            r = hw.fit(optimized=False, **fixed)
            h = max(2 * m, 6)
            # Interval bentuk tertutup ETSModel (β = α·β*).
            ets = ETSModel(pd.Series(y, index=pd.RangeIndex(n)), error="add", **sm_kwargs(trend, seasonal, m), **known(l0, b0, s0, trend, seasonal))
            ef = {"smoothing_level": alpha}
            if trend != "none":
                ef["smoothing_trend"] = alpha * beta
            if seasonal:
                ef["smoothing_seasonal"] = gamma
            if trend == "damped":
                ef["damping_trend"] = phi
            with ets.fix_params(ef):
                er = ets.fit(disp=False)
            pf = er.get_prediction(start=n, end=n + h - 1).summary_frame(alpha=0.05)
            sigma2 = er.mse
            factors = (((pf["pi_upper"].values - pf["mean"].values) / Z95) ** 2 / sigma2).tolist()
            # Optimasi statsmodels dengan keadaan awal yang sama.
            bounds = {"damping_trend": (0.8, 0.98)} if trend == "damped" else None
            opt = ExponentialSmoothing(y, **sm_kwargs(trend, seasonal, m), **known(l0, b0, s0, trend, seasonal), bounds=bounds).fit(optimized=True, use_brute=True)
            cases.append(
                {
                    "series": ser["id"],
                    "family": fam,
                    "m": m,
                    "init": {"level": l0, "trend": b0, "season": s0},
                    "params": {"alpha": alpha, "beta": beta, "gamma": gamma, "phi": phi},
                    "fitted": np.asarray(r.fittedvalues).tolist(),
                    "sse": float(r.sse),
                    "forecast": np.asarray(r.forecast(h)).tolist(),
                    "etsForecast": pf["mean"].values.tolist(),
                    "varianceFactors": factors,
                    "optimizedSse": float(opt.sse),
                    "optimizedParams": {k: float(v) for k, v in opt.params.items() if k in ("smoothing_level", "smoothing_trend", "smoothing_seasonal", "damping_trend") and v is not None and not np.isnan(v)},
                }
            )
    data = {
        "keterangan": "Dibuat oleh scripts/forecast/acuan_statsmodels.py; jangan diubah manual.",
        "statsmodels": statsmodels.__version__,
        "series": series(),
        "cases": cases,
    }
    with open(OUT, "w") as f:
        json.dump(data, f, indent=1)
        f.write("\n")
    print(f"{len(cases)} kasus ditulis ke {OUT}")


if __name__ == "__main__":
    main()
