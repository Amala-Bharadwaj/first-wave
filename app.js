import { makeGrid, sampleAt, snapToOcean, latlonOf, greatCircle } from "./src/fmm.js";

const $ = s => document.querySelector(s);
const VIEWS = {
  pacific: { lonMin: 100, lonMax: 300, latMin: -62, latMax: 62 },
  world: { lonMin: 20, lonMax: 380, latMin: -70, latMax: 72 },
};
const MAX_MIN = 1440;
const PLAY_SECONDS = 14;
const RAMP = Array.from({ length: 25 }, (_, h) => {
  const stops = [[0, [214, 40, 20]], [6, [255, 120, 40]], [12, [255, 190, 60]], [24, [255, 240, 190]]];
  const k = stops.findIndex(([at]) => at >= h);
  const [a0, c0] = stops[Math.max(0, k - 1)], [a1, c1] = stops[Math.max(0, k)];
  const f = a1 === a0 ? 0 : (h - a0) / (a1 - a0);
  return c0.map((v, n) => v + (c1[n] - v) * f);
});

const state = {
  meta: null, alt: null, grid: null, minutes: null,
  obs: null, val: null, ffm: null, places: null, analytic: null,
  event: null, custom: null, source: "fault", elastic: false,
  t: 0, playing: false, selected: null, view: "pacific", solveId: 0, solving: false,
};

const canvas = $("#map");
const ctx = canvas.getContext("2d");
const svg = $("#overlay");
let base = null, frame = null;
let W = 0, H = 0, i0 = 0, j0 = 0;

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });

