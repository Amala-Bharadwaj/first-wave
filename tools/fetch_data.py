"""Download every public input into raw/ and write the grid into data/."""
import json
import re
import time
import urllib.request
from pathlib import Path

import numpy as np
import xarray as xr

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "raw"
(RAW / "dart").mkdir(parents=True, exist_ok=True)
(RAW / "ffm").mkdir(exist_ok=True)

QUERIES = ["starttime=2025-07-29&endtime=2025-07-30&minmagnitude=8.5", "starttime=2011-03-11&endtime=2011-03-12&minmagnitude=9",
           "starttime=2010-02-27&endtime=2010-02-28&minmagnitude=8.5", "starttime=2015-09-16&endtime=2015-09-17&minmagnitude=8.2"]
USGS = "https://earthquake.usgs.gov/fdsnws/event/1/query?"
DART = "https://www.ndbc.noaa.gov/data/historical/dart/"


def get(url):
    return urllib.request.urlopen(url, timeout=120).read()


def main():
    nc = RAW / "etopo_6min.nc"
    if not nc.exists():
        nc.write_bytes(get("https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo360.nc?altitude%5B(-80):10:(80)%5D%5B(0):10:(359.9)%5D"))
    d = xr.open_dataset(nc)
    a = d.altitude.values.astype(np.int16)
    a.tofile(ROOT / "data" / "etopo_6min_int16.bin")
    (ROOT / "data" / "grid.json").write_text(json.dumps({
        "lat0": float(d.latitude[0]), "lon0": float(d.longitude[0]), "dlat": 1 / 6, "dlon": 1 / 6, "nlat": a.shape[0], "nlon": a.shape[1],
        "source": "NOAA ETOPO1 via ERDDAP etopo360, every 10th 1-arcminute sample",
        "url": "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo360.html"}, indent=1))

    lines = []
    for q in QUERIES:
        lines += [l for l in get(USGS + "format=csv&" + q).decode().splitlines()[1:] if l]
    (RAW / "usgs_events.csv").write_text("\n".join(lines) + "\n")
    for line in lines:
        eid = line.split(",")[11]
        det = json.loads(get(f"{USGS}eventid={eid}&format=geojson"))
        url = det["properties"]["products"]["finite-fault"][0]["contents"]["FFM.geojson"]["url"]
        (RAW / "ffm" / f"{eid}_FFM.geojson").write_bytes(get(url))

    (RAW / "station_table.txt").write_bytes(get("https://www.ndbc.noaa.gov/data/stations/station_table.txt"))
    listing = get(DART).decode()
    for year in (2010, 2011, 2015, 2025):
        for name in sorted(set(re.findall(rf"\d{{5}}t{year}\.txt\.gz", listing))):
            out = RAW / "dart" / name
            if not out.exists():
                out.write_bytes(get(DART + name))
                time.sleep(0.2)


if __name__ == "__main__":
    main()
