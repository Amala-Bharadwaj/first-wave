"""Pick first tsunami arrivals from NDBC DART bottom-pressure records.

Tides are removed with a harmonic fit to the 30 days before the earthquake.
The detector then follows the one DART buoys run on board: a cubic fitted to
the previous three hours predicts the next minutes, and an arrival is declared
when the record leaves that prediction by more than the threshold and stays
out for several minutes. The pick never looks at a model travel time.
"""
import gzip
import html
import json
import re
from pathlib import Path

import numpy as np
import pandas as pd
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "raw"
QA = RAW / "qa"
QA.mkdir(exist_ok=True)

EVENTS = {
    "kamchatka2025": ("2025 Kamchatka, Mw 8.8", 2025),
    "tohoku2011": ("2011 Tohoku, Japan, Mw 9.1", 2011),
    "maule2010": ("2010 Maule, Chile, Mw 8.8", 2010),
    "illapel2015": ("2015 Illapel, Chile, Mw 8.3", 2015),
}
TIDES_H = [12.4206012, 12.0, 12.65834751, 23.93447213, 25.81933871]
FIT_DAYS = 30
CODA_MIN = 20
SEISMIC_KM_S = 2.5
FIT_WINDOW = 180
FIT_GAP = 10
HOLD_MIN = 5
RECENT_MIN = 20
K_SIGMA = 5
MIN_CM = 1.0
ATLANTIC = ("41", "42", "44")


