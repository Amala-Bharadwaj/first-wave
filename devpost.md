# Devpost submission: Computational Science Challenge 2026

## Project name

First Wave

## Tagline

Click any earthquake and see when the first tsunami wave reaches every coast, solved from real seafloor depth and checked against 83 deep-ocean buoy arrivals.

## Track

Computational Physics (also fits Scientific Data Visualization).

## Links

Repository: https://github.com/Amala-Bharadwaj/first-wave

Live demo (no login): https://amala-bharadwaj.github.io/first-wave/

Video: (add the YouTube link after uploading)

## Inspiration

On July 29, 2025 a magnitude 8.8 earthquake struck off Kamchatka, and a few hours later Hawaii was evacuating its coasts. The number everyone needed was simple: how many minutes until the first wave gets here. Warning centers compute it with specialist software, but I wanted to know whether the physics behind that number could be rebuilt from scratch, run in an ordinary browser, and then be checked honestly against what the ocean actually recorded.

## What it does

First Wave lets you pick one of four recorded tsunamis (Kamchatka 2025, Tohoku 2011, Maule 2010 and Illapel 2015) or click anywhere in the Pacific to make your own. In two to four seconds it computes the first-arrival time of the tsunami over the whole ocean and plays the wave front across a map of real seafloor depth, with a line for every hour. For the recorded events, every NOAA DART deep-ocean buoy that saw a clear arrival is listed with the model time, the observed time and the error in minutes, and clicking a buoy shows its actual pressure record with both times marked. A Coasts tab gives arrival times offshore of 28 Pacific places, and for Kamchatka it checks the model against the Honolulu and Hilo tide gauges. An Accuracy tab plots all 83 buoy arrivals from the four events against the model and compares three ways of starting the wave.

## How we built it

The physics: a tsunami's wavelength is far longer than the ocean is deep, so it travels at the shallow-water speed c = sqrt(g h), about 713 km per hour over 4 km of water and 113 km per hour over a 100 m shelf. The first-arrival time T then satisfies the eikonal equation |grad T| = 1/c. I solve it with the fast marching method on a 1/6 degree latitude-longitude grid of NOAA ETOPO1 depths (2.08 million cells), written from scratch in JavaScript with a binary heap, second-order upwind differences, longitude wrap-around and east-west spacing that shrinks with latitude so the solution follows great circles. It runs in a Web Worker so the page stays responsive.

The source: real earthquakes rupture hundreds of kilometres of sea floor, so for recorded events the wave starts at every subfault of the USGS finite-fault model with at least half of the peak slip, each at its own rupture time.

The answer key: I downloaded the raw bottom-pressure records of every Pacific DART buoy for the four years from the NOAA National Data Buoy Center and wrote a picker in Python that never looks at the model. It removes tides with a harmonic fit to the 30 days before the earthquake, masks the minutes when seismic waves shake the sensor, and runs a detector modelled on the one the buoys use on board: a cubic fitted to the previous three hours predicts the next minutes, and an arrival is declared when the record leaves that prediction by more than five times the noise for five minutes. Buoy positions come from the NCEI deployment records for each date. That produced 83 arrivals.

Scientific principles used: shallow-water wave theory, the eikonal equation, the fast marching method, harmonic tidal analysis, and Theil-Sen robust regression.

## Results

Against an exact answer: on an imaginary ocean 4 km deep everywhere, arrival time must equal great-circle distance divided by sqrt(g h). Across three sources and about 1.4 million checked cells the solver's median error is 0.03 percent and its worst is 0.53 percent, under 0.7 minutes. A first-order version reached 1.6 percent, which is why I added the second-order terms.

Against the ocean (83 buoy arrivals in four tsunamis): starting from the epicenter alone, the median miss is 16.8 minutes and the model is about 11 minutes late, because the real wave starts along the whole rupture, not at one point. Starting from the USGS fault model, the median miss falls to 8.9 minutes, with 48 of 83 buoys within 10 minutes. At the Honolulu and Hilo tide gauges in 2025 the model was off by 4.8 and 2.3 minutes.

