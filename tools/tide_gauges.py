"""First arrivals of the 2025 Kamchatka tsunami at two Hawaii tide gauges (NOAA CO-OPS, 1-minute water level)."""
import json
import urllib.request
from io import StringIO
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = pd.Timestamp("2025-07-29 23:24:52")
GAUGES = {"1612340": ("Honolulu, Hawaii", 21.3033, -157.8645), "1617760": ("Hilo, Hawaii", 19.7303, -155.0558)}
URL = ("https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=one_minute_water_level&begin_date=20250730%2002:00"
       "&end_date=20250730%2008:00&station={}&datum=MSL&units=metric&time_zone=gmt&format=csv&application=first_wave")

out = []
for sid, (name, lat, lon) in GAUGES.items():
    d = pd.read_csv(StringIO(urllib.request.urlopen(URL.format(sid), timeout=60).read().decode()))
    d.columns = [c.strip() for c in d.columns]
    t = ((pd.to_datetime(d["Date Time"]) - ORIGIN).dt.total_seconds() / 60).values
    v = d.iloc[:, 1].values * 100
    hp = v - pd.Series(v).rolling(31, center=True, min_periods=1).mean().values
    noise = float(np.std(hp[t < 300]))
    thr = 5 * noise
    k = int(np.where((t > 300) & (np.abs(hp) > thr))[0][0])
    j = k
    while j > 0 and np.abs(hp[j - 1]) > 0.25 * thr:
        j -= 1
    out.append({"id": sid, "name": name, "lat": lat, "lon": lon, "arrival_min": float(t[j]), "noise_cm": round(noise, 2),
                "method": "1-minute water level minus a 31-minute running mean; first sample above 5 times the pre-arrival noise, walked back to where it began"})
    print(name, round(t[j], 1), "min after origin")
(ROOT / "data" / "tide_gauges.json").write_text(json.dumps(out, indent=1))