const lon360 = lo => ((lo % 360) + 360) % 360;
const fmtHM = m => { const r = Math.round(m); return `${Math.floor(r / 60)} h ${String(r % 60).padStart(2, "0")} min`; };
const fmtShort = m => { if (!isFinite(m)) return "none"; const r = Math.round(m); return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`; };
const factor = () => state.elastic ? 1.01 : 1;

async function load() {
  const [meta, buf, obs, val, ffm, places, analytic, gauges] = await Promise.all([
    fetch("data/grid.json").then(r => r.json()),
    fetch("data/etopo_6min_int16.bin").then(r => r.arrayBuffer()),
    fetch("data/observations.json").then(r => r.json()),
    fetch("data/validation.json").then(r => r.json()),
    fetch("data/finite_faults.json").then(r => r.json()),
    fetch("data/places.json").then(r => r.json()),
    fetch("data/analytic.json").then(r => r.json()),
    fetch("data/tide_gauges.json").then(r => r.json()),
  ]);
  Object.assign(state, { meta, obs, val, ffm, places, analytic, gauges });
  state.alt = new Int16Array(buf);
  state.grid = makeGrid(state.alt, meta);
  worker.postMessage({ type: "init", alt: buf.slice(0), meta });
  setView("pacific");
  bind();
  const first = new URLSearchParams(location.search).get("event") || "kamchatka2025";
  if (first !== "none") selectEvent(first);
  else setStatus("Pick an earthquake above, or click anywhere in the ocean");
}

function setView(name) {
  state.view = name;
  const v = VIEWS[name], m = state.meta;
  W = Math.round((v.lonMax - v.lonMin) / m.dlon);
  H = Math.round((v.latMax - v.latMin) / m.dlat);
  j0 = Math.round((v.lonMin - m.lon0) / m.dlon);
  i0 = Math.round((v.latMax - m.lat0) / m.dlat);
  canvas.width = W; canvas.height = H;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  $("#mapwrap").style.aspectRatio = `${W} / ${H}`;
  buildBase();
  frame = ctx.createImageData(W, H);
  draw();
}

function cellIndex(x, y) {
  const i = i0 - y, j = (j0 + x) % state.meta.nlon;
  return i * state.meta.nlon + j;
}

function toXY(lat, lon) {
  const v = VIEWS[state.view];
  let lo = lon360(lon);
  if (lo < v.lonMin) lo += 360;
  return [(lo - v.lonMin) / state.meta.dlon, (v.latMax - lat) / state.meta.dlat];
}

function buildBase() {
  const alt = state.alt, nlon = state.meta.nlon;
  base = new Uint8ClampedArray(W * H * 4);
  const deepA = [111, 152, 172], shallowA = [214, 231, 232], landA = [236, 228, 210], landB = [212, 199, 170];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = cellIndex(x, y), a = alt[k], o = (y * W + x) * 4;
    const kE = cellIndex(Math.min(W - 1, x + 1), y), kN = cellIndex(x, Math.max(0, y - 1));
    const shade = Math.max(-1, Math.min(1, ((alt[kN] - a) - (alt[kE] - a)) / 900));
    let c;
    if (a < 0) {
      const d = Math.min(1, Math.sqrt(-a / 6500));
      c = shallowA.map((s, n) => s + (deepA[n] - s) * d);
      const lum = 1 + shade * 0.18;
      c = c.map(v => v * lum);
      const coast = alt[kE] >= 0 || alt[kN] >= 0 || alt[cellIndex(Math.max(0, x - 1), y)] >= 0 || alt[cellIndex(x, Math.min(H - 1, y + 1))] >= 0;
      if (coast) c = [40, 58, 76];
    } else {
      const e = Math.min(1, a / 3000);
      c = landA.map((s, n) => s + (landB[n] - s) * e).map(v => v * (1 + shade * 0.12));
    }
    base[o] = c[0]; base[o + 1] = c[1]; base[o + 2] = c[2]; base[o + 3] = 255;
  }
}

function draw() {
  if (!frame) return;
  const px = frame.data;
  px.set(base);
  const T = state.minutes, t = state.t / factor();
  if (T) {
    const front = 14 / factor();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = T[cellIndex(x, y)];
      if (!(v <= t)) continue;
      const o = (y * W + x) * 4;
      if (t - v < front) {
        const a = 0.85 - 0.5 * (t - v) / front;
        px[o] += (255 - px[o]) * a; px[o + 1] += (79 - px[o + 1]) * a; px[o + 2] += (31 - px[o + 2]) * a;
        continue;
      }
      const hour = Math.floor(v * factor() / 60);
      const vr = x + 1 < W ? T[cellIndex(x + 1, y)] : v, vd = y + 1 < H ? T[cellIndex(x, y + 1)] : v;
      const line = (vr <= t && Math.floor(vr * factor() / 60) !== hour) || (vd <= t && Math.floor(vd * factor() / 60) !== hour);
      if (line) { px[o] = 70; px[o + 1] = 30; px[o + 2] = 24; continue; }
      const c = RAMP[Math.min(RAMP.length - 1, hour)];
      const a = hour % 2 ? 0.62 : 0.74;
      px[o] += (c[0] - px[o]) * a; px[o + 1] += (c[1] - px[o + 1]) * a; px[o + 2] += (c[2] - px[o + 2]) * a;
    }
  }
  ctx.putImageData(frame, 0, 0);
  drawOverlay();
  updateClock();
}

function eventSources(key) {
  const ev = state.obs.events[key];
  if (state.source === "epicenter") return [{ lat: ev.lat, lon: lon360(ev.lon), t0: 0 }];
  const pts = state.ffm[ev.usgs_id], max = Math.max(...pts.map(p => p.slip));
  return pts.filter(p => p.slip >= 0.5 * max).map(p => ({ lat: p.lat, lon: lon360(p.lon), t0: p.t0 }));
}

function currentSources() {
  return state.event ? eventSources(state.event) : [{ lat: state.custom.lat, lon: lon360(state.custom.lon), t0: 0 }];
}

function solve() {
  const id = ++state.solveId;
  state.solving = true;
  setStatus("Solving the eikonal equation over 2.1 million ocean cells...");
  worker.postMessage({ type: "solve", id, sources: currentSources() });
}

worker.onmessage = ({ data }) => {
  if (data.type !== "solved" || data.id !== state.solveId) return;
  state.solving = false;
  state.minutes = data.minutes;
  setStatus(`Solved in ${(data.ms / 1000).toFixed(1)} s on this device`);
  renderPanels();
  state.t = 0;
  play(true);
};

function setStatus(s) { $("#status").textContent = s; }

function selectEvent(key) {
  state.event = key; state.custom = null; state.selected = null;
  if (state.view !== "pacific") setView("pacific");
  document.querySelectorAll(".chip").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.event === key)));
  $(".model").classList.remove("disabled");
  renderEventCard();
  solve();
}

function selectCustom(lat, lon) {
  const cell = snapToOcean(state.grid, lat, lon360(lon), 6);
  if (!cell) { setStatus("That point is on land. Click in the ocean."); return; }
  const [la, lo] = latlonOf(state.grid, cell[0], cell[1]);
  state.event = null; state.custom = { lat: la, lon: lo }; state.selected = null;
  document.querySelectorAll(".chip").forEach(b => b.setAttribute("aria-pressed", "false"));
  $(".model").classList.add("disabled");
  renderEventCard();
  solve();
}

function renderEventCard() {
  const el = $("#eventcard");
  if (state.event) {
    const ev = state.obs.events[state.event];
    const d = new Date(ev.origin);
    el.innerHTML = `<h2>${ev.name}</h2><p>${d.toUTCString().replace("GMT", "UTC")}. Epicenter ${ev.lat.toFixed(2)}, ${ev.lon.toFixed(2)} (USGS). ${ev.stations.length} deep-ocean buoys recorded a clear first arrival.</p>`;
  } else {
    const c = state.custom;
    el.innerHTML = `<h2>Your epicenter</h2><p>${Math.abs(c.lat).toFixed(2)} ${c.lat >= 0 ? "N" : "S"}, ${(lon360(c.lon) > 180 ? 360 - lon360(c.lon) : lon360(c.lon)).toFixed(2)} ${lon360(c.lon) > 180 ? "W" : "E"}. A point source: real ruptures are hundreds of kilometers long, so nearby coasts would be reached sooner than shown.</p>`;
  }
}

function predAt(lat, lon) {
  return factor() * sampleAt(state.grid, state.minutes, lat, lon360(lon));
}

function buoyRows() {
  if (!state.event || !state.minutes) return [];
  return state.obs.events[state.event].stations.map(s => {
    const pred = predAt(s.lat, s.lon);
    return { ...s, pred, res: s.arrival_min - pred };
  }).sort((a, b) => a.pred - b.pred);
}

function errClass(r) { const a = Math.abs(r); return a <= 10 ? "g" : a <= 20 ? "w" : "b"; }

function renderPanels() { renderBuoys(); renderCoasts(); renderAccuracy(); }

function renderBuoys() {
  const el = $("#tab-buoys");
  if (!state.event) { el.innerHTML = `<p class="note">Buoy checks exist for the four recorded earthquakes. For your own epicenter, see the Coasts tab.</p>`; return; }
  const rows = buoyRows();
  const sel = rows.find(r => r.id === state.selected) || null;
  el.innerHTML = (sel ? traceHTML(sel) : `<p class="note">Each row is a NOAA DART buoy on the sea floor. <b>Observed</b> is the first arrival picked from its pressure record; <b>model</b> is this map. Click a row to see the record.</p>`) +
    `<div class="scroll"><table><thead><tr><th>Buoy</th><th>km</th><th>Model</th><th>Observed</th><th>Error</th></tr></thead><tbody>` +
    rows.map(r => `<tr class="row${r.id === state.selected ? " sel" : ""}" data-id="${r.id}" tabindex="0"><td class="name">${r.id}</td><td>${r.km.toLocaleString()}</td><td>${fmtShort(r.pred)}</td><td>${fmtShort(r.arrival_min)}</td><td><span class="err ${errClass(r.res)}">${r.res > 0 ? "+" : ""}${r.res.toFixed(1)}</span></td></tr>`).join("") +
    `</tbody></table><p class="note">Times are hours:minutes after the earthquake. Error is observed minus model, in minutes; positive means the real wave was later.</p></div>`;
  el.querySelectorAll("tr.row").forEach(tr => {
    const go = () => {
      const top = el.querySelector(".scroll").scrollTop;
      state.selected = state.selected === tr.dataset.id ? null : tr.dataset.id;
      renderBuoys(); drawOverlay();
      el.querySelector(".scroll").scrollTop = top;
    };
    tr.addEventListener("click", go);
    tr.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  });
  markHits();
}

function traceHTML(s) {
  const tr = s.trace, cm = tr.cm, n = cm.length;
  const xs = cm.map((_, i) => tr.t0_min + i);
  const vals = cm.filter(v => v !== null);
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.1 + 0.5;
  const X = m => 8 + (m - xs[0]) / (xs[n - 1] - xs[0]) * 344, Y = v => 112 - (v - lo + pad) / (hi - lo + 2 * pad) * 100;
  let d = "", pen = false;
  cm.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(xs[i]).toFixed(1)} ${Y(v).toFixed(1)} `; pen = true; });
  const xo = X(s.arrival_min), xp = X(Math.max(xs[0], Math.min(xs[n - 1], s.pred)));
  return `<div class="trace"><h3>Buoy ${s.id}${s.name ? ", " + s.name.replace(/\s+/g, " ").trim() : ""}</h3>
  <p>Sea-floor pressure with tides removed, in centimeters of water. First motion ${s.first_motion}, peak ${s.peak_cm} cm.</p>
  <svg viewBox="0 0 360 130" role="img" aria-label="Pressure record around the arrival">
    <line x1="8" x2="352" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="#cdbfa3"/>
    <path d="${d}" fill="none" stroke="#14273a" stroke-width="1.4"/>
    <line x1="${xo}" x2="${xo}" y1="6" y2="116" stroke="#14273a" stroke-dasharray="3 2"/>
    <line x1="${xp}" x2="${xp}" y1="6" y2="116" stroke="#ff4f1f" stroke-width="2"/>
    <text x="${Math.min(xo, xp) - 4}" y="16" text-anchor="end" font-size="10" font-family="IBM Plex Mono" fill="${xo < xp ? "#14273a" : "#ff4f1f"}">${xo < xp ? "observed " + fmtShort(s.arrival_min) : "model " + fmtShort(s.pred)}</text>
    <text x="${Math.max(xo, xp) + 4}" y="16" font-size="10" font-family="IBM Plex Mono" fill="${xo < xp ? "#ff4f1f" : "#14273a"}">${xo < xp ? "model " + fmtShort(s.pred) : "observed " + fmtShort(s.arrival_min)}</text>
    <text x="8" y="127" font-size="9.5" font-family="IBM Plex Mono" fill="#4a5b6b">${fmtShort(xs[0])}</text>
    <text x="352" y="127" text-anchor="end" font-size="9.5" font-family="IBM Plex Mono" fill="#4a5b6b">${fmtShort(xs[n - 1])} after the quake</text>
  </svg></div>`;
}

