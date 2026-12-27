"""Angka acuan untuk src/stats, dihitung dengan SciPy, statsmodels, dan scikit-learn.

pip install scipy statsmodels scikit-learn
python scripts/stats/acuan_scipy.py > src/test/fixtures/stats-scipy.json
"""

import json

import numpy as np
from scipy import stats
from sklearn.cluster import KMeans
from sklearn.datasets import load_iris
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import StandardScaler
from statsmodels.stats.multitest import multipletests
from statsmodels.stats.proportion import confint_proportions_2indep, proportion_confint, proportions_ztest, samplesize_proportions_2indep_onetail

out = {}
out["normal"] = [[z, float(2 * stats.norm.sf(z))] for z in (0.0, 0.1, 0.5, 1.0, 1.7, 1.96, 2.5758, 4.0, 6.5, 12.0, 30.0)]
out["normalInv"] = [[p, float(stats.norm.ppf(p))] for p in (1e-9, 0.001, 0.02, 0.025, 0.1, 0.5, 0.8, 0.95, 0.975, 0.995, 0.99999)]
out["t"] = [[t, df, float(2 * stats.t.sf(t, df))] for t, df in ((0.3, 1.5), (1.0, 3), (2.1, 9.7), (2.0, 30), (3.5, 120), (8.0, 14.2), (15.0, 5000))]
out["tCritical"] = [[a, df, float(stats.t.isf(a / 2, df))] for a, df in ((0.05, 1.5), (0.05, 9.7), (0.01, 30), (0.1, 400), (0.05, 1e6))]
out["chi2"] = [[x, df, float(stats.chi2.sf(x, df))] for x, df in ((0.5, 1), (3.84, 1), (10.0, 4), (25.0, 12), (150.0, 40), (600.0, 9))]
out["wilson"] = [[x, n, lv, *map(float, proportion_confint(x, n, 1 - lv, "wilson"))] for x, n, lv in ((0, 20, 0.95), (3, 40, 0.95), (550, 1000, 0.99), (999, 1000, 0.9), (12, 12, 0.95))]
shares = []
for x1, n1, x2, n2 in ((30, 400, 52, 410), (1200, 24000, 1420, 24500), (3, 50, 9, 60), (400, 800, 401, 800)):
    p = float(proportions_ztest([x2, x1], [n2, n1])[1])
    lo, hi = confint_proportions_2indep(x2, n2, x1, n1, method="newcomb", compare="diff")
    shares.append([x1, n1, x2, n2, x2 / n2 - x1 / n1, float(lo), float(hi), p])
out["shares"] = shares
avg = []
for a, b in (((50.0, 10.0, 40), (55.0, 14.0, 35)), ((98000.0, 31000.0, 5200), (101500.0, 29500.0, 4100)), ((3.1, 0.4, 6), (3.2, 1.9, 9))):
    r = stats.ttest_ind_from_stats(b[0], b[1], b[2], a[0], a[1], a[2], equal_var=False)
    va, vb = a[1] ** 2 / a[2], b[1] ** 2 / b[2]
    df = (va + vb) ** 2 / (va**2 / (a[2] - 1) + vb**2 / (b[2] - 1))
    h = stats.t.isf(0.025, df) * np.sqrt(va + vb)
    avg.append([*a, *b, b[0] - a[0], float(b[0] - a[0] - h), float(b[0] - a[0] + h), float(r.pvalue)])
out["averages"] = avg
groups = [[30, 400], [52, 410], [41, 395], [20, 380]]
c = stats.chi2_contingency([[x, n - x] for x, n in groups], correction=False)
out["same"] = {"groups": groups, "chi2": float(c.statistic), "df": int(c.dof), "p": float(c.pvalue)}
ps = [0.001, 0.02, 0.03, 0.04, 0.5, 0.9, 0.02]
out["many"] = {"p": ps, "holm": list(map(float, multipletests(ps, method="holm")[1])), "bh": list(map(float, multipletests(ps, method="fdr_bh")[1]))}
out["sample"] = [[pa, pb, float(samplesize_proportions_2indep_onetail(pb - pa, pa, 0.8, 1, 0.05, 0, "two-sided"))] for pa, pb in ((0.10, 0.12), (0.05, 0.08), (0.5, 0.45))]
iris = load_iris().data
z = StandardScaler().fit_transform(iris)
out["clusters"] = {"rows": iris.tolist(), "runs": []}
for k in (2, 3, 4):
    m = KMeans(k, n_init=60, random_state=1).fit(z)
    out["clusters"]["runs"].append({"k": k, "cost": float(m.inertia_), "labels": m.labels_.tolist(), "score": float(silhouette_score(z, m.labels_))})
print(json.dumps(out))
