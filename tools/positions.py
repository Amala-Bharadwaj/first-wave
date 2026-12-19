"""Collect DART deployment positions from the NCEI deployment pages."""
import json
import re
import time
import urllib.request
from pathlib import Path

RAW = Path(__file__).resolve().parents[1] / "raw"
ids = sorted({f.name[:5] for f in (RAW / "dart").glob("*.txt.gz")})
out = {}
for sid in ids:
    try:
        page = urllib.request.urlopen(f"https://www.ngdc.noaa.gov/hazard/dart/deployments/{sid}/", timeout=30).read().decode("utf-8", "ignore")
    except Exception as e:
        print(sid, "failed", e)
        continue
    deps = []
    for m in re.finditer(r'"(\d{5})_(\d{8})to(\d{8})":\s*\{(.*?)\n\s*\}', page, re.S):
        lat = re.search(r'"latitude":\s*"([-\d.]+)"', m[4])
        lon = re.search(r'"longitude":\s*"([-\d.]+)"', m[4])
        if lat and lon:
            deps.append({"start": m[2], "end": m[3], "lat": float(lat[1]), "lon": float(lon[1])})
    out[sid] = deps
    print(sid, len(deps))
    time.sleep(0.5)
(RAW / "deployments.json").write_text(json.dumps(out, indent=1))