function offshore(lat, lon, maxR = 12) {
  const g = state.grid, T = state.minutes;
  const i0c = Math.round((lat - g.lat0) / g.dlat), j0c = Math.round((lon360(lon) - g.lon0) / g.dlon);
  let best = Infinity, bd = Infinity;
  for (let di = -maxR; di <= maxR; di++) for (let dj = -maxR; dj <= maxR; dj++) {
    const i = i0c + di, j = (j0c + dj + g.nlon) % g.nlon;
    if (i < 0 || i >= g.nlat) continue;
    const t = T[i * g.nlon + j];
    if (!isFinite(t)) continue;
    const [la, lo] = latlonOf(g, i, j), d = greatCircle(lat, lon360(lon), la, lo);
    if (d < bd) { bd = d; best = t; }
  }
  return factor() * best;
}

function renderCoasts() {
  const el = $("#tab-coasts");
  if (!state.minutes) return;
  const origin = state.event ? new Date(state.obs.events[state.event].origin) : null;
  const rows = state.places.map(([name, lat, lon]) => ({ name, m: offshore(lat, lon) })).filter(r => isFinite(r.m)).sort((a, b) => a.m - b.m);
  const check = state.event === "kamchatka2025" ? `<div class="trace"><h3>Checked at two Hawaii tide gauges</h3><p>First rise picked from NOAA's 1-minute water level records, against this model offshore of each gauge.</p>
    <table><thead><tr><th>Gauge</th><th>Model</th><th>Observed</th><th>Error</th></tr></thead><tbody>${state.gauges.map(g => { const m = offshore(g.lat, g.lon), r = g.arrival_min - m; return `<tr><td class="name">${g.name.split(",")[0]}</td><td>${fmtShort(m)}</td><td>${fmtShort(g.arrival_min)}</td><td><span class="err ${errClass(r)}">${r > 0 ? "+" : ""}${r.toFixed(1)}</span></td></tr>`; }).join("")}</tbody></table></div>` : "";
  el.innerHTML = check + `<p class="note">Arrival at the nearest open-water cell offshore of each place. The last few kilometers over the shelf are finer than this 18 km grid, so treat these as the time the wave reaches the coast's doorstep.</p>
  <table><thead><tr><th>Place</th><th>After quake</th>${origin ? "<th>UTC</th>" : ""}</tr></thead><tbody>` +
    rows.map(r => `<tr class="row" data-m="${r.m}"><td class="name">${r.name}</td><td>${fmtShort(r.m)}</td>${origin ? `<td>${new Date(origin.getTime() + r.m * 60000).toISOString().slice(5, 16).replace("T", " ")}</td>` : ""}</tr>`).join("") +
    `</tbody></table>`;
}