The most interesting finding: once the source is fixed, the real waves are still late, and the lag grows with distance, about 1.5 percent of the travel time (95 percent range 0.9 to 2.3 percent). This matches a known effect. Tsai, Ampuero, Kanamori and Stevenson (2013) reported errors around the 1 percent level in 2011 arrival times and traced them to the elastic sea floor and the compressibility of seawater, which shallow-water theory ignores. Slowing the model by that published 1 percent, not a value fitted to my data, brings the median miss to 4.9 minutes. The app has a switch for it.

## Real-world impact

Arrival time decides who evacuates first and how long they have. First Wave shows, in a browser and with no install, both the answer and how far to trust it, on real events. It can serve as a teaching tool for how warning centers think, a quick what-if for a coastal planner or a classroom, and an open, reproducible check of travel-time physics against public buoy data. Every input is a public NOAA or USGS dataset and every step can be rerun from the repository.

## Challenges we ran into

Picking arrivals from real buoy records was much harder than solving the equation. My first picker found an "arrival" ten minutes after almost every earthquake, because seismic waves shake the pressure sensor; then it was fooled by slow drift from the tide fit, then by spikes and gaps, and then by the buoys switching from 15-minute to 1-minute data only after the tsunami had already arrived. Each fix had to stay independent of the model, otherwise the comparison would be meaningless. I also found that the current station table puts some buoys in the wrong place for older events, so I pulled deployment positions from NCEI for each date. A few bad picks remain and I left them in every number rather than removing them.

## Accomplishments that we're proud of

The solver matches the exact answer to within 0.53 percent everywhere I tested, the whole ocean solves in a few seconds in a browser, and the comparison against 83 real arrivals is honest: picked blind, with failures kept in. I am also proud that the leftover lag in the data turned out to be a real, published physical effect rather than a bug.

## What we learned

I learned how the eikonal equation turns a wave problem into a shortest-time problem, why second-order upwind differences matter, how tides are removed with harmonic analysis, and how much of scientific accuracy is about the measurement side, not the model. I also learned that a model can look perfect against a textbook answer and still be ten minutes off against the real ocean because of what goes into it, here the size of the source.

## What's next

A finer grid near coasts so the last few kilometres over the shelf are resolved, the depth-dependent elastic-Earth correction instead of a flat 1 percent, more events including the Atlantic and Indian Oceans, and tide-gauge checks at more coasts.

## Limitations

The grid is about 18 km, so bays and harbours are not resolved and coast times are for the nearest open-water cell. First Wave predicts arrival time only, not wave height. Buoys within about 1,000 km of the source are often lost because the detector cannot start until seismic shaking dies down. One Maule pick sits on a gap in the record and is about 11 hours wrong; it is kept in the numbers.

## Built with

javascript, html5, css3, web-workers, python, numpy, pandas, scipy, xarray, matplotlib, node.js, playwright, github-pages, noaa-etopo1, noaa-ndbc-dart, noaa-co-ops, usgs-earthquake-api, fast-marching-method, eikonal-equation

## Data and credits

Seafloor depth: NOAA NCEI ETOPO1 through the NOAA CoastWatch ERDDAP server. Buoy records: NOAA National Data Buoy Center historical DART data; deployment positions from NOAA NCEI. Tide gauges: NOAA CO-OPS 1-minute water levels. Earthquakes and finite-fault models: USGS Earthquake Hazards Program. Fonts: Fraunces and IBM Plex from Google Fonts. Reference: Tsai, V. C., Ampuero, J.-P., Kanamori, H., and Stevenson, D. J. (2013), Estimating the effect of Earth elasticity and variable water density on tsunami speeds, Geophysical Research Letters 40, 492-496.

## AI disclosure

AI disclosure: I used Claude for coding help and debugging.
