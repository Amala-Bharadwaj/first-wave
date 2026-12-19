# First Wave

On July 29, 2025 a magnitude 8.8 earthquake struck off Kamchatka, and within hours tsunami warnings were out across the Pacific. The first number anyone on a coast needs in that moment is how long until the first wave arrives. First Wave computes that number for any point in the ocean, in the browser, and shows how well the same physics matched the deep-ocean buoys in four real tsunamis.

Live site: https://amala-bharadwaj.github.io/first-wave/

## What it does

Pick one of four recorded earthquakes (Kamchatka 2025, Tohoku 2011, Maule 2010, Illapel 2015) or click anywhere in the ocean. The page solves for the first-arrival time of the tsunami over the whole ocean in a few seconds and plays the wave front across a map of real seafloor depth. For the recorded earthquakes, every NOAA DART buoy that saw a clear arrival is listed with the model time, the observed time and the difference, and clicking a buoy shows its pressure record with both times marked. A Coasts tab lists arrival times offshore of 28 Pacific places, and an Accuracy tab shows every buoy from all four events on one chart.

## The physics

A tsunami wavelength is much longer than the ocean is deep, so the wave travels at the shallow-water speed c = sqrt(g h), where h is the local depth. Over 4,000 m of water that is about 713 km per hour; over a 100 m shelf it is about 113 km per hour. The first-arrival time T(x) then obeys the eikonal equation |grad T| = 1 / c(x), the same equation used for the first arrival of light or sound in a medium with varying speed.

The solver (`src/fmm.js`) uses the fast marching method on a latitude-longitude grid of 1/6 degree (about 18 km at the equator, 2,075,760 cells, 68 percent of them ocean). The grid spacing in the east-west direction shrinks with the cosine of latitude, which is what makes the solution follow great circles on the sphere. It uses second-order upwind differences where two accepted neighbours are available, wraps around in longitude, treats land as impassable, and starts the front with exact great-circle times in a small disk around each source point. A binary heap keeps the cost at O(N log N).

Depth comes from NOAA ETOPO1, sampled at every tenth one-arcminute point through NOAA's ERDDAP server.

## Where the wave starts

A great earthquake does not lift the sea floor at one point. The Tohoku rupture was hundreds of kilometres long. First Wave reads the USGS finite-fault model for each recorded earthquake, keeps every subfault whose slip is at least half the largest slip, and starts the front at all of them at once, each at its own rupture time. Clicking the ocean uses a single point instead, and the page says so.

## How we checked it

Against an exact answer. On an imaginary ocean 4,000 m deep everywhere, the arrival time must equal the great-circle distance divided by sqrt(g h). We ran the solver on that ocean from three different sources on the same grid and compared about 1.4 million cells (excluding the first 1,000 km and the few paths that would cross the poles, where the grid stops at 80 degrees). The second-order solver's median error is 0.03 percent and its worst is 0.53 percent, under 0.7 minutes. A first-order version reaches 1.6 percent, which is why the second-order terms are used. See `tools/analytic.mjs` and `data/analytic.json`.

Against the ocean. We downloaded the raw bottom-pressure records of every Pacific DART buoy for 2010, 2011, 2015 and 2025 from the NOAA National Data Buoy Center, and picked the first arrival at each buoy without looking at the model (`tools/pick_dart.py`). The picker removes tides with a harmonic fit to the 30 days before the earthquake, ignores the minutes when seismic waves are still shaking the sensor, and then runs a detector modelled on the one DART buoys run on board: a cubic fitted to the previous three hours predicts the next minutes, and an arrival is declared when the record leaves that prediction by more than five times the background noise (at least 1 cm) for five minutes. The onset is the point where that departure began. Buoy positions are taken from the NCEI deployment record that covers each earthquake date. This gave 83 arrivals: 17 for Kamchatka, 26 for Tohoku, 17 for Maule and 23 for Illapel.

| Source model | Median miss (minutes) | Within 10 minutes | Median bias (minutes) |
|---|---|---|---|
| Epicenter only | 16.8 | 26 of 83 | -10.7 |
| USGS fault model | 8.9 | 48 of 83 | +6.0 |
| Fault model, 1 percent slower | 4.9 | 53 of 83 | -1.1 |

Bias is observed minus model, so a positive number means the real wave came later. Starting from a single point makes the model about 11 minutes late, because the real wave starts along the whole rupture; starting from the fault model removes that. We also tried a slip cutoff of a quarter and three quarters of the largest slip; the median miss was 11.1 and 8.5 minutes, so the choice of one half is not what drives the result.

For Kamchatka 2025 we also checked two coasts. NOAA's 1-minute water level records show the first rise at the Honolulu tide gauge 6 h 04 min after the earthquake and at Hilo 6 h 27 min after (`tools/tide_gauges.py`). The fault-model arrival at the nearest open-water cell is 6 h 09 min and 6 h 25 min.

## The real wave is late

With the rupture handled, the real waves still arrive after the model, and the gap grows with travel time. A Theil-Sen fit of the miss against the model travel time gives a slope of 1.5 percent (95 percent range 0.9 to 2.3 percent, `tools/delay.py`). This is a known effect. Tsai, Ampuero, Kanamori and Stevenson (2013, Geophysical Research Letters 40, 492-496) note that comparisons of 2011 tsunami arrival times showed errors around the 1 percent level and trace them to the elasticity of the solid Earth and the compressibility of seawater, which the shallow-water speed ignores. Watada, Kusumoto and Satake (2014, Journal of Geophysical Research) describe the same travel-time delay for distant tsunamis. The page has a switch that slows the model by 1 percent, the literature figure, not a value fitted to our data; with it the median miss drops to 4.9 minutes.

## Limitations

The grid is 18 km, so shelves, bays and harbours are not resolved, and coast times are for the nearest open-water cell offshore. Depth is a point sample of ETOPO1 every 10 arcminutes, not an average. The picker misses some arrivals and gets a few wrong: one Maule pick (buoy 55013) falls on a gap in the record and is about 11 hours early. NCEI has no deployment record yet for 2025, or for buoys 21401, 32401, 32402, 55012, 55013 and 55023 in earlier years, so those use the current NDBC station position; a buoy redeployed tens of kilometres away would shift its time by a few minutes. These picks are kept in every number above rather than removed. Buoys within roughly 1,000 km of the source are often lost because the detector cannot start until the seismic shaking has died down. First arrival time is all the page predicts; it says nothing about wave height.

## Run it

The site is static. Serve the folder with any web server (for example `python -m http.server`) and open it. To rebuild the data from the public sources:

```
python tools/fetch_data.py
python tools/positions.py
python tools/sources.py
python tools/pick_dart.py
node tools/analytic.mjs
node tools/validate.mjs
python tools/delay.py
```

## Data

- Seafloor depth: NOAA NCEI ETOPO1 Global Relief Model, through the NOAA CoastWatch ERDDAP server.
- Buoy records: NOAA National Data Buoy Center historical DART data. Deployment positions: NOAA NCEI DART deployment pages.
- Earthquake locations, origin times and finite-fault models: USGS Earthquake Hazards Program.