function modelKey() {
  return state.source === "epicenter" ? (state.elastic ? null : "epicenter") : (state.elastic ? "fault0.5_slower1pct" : "fault0.5");
}

function renderAccuracy() {
  const el = $("#tab-accuracy");
  const key = modelKey() || "epicenter";
  const m = state.val.models[key], s = state.val.summary[key];
  const pts = Object.entries(m).flatMap(([ev, e]) => e.rows.map(r => ({ ...r, ev })));
  const S = 300, P = 34, max = 1500;
  const X = v => P + v / max * (S - P - 8), Y = v => S - P - v / max * (S - P - 8);
  const colors = { kamchatka2025: "#ff4f1f", tohoku2011: "#14273a", maule2010: "#1f7a5a", illapel2015: "#b4691f" };
  const an = state.analytic.runs.filter(r => r.secondOrder);
  const anMax = Math.max(...an.map(r => r.maxRelPct)), anMed = Math.max(...an.map(r => r.medianRelPct));
  const sums = state.val.summary;
  const line = (k, label) => `<tr><td class="name">${label}</td><td>${sums[k].medianAbs.toFixed(1)}</td><td>${sums[k].within10} of ${sums[k].n}</td><td>${sums[k].medianRes > 0 ? "+" : ""}${sums[k].medianRes.toFixed(1)}</td></tr>`;
  el.innerHTML = `<div class="acc-stats">
      <div class="stat"><b>${s.medianAbs.toFixed(1)}</b><span>median minutes off, ${s.n} buoy arrivals</span></div>
      <div class="stat"><b>${s.within10}/${s.n}</b><span>within 10 minutes</span></div>
      <div class="stat"><b>${anMax.toFixed(2)}%</b><span>worst error against the exact answer</span></div>
    </div>
    <div class="acc"><svg viewBox="0 0 ${S} ${S}" role="img" aria-label="Observed against model arrival times">
      ${[0, 300, 600, 900, 1200, 1500].map(v => `<line x1="${X(v)}" x2="${X(v)}" y1="${Y(0)}" y2="${Y(max)}" stroke="#ebe3d2"/><line x1="${X(0)}" x2="${X(max)}" y1="${Y(v)}" y2="${Y(v)}" stroke="#ebe3d2"/><text x="${X(v)}" y="${S - P + 13}" font-size="9" text-anchor="middle" font-family="IBM Plex Mono" fill="#4a5b6b">${v / 60}h</text><text x="${P - 4}" y="${Y(v) + 3}" font-size="9" text-anchor="end" font-family="IBM Plex Mono" fill="#4a5b6b">${v / 60}h</text>`).join("")}
      <line x1="${X(0)}" y1="${Y(0)}" x2="${X(max)}" y2="${Y(max)}" stroke="#14273a" stroke-dasharray="4 3"/>
      ${pts.map(p => `<circle cx="${X(p.pred).toFixed(1)}" cy="${Y(p.obs).toFixed(1)}" r="3.2" fill="${colors[p.ev]}" fill-opacity="0.8" stroke="#fffdf7" stroke-width="0.6"><title>${p.ev} ${p.id}: model ${fmtShort(p.pred)}, observed ${fmtShort(p.obs)}</title></circle>`).join("")}
      <text x="${S / 2 + 10}" y="${S - 4}" font-size="10" text-anchor="middle" font-family="IBM Plex Sans" fill="#14273a">model arrival</text>
      <text x="10" y="${S / 2 - 10}" font-size="10" text-anchor="middle" font-family="IBM Plex Sans" fill="#14273a" transform="rotate(-90 10 ${S / 2 - 10})">observed arrival</text>
      ${Object.entries(colors).map(([k, c], i) => `<circle cx="${P + 10}" cy="${14 + i * 13}" r="4" fill="${c}"/><text x="${P + 18}" y="${17 + i * 13}" font-size="9.5" font-family="IBM Plex Sans" fill="#14273a">${state.obs.events[k].name.split(",")[0]}</text>`).join("")}
    </svg></div>
    <table class="cmp"><thead><tr><th>Source model</th><th>Median off</th><th>Within 10 min</th><th>Bias</th></tr></thead><tbody>
      ${line("epicenter", "Epicenter only")}${line("fault0.5", "USGS fault model")}${line("fault0.5_slower1pct", "Fault model, 1% slower")}
    </tbody></table>
    <p class="note"><b>Against an exact answer.</b> On an imaginary ocean 4 km deep everywhere, the arrival time must equal the great-circle distance divided by the wave speed. Across three test sources and about 1.4 million checked cells the solver's median error is ${anMed.toFixed(2)} percent and its worst is ${anMax.toFixed(2)} percent.</p>
    <p class="note"><b>Against the ocean.</b> Every point is one buoy in one real tsunami, all computed by this same solver. Starting the wave from the whole rupture, not one point, cuts the median miss from ${sums.epicenter.medianAbs.toFixed(1)} to ${sums["fault0.5"].medianAbs.toFixed(1)} minutes.</p>
    <p class="note"><b>The real wave is late.</b> With the rupture fixed, real waves still arrive after the model, and the gap grows with distance: a straight-line fit gives about ${state.val.delay.slopePct.toFixed(1)} percent of the travel time (95 percent range ${state.val.delay.lowPct.toFixed(1)} to ${state.val.delay.highPct.toFixed(1)}). Tsai and others (2013) report errors around the 1 percent level and trace them to the elastic sea floor and compressible seawater, which simple shallow-water theory ignores. Slowing the model by 1 percent brings the median miss to ${sums["fault0.5_slower1pct"].medianAbs.toFixed(1)} minutes.</p>`;
}

