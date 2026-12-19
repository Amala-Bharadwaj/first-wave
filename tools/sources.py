"""Turn USGS finite-fault models into tsunami source points."""
import json
from pathlib import Path

import pandas as pd

RAW = Path(__file__).resolve().parents[1] / "raw"
DATA = RAW.parent / "data"
ev = pd.read_csv(RAW / "usgs_events.csv", header=None)
out = {}
for _, row in ev.iterrows():
    d = json.loads((RAW / "ffm" / f"{row[11]}_FFM.geojson").read_text())
    pts = []
    for f in d["features"]:
        ring = f["geometry"]["coordinates"][0][:4]
        pts.append({"lat": sum(p[1] for p in ring) / 4, "lon": sum(p[0] for p in ring) / 4,
                    "slip": f["properties"]["slip"], "t0": f["properties"]["trup"]})
    out[row[11]] = pts
(DATA / "finite_faults.json").write_text(json.dumps(out))
print({k: len(v) for k, v in out.items()})
