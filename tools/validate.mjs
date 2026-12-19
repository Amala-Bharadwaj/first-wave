import { makeGrid, travelTimes, sampleAt } from "../src/fmm.js";
import { readFileSync, writeFileSync } from "node:fs";

const meta = JSON.parse(readFileSync("data/grid.json"));
const buf = readFileSync("data/etopo_6min_int16.bin");
const grid = makeGrid(new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2), meta);
const obs = JSON.parse(readFileSync("data/observations.json"));
const ffm = JSON.parse(readFileSync("data/finite_faults.json"));
const lon360 = lo => (lo + 360) % 360;
const FRACS = [0.25, 0.5, 0.75];

const sourcesFor = (ev, frac) => {
  if (frac === null) return [{ lat: ev.lat, lon: lon360(ev.lon), t0: 0 }];
  const pts = ffm[ev.usgs_id], max = Math.max(...pts.map(p => p.slip));
  return pts.filter(p => p.slip >= frac * max).map(p => ({ lat: p.lat, lon: lon360(p.lon), t0: p.t0 }));
};

const stats = res => {
  const a = res.map(Math.abs).sort((x, y) => x - y), s = [...res].sort((x, y) => x - y);
  const med = v => v[Math.floor(v.length / 2)];
  return { n: res.length, medianRes: +med(s).toFixed(1), medianAbs: +med(a).toFixed(1), within10: res.filter(r => Math.abs(r) <= 10).length, within20: res.filter(r => Math.abs(r) <= 20).length };
};

const out = { models: {}, summary: {} };
for (const [frac, slower] of [[null, 0], ...FRACS.map(f => [f, 0]), [0.5, 0.01]]) {
  const name = (frac === null ? "epicenter" : `fault${frac}`) + (slower ? `_slower${slower * 100}pct` : "");
  out.models[name] = {};
  const all = [];
  for (const [key, ev] of Object.entries(obs.events)) {
    const T = travelTimes(grid, sourcesFor(ev, frac));
    const rows = ev.stations.map(s => {
      const pred = (1 + slower) * sampleAt(grid, T, s.lat, lon360(s.lon)) / 60;
      return { id: s.id, km: s.km, obs: s.arrival_min, pred: +pred.toFixed(1), res: +(s.arrival_min - pred).toFixed(1) };
    });
    out.models[name][key] = { stats: stats(rows.map(r => r.res)), rows };
    all.push(...rows.map(r => r.res));
    console.log(name, key, JSON.stringify(out.models[name][key].stats));
  }
  out.summary[name] = stats(all);
  console.log(name, "ALL", JSON.stringify(out.summary[name]));
}
writeFileSync("data/validation.json", JSON.stringify(out, null, 1));