function markHits() {
  const t = state.t;
  document.querySelectorAll("#tab-buoys tr.row").forEach(tr => {
    const r = buoyRows().find(b => b.id === tr.dataset.id);
    tr.classList.toggle("hit", r && r.pred <= t);
  });
}

function drawOverlay() {
  let html = "";
  const src = state.minutes ? currentSources() : [];
  if (state.event && state.source === "fault") {
    html += src.map(s => { const [x, y] = toXY(s.lat, s.lon); return `<circle cx="${x}" cy="${y}" r="2.2" fill="#14273a" fill-opacity="0.55"/>`; }).join("");
  }
  const epi = state.event ? state.obs.events[state.event] : state.custom;
  if (epi) {
    const [x, y] = toXY(epi.lat, epi.lon);
    html += `<g transform="translate(${x} ${y})"><circle r="9" fill="none" stroke="#14273a" stroke-width="2"/><path d="M-14 0H14M0-14V14" stroke="#14273a" stroke-width="1.6"/></g>`;
  }
  if (state.event && state.minutes) {
    for (const r of buoyRows()) {
      const [x, y] = toXY(r.lat, r.lon);
      const reached = r.arrival_min <= state.t, sel = r.id === state.selected;
      html += `<g transform="translate(${x} ${y})" class="buoy" data-id="${r.id}" style="cursor:pointer">` +
        (reached ? `<circle r="${sel ? 15 : 11}" fill="none" stroke="#14273a" stroke-width="1.5" opacity="0.8"/>` : "") +
        `<circle r="${sel ? 8 : 6}" fill="#ffc425" stroke="#14273a" stroke-width="1.8"/>` +
        (sel ? `<text x="12" y="-10" font-size="15" font-weight="600" font-family="IBM Plex Sans" fill="#14273a" paint-order="stroke" stroke="#f4efe4" stroke-width="4">${r.id}</text>` : "") + `</g>`;
    }
  }
  svg.innerHTML = html;
  svg.querySelectorAll(".buoy").forEach(g => g.addEventListener("click", e => {
    e.stopPropagation();
    state.selected = g.dataset.id; selectTab("buoys"); renderBuoys(); drawOverlay();
    $("#tab-buoys tr.sel")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }));
}