def gc_km(lat1, lon1, lat2, lon2):
    p1, p2, dl = np.radians(lat1), np.radians(lat2), np.radians(lon2 - lon1)
    a = np.sin((p2 - p1) / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return float(2 * 6371 * np.arcsin(np.sqrt(a)))


def usgs_events():
    df = pd.read_csv(RAW / "usgs_events.csv", header=None)
    out = {}
    for key, (name, year) in EVENTS.items():
        row = df[df[0].str.startswith(str(year))].iloc[0]
        out[key] = {"name": name, "origin": row[0], "lat": float(row[1]), "lon": float(row[2]), "usgs_id": row[11]}
    return out


def station_table():
    pos = {}
    for line in (RAW / "station_table.txt").read_text(encoding="utf-8", errors="ignore").splitlines():
        parts = line.split("|")
        if len(parts) < 7:
            continue
        m = re.match(r"\s*([\d.]+) ([NS]) ([\d.]+) ([EW])", html.unescape(parts[6]))
        if m:
            lat = float(m[1]) * (1 if m[2] == "N" else -1)
            lon = float(m[3]) * (1 if m[4] == "E" else -1)
            pos[parts[0].strip()] = (lat, lon, parts[4].strip())
    return pos


def position(sid, when, table, deployments):
    day = when.strftime("%Y%m%d")
    for d in deployments.get(sid, []):
        if d["start"] <= day <= d["end"]:
            return d["lat"], d["lon"], "NCEI deployment " + d["start"] + "-" + d["end"]
    if sid in table:
        return table[sid][0], table[sid][1], "NDBC station table (current position)"
    return None


def load(path):
    rows = []
    with gzip.open(path, "rt") as f:
        for line in f:
            if line.startswith("#"):
                continue
            p = line.split()
            if len(p) < 8:
                continue
            rows.append((f"{p[0]}-{p[1]}-{p[2]} {p[3]}:{p[4]}:{p[5]}", int(p[6]), float(p[7])))
    df = pd.DataFrame(rows, columns=["t", "type", "h"])
    df = df[df.h < 9000]
    df["t"] = pd.to_datetime(df.t, utc=True)
    return df.sort_values(["t", "type"]).drop_duplicates("t", keep="last").set_index("t")


def tidal_design(hours):
    cols = [np.ones_like(hours), hours]
    for period in TIDES_H:
        w = 2 * np.pi / period
        cols += [np.cos(w * hours), np.sin(w * hours)]
    return np.column_stack(cols)


def per_minute(df, origin):
    hours = (df.index - origin).total_seconds().values / 3600
    fit = (hours >= -24 * FIT_DAYS) & (hours < 0)
    if fit.sum() < 100:
        return None
    coef, *_ = np.linalg.lstsq(tidal_design(hours[fit]), df.h.values[fit], rcond=None)
    win = (hours >= -6) & (hours <= 24)
    w = df[win].copy()
    w["r"] = (w.h.values - tidal_design(hours[win]) @ coef) * 100
    w["min"] = hours[win] * 60
    idx = pd.to_timedelta(w["min"], unit="min")
    r = w.set_index(idx)["r"].resample("1min").mean()
    hi = w.type.values >= 2
    native = w[hi].set_index(idx[hi])["r"].resample("1min").count().reindex(r.index, fill_value=0) > 0
    r = r.interpolate(limit=16, limit_area="inside").rolling(5, center=True, min_periods=1).median()
    return r.index.total_seconds().values / 60, r.values, native.values


def cubic_dev(mins, vals, valid, t_end, t_eval):
    sel = valid & (mins >= t_end - FIT_WINDOW) & (mins < t_end)
    recent = valid & (mins >= t_end - RECENT_MIN) & (mins < t_end)
    if sel.sum() < 60 or recent.sum() < RECENT_MIN * 0.8:
        return None
    c = np.polyfit(mins[sel] - t_end, vals[sel], 3)
    return vals[t_eval] - np.polyval(c, mins[t_eval] - t_end)


def pick(mins, vals, native, dist_km):
    mask = CODA_MIN + dist_km / SEISMIC_KM_S / 60
    valid = ~np.isnan(vals) & ((mins < 0) | (mins > mask))
    pre = np.where((mins >= -FIT_WINDOW) & (mins < 0) & valid)[0]
    if len(pre) < 60:
        return {"status": "no record before the earthquake"}
    c = np.polyfit(mins[pre], vals[pre], 3)
    noise = max(float(np.std(vals[pre] - np.polyval(c, mins[pre]))), 0.2)
    post = np.where(valid & (mins > mask) & (mins <= mask + RECENT_MIN + FIT_GAP))[0]
    if len(post) >= 15:
        cp = np.polyfit(mins[post], vals[post], 3)
        noise = max(noise, float(np.std(vals[post] - np.polyval(cp, mins[post]))))
    thr = max(K_SIGMA * noise, MIN_CM)
    base = {"noise_cm": round(noise, 3), "thr_cm": round(thr, 3), "mask_min": round(mask, 1)}
    for t in np.where(valid & (mins > mask))[0]:
        hold = np.arange(t, min(t + HOLD_MIN, len(mins)))
        if len(hold) < HOLD_MIN or not valid[hold].all():
            continue
        d = cubic_dev(mins, vals, valid, mins[t] - FIT_GAP, hold)
        if d is None or abs(d[0]) <= thr:
            continue
        sign = np.sign(d[0])
        if not np.all(sign * d > 0.5 * thr):
            continue
        back = np.arange(max(0, t - 60), t + 1)
        db = cubic_dev(mins, vals, valid, mins[t] - FIT_GAP, back)
        j = len(back) - 1
        while j > 0 and valid[back[j - 1]] and sign * db[j - 1] > 0.25 * thr:
            j -= 1
        onset = back[j]
        if not native[max(0, onset - 10):t + 1].all():
            return {"status": "onset not inside the 1-minute record", **base}
        peak = float(np.nanmax(np.abs(cubic_dev(mins, vals, valid, mins[t] - FIT_GAP, np.arange(t, min(t + 90, len(mins)))))))
        return {"status": "ok", "arrival_min": float(mins[onset]), "detect_min": float(mins[t]),
                "first_motion": "up" if sign > 0 else "down", "peak_cm": round(peak, 2), "snr": round(peak / noise, 1), **base}
    return {"status": "no arrival above threshold", **base}


def main():
    evs = usgs_events()
    table = station_table()
    deployments = json.loads((RAW / "deployments.json").read_text())
    out = {"method": {"tide": f"harmonic fit ({len(TIDES_H)} constituents plus a linear trend) to the {FIT_DAYS} days before the earthquake",
                      "despike": "5-minute running median of 1-minute means",
                      "seismic_mask": f"origin + distance / {SEISMIC_KM_S} km/s + {CODA_MIN} minutes",
                      "detector": f"cubic fitted to the previous {FIT_WINDOW} minutes (ending {FIT_GAP} minutes back, and only once {RECENT_MIN} minutes of clean record follow the seismic mask); arrival when the record leaves it by more than max({K_SIGMA} x pre-event noise, {MIN_CM} cm) for {HOLD_MIN} minutes",
                      "noise": f"the larger of the scatter about a cubic in the {FIT_WINDOW} minutes before the earthquake and in the first {RECENT_MIN + FIT_GAP} minutes after the seismic mask",
                      "onset": "walk back from the detection to where the departure falls below a quarter of the threshold"},
           "events": {}}
    for key, ev in evs.items():
        origin = pd.Timestamp(ev["origin"])
        year = EVENTS[key][1]
        rows, skipped = [], []
        for f in sorted((RAW / "dart").glob(f"*t{year}.txt.gz")):
            sid = f.name[:5]
            if sid.startswith(ATLANTIC):
                continue
            pos = position(sid, origin, table, deployments)
            if pos is None:
                skipped.append({"id": sid, "why": "no known position"})
                continue
            df = load(f)
            near = df[(df.index > origin - pd.Timedelta(days=FIT_DAYS + 1)) & (df.index < origin + pd.Timedelta(hours=24))]
            if len(near) < 200 or not (near[near.index > origin].type >= 2).any():
                continue
            pm = per_minute(near, origin)
            if pm is None:
                skipped.append({"id": sid, "why": "too little record before the earthquake"})
                continue
            mins, vals, native = pm
            dist = gc_km(ev["lat"], ev["lon"], pos[0], pos[1])
            r = pick(mins, vals, native, dist)
            name = table.get(sid, (0, 0, ""))[2]
            if r["status"] == "ok":
                sel = (mins >= r["arrival_min"] - 90) & (mins <= r["arrival_min"] + 150)
                rows.append({"id": sid, "name": name, "lat": pos[0], "lon": pos[1], "position_source": pos[2], "km": round(dist),
                             **{k: v for k, v in r.items() if k != "status"},
                             "trace": {"t0_min": float(mins[sel][0]), "cm": [None if np.isnan(v) else round(float(v), 2) for v in vals[sel]]}})
            else:
                skipped.append({"id": sid, "why": r["status"]})
            fig, ax = plt.subplots(figsize=(10, 3))
            ax.plot(mins, vals, lw=0.8, color="k")
            ax.axvspan(0, r.get("mask_min", 0), color="0.9")
            if r["status"] == "ok":
                ax.axvline(r["arrival_min"], color="r")
            lo = r.get("arrival_min", 300)
            sel = (mins > lo - 150) & (mins < lo + 120) & ~np.isnan(vals)
            ax.set_xlim(lo - 150, lo + 120)
            if sel.any():
                ax.set_ylim(vals[sel].min() - 1, vals[sel].max() + 1)
            ax.set_title(f"{key} {sid} {r['status']}")
            fig.savefig(QA / f"{key}_{sid}.png", dpi=70)
            plt.close(fig)
        out["events"][key] = {**ev, "stations": rows, "skipped": skipped}
        print(key, len(rows), "picked", len(skipped), "skipped")
    (ROOT / "data" / "observations.json").write_text(json.dumps(out))


if __name__ == "__main__":
    main()
