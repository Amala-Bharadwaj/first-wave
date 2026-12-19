import { makeGrid, travelTimes, greatCircle, latlonOf, G } from "../src/fmm.js";
import { readFileSync, writeFileSync } from "node:fs";

const RAD = Math.PI / 180;
const meta = JSON.parse(readFileSync("data/grid.json"));
const depth = 4000, c = Math.sqrt(G * depth);
const grid = makeGrid(new Int16Array(meta.nlat * meta.nlon).fill(-depth), meta);

function pathMaxLat(lat1, lon1, lat2, lon2) {
  const v = ([la, lo]) => [Math.cos(la * RAD) * Math.cos(lo * RAD), Math.cos(la * RAD) * Math.sin(lo * RAD), Math.sin(la * RAD)];
  const a = v([lat1, lon1]), b = v([lat2, lon2]);
  const om = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  let m = 0;
  for (let k = 0; k <= 40; k++) {
    const f = k / 40, s = Math.sin(om);
    const wa = s < 1e-9 ? 1 - f : Math.sin((1 - f) * om) / s, wb = s < 1e-9 ? f : Math.sin(f * om) / s;
    m = Math.max(m, Math.abs(Math.asin(Math.max(-1, Math.min(1, wa * a[2] + wb * b[2]))) / RAD));
  }
  return m;
}

const pct = (xs, p) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
const runs = [];
for (const secondOrder of [false, true]) for (const src of [{ lat: 0, lon: 180 }, { lat: 45, lon: 200 }, { lat: -30, lon: 290 }]) {
  const t0 = Date.now();
  const T = travelTimes(grid, [src], { secondOrder });
  const ms = Date.now() - t0;
  const rel = [], abs = [];
  for (let i = 0; i < meta.nlat; i += 2) for (let j = 0; j < meta.nlon; j += 2) {
    const [la, lo] = latlonOf(grid, i, j);
    const d = greatCircle(src.lat, src.lon, la, lo);
    if (d < 1000e3 || pathMaxLat(src.lat, src.lon, la, lo) > 78) continue;
    const e = Math.abs(T[i * meta.nlon + j] - d / c);
    rel.push(100 * e / (d / c)); abs.push(e / 60);
  }
  rel.sort((a, b) => a - b); abs.sort((a, b) => a - b);
  const r = { secondOrder, src, ms, cells: rel.length, medianRelPct: pct(rel, 0.5), p95RelPct: pct(rel, 0.95), maxRelPct: rel.at(-1), medianAbsMin: pct(abs, 0.5), p95AbsMin: pct(abs, 0.95), maxAbsMin: abs.at(-1) };
  console.log(JSON.stringify(r));
  runs.push(r);
}
writeFileSync("data/analytic.json", JSON.stringify({ depth_m: depth, speed_ms: c, note: "Uniform 4000 m ocean on the same 1/6 degree grid. Exact answer is great-circle distance divided by sqrt(g h). Cells within 1000 km of the source and cells whose great-circle path leaves the grid (above 78 degrees latitude) are excluded. Every second cell sampled.", runs }, null, 1));