function updateClock() {
  $("#tplus").textContent = `T + ${fmtHM(state.t)}`;
  $("#scrub").value = state.t;
  if (state.event) {
    const d = new Date(new Date(state.obs.events[state.event].origin).getTime() + state.t * 60000);
    $("#utc").textContent = d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  } else $("#utc").textContent = "minutes after the earthquake";
}

let last = 0, raf = 0, lastHit = 0;
function tick(ts) {
  if (!state.playing) return;
  const dt = last ? (ts - last) / 1000 : 0;
  last = ts;
  state.t = Math.min(MAX_MIN, state.t + dt * MAX_MIN / PLAY_SECONDS);
  draw();
  if (ts - lastHit > 200) { markHits(); lastHit = ts; }
  if (state.t >= MAX_MIN) { play(false); return; }
  raf = requestAnimationFrame(tick);
}

function play(on) {
  state.playing = on;
  $("#play").classList.toggle("playing", on);
  $("#play").setAttribute("aria-label", on ? "Pause" : "Play");
  cancelAnimationFrame(raf);
  if (on) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { state.t = MAX_MIN; state.playing = false; $("#play").classList.remove("playing"); draw(); markHits(); return; }
    if (state.t >= MAX_MIN) state.t = 0;
    last = 0; raf = requestAnimationFrame(tick);
  }
}

