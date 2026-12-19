"""Fit how the observed-minus-model arrival grows with travel time (Theil-Sen)."""
import json
from pathlib import Path

import numpy as np
from scipy.stats import theilslopes

path = Path(__file__).resolve().parents[1] / "data" / "validation.json"
v = json.loads(path.read_text())
rows = [r for e in v["models"]["fault0.5"].values() for r in e["rows"]]
pred = np.array([r["pred"] for r in rows])
res = np.array([r["res"] for r in rows])
fit = theilslopes(res, pred, 0.95)
v["delay"] = {"model": "fault0.5", "n": len(rows), "slopePct": 100 * fit.slope, "lowPct": 100 * fit.low_slope,
              "highPct": 100 * fit.high_slope, "interceptMin": fit.intercept, "method": "Theil-Sen slope of observed minus model against model travel time, all picks"}
path.write_text(json.dumps(v, indent=1))
print(v["delay"])