function selectTab(name) {
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  ["buoys", "coasts", "accuracy"].forEach(t => { $(`#tab-${t}`).hidden = t !== name; });
}

function mapLatLon(e) {
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * W, y = (e.clientY - r.top) / r.height * H;
  const v = VIEWS[state.view];
  return [v.latMax - y * state.meta.dlat, v.lonMin + x * state.meta.dlon, x, y];
}

function bind() {
  document.querySelectorAll(".chip").forEach(b => b.addEventListener("click", () => selectEvent(b.dataset.event)));
  document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => selectTab(b.dataset.tab)));
  $("#play").addEventListener("click", () => play(!state.playing));
  $("#scrub").addEventListener("input", e => { play(false); state.t = +e.target.value; draw(); markHits(); });
  document.querySelectorAll('input[name="src"]').forEach(r => r.addEventListener("change", e => { state.source = e.target.value; if (state.event) solve(); }));
  $("#elastic").addEventListener("change", e => { state.elastic = e.target.checked; renderPanels(); draw(); });
  $("#mapwrap").addEventListener("click", e => { const [lat, lon] = mapLatLon(e); selectCustom(lat, lon); });
  $("#mapwrap").addEventListener("mousemove", e => {
    const [lat, lon, x, y] = mapLatLon(e), hv = $("#hover");
    if (!state.minutes || x < 0 || y < 0 || x >= W || y >= H) { hv.hidden = true; return; }
    const k = cellIndex(Math.floor(x), Math.floor(y)), m = state.minutes[k] * factor(), depth = -state.alt[k];
    const r = $("#mapwrap").getBoundingClientRect();
    hv.hidden = false;
    hv.style.left = `${e.clientX - r.left}px`; hv.style.top = `${e.clientY - r.top}px`;
    hv.textContent = depth > 0 ? `${isFinite(m) ? "arrives " + fmtShort(m) : "not reached"}  depth ${depth.toLocaleString()} m  speed ${Math.round(Math.sqrt(9.81 * Math.max(depth, 20)) * 3.6)} km/h` : "land";
  });
  $("#mapwrap").addEventListener("mouseleave", () => { $("#hover").hidden = true; });
}

load();
