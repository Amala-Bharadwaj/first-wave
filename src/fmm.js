export const G = 9.81;
export const R = 6371000;
const RAD = Math.PI / 180;

export function makeGrid(alt, meta, minDepth = 20) {
  const { nlat, nlon, lat0, lon0, dlat, dlon } = meta;
  const slow = new Float32Array(nlat * nlon);
  for (let i = 0; i < slow.length; i++) {
    const h = -alt[i];
    slow[i] = h > 0 ? 1 / Math.sqrt(G * Math.max(h, minDepth)) : Infinity;
  }
  return { nlat, nlon, lat0, lon0, dlat, dlon, slow };
}

export function cellOf(grid, lat, lon) {
  const i = Math.round((lat - grid.lat0) / grid.dlat);
  const j = (((Math.round((lon - grid.lon0) / grid.dlon)) % grid.nlon) + grid.nlon) % grid.nlon;
  return [i, j];
}

export function latlonOf(grid, i, j) {
  return [grid.lat0 + i * grid.dlat, grid.lon0 + j * grid.dlon];
}

export function greatCircle(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

class Heap {
  constructor(n) { this.t = new Float64Array(n); this.k = new Int32Array(n); this.n = 0; }
  push(t, k) {
    if (this.n === this.t.length) {
      const t2 = new Float64Array(this.n * 2), k2 = new Int32Array(this.n * 2);
      t2.set(this.t); k2.set(this.k); this.t = t2; this.k = k2;
    }
    let i = this.n++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.t[p] <= t) break;
      this.t[i] = this.t[p]; this.k[i] = this.k[p]; i = p;
    }
    this.t[i] = t; this.k[i] = k;
  }
  pop() {
    const k = this.k[0], t = this.t[0];
    const lt = this.t[--this.n], lk = this.k[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && this.t[c + 1] < this.t[c]) c++;
      if (this.t[c] >= lt) break;
      this.t[i] = this.t[c]; this.k[i] = this.k[c]; i = c;
    }
    this.t[i] = lt; this.k[i] = lk;
    return [t, k];
  }
}

export function snapToOcean(grid, lat, lon, maxR = 30) {
  const [i0, j0] = cellOf(grid, lat, lon);
  let best = null, bd = Infinity;
  for (let di = -maxR; di <= maxR; di++) {
    const i = i0 + di;
    if (i < 0 || i >= grid.nlat) continue;
    for (let dj = -maxR; dj <= maxR; dj++) {
      const j = (j0 + dj + grid.nlon) % grid.nlon;
      if (!isFinite(grid.slow[i * grid.nlon + j])) continue;
      const [la, lo] = latlonOf(grid, i, j);
      const d = greatCircle(lat, lon, la, lo);
      if (d < bd) { bd = d; best = [i, j]; }
    }
  }
  return best;
}

export function travelTimes(grid, sources, { initRadius = 3, secondOrder = true } = {}) {
  const { nlat, nlon, lat0, dlat, dlon, slow } = grid;
  const N = nlat * nlon;
  const T = new Float64Array(N).fill(Infinity);
  const state = new Uint8Array(N);
  const heap = new Heap(1 << 16);
  const hy = R * dlat * RAD;
  const hxRow = new Float64Array(nlat);
  for (let i = 0; i < nlat; i++) hxRow[i] = R * Math.cos((lat0 + i * dlat) * RAD) * dlon * RAD;

  for (const src of sources) {
    const cell = snapToOcean(grid, src.lat, src.lon);
    if (!cell) continue;
    const [si, sj] = cell;
    const s0 = slow[si * nlon + sj];
    for (let di = -initRadius; di <= initRadius; di++) {
      const i = si + di;
      if (i < 0 || i >= nlat) continue;
      for (let dj = -initRadius; dj <= initRadius; dj++) {
        const j = (sj + dj + nlon) % nlon, k = i * nlon + j;
        if (!isFinite(slow[k])) continue;
        const [la, lo] = latlonOf(grid, i, j);
        const t = (src.t0 || 0) + greatCircle(src.lat, src.lon, la, lo) * 0.5 * (s0 + slow[k]);
        if (t < T[k]) { T[k] = t; state[k] = 1; heap.push(t, k); }
      }
    }
  }

  const upwind = (i, j, dirI, dirJ) => {
    let b1 = Infinity, b2 = Infinity;
    const take = (step) => {
      const i1 = i + dirI * step, j1 = (j + dirJ * step + nlon) % nlon;
      if (i1 < 0 || i1 >= nlat) return Infinity;
      const k1 = i1 * nlon + j1;
      return state[k1] === 2 ? T[k1] : Infinity;
    };
    b1 = take(1);
    if (isFinite(b1)) b2 = take(2);
    return [b1, b2];
  };

  const solve = (i, j) => {
    const k = i * nlon + j, s = slow[k];
    const terms = [];
    for (const [dI, dJ, h] of [[0, 1, hxRow[i]], [1, 0, hy]]) {
      const [pa, pa2] = upwind(i, j, dI, dJ);
      const [ma, ma2] = upwind(i, j, -dI, -dJ);
      let b1 = pa, b2 = pa2;
      if (ma < pa) { b1 = ma; b2 = ma2; }
      if (!isFinite(b1)) continue;
      if (secondOrder && isFinite(b2) && b2 <= b1) terms.push([9 / (4 * h * h), (4 * b1 - b2) / 3, h, b1]);
      else terms.push([1 / (h * h), b1, h, b1]);
    }
    let best = Infinity;
    for (const [, , h, b1] of terms) best = Math.min(best, b1 + s * h);
    if (terms.length === 2) {
      let A = 0, B = 0, C = -s * s;
      for (const [a, b] of terms) { A += a; B -= 2 * a * b; C += a * b * b; }
      const disc = B * B - 4 * A * C;
      if (disc >= 0) {
        const t = (-B + Math.sqrt(disc)) / (2 * A);
        if (t >= Math.max(terms[0][3], terms[1][3])) best = Math.min(best, t);
      }
    }
    return best;
  };

  while (heap.n > 0) {
    const [t, k] = heap.pop();
    if (state[k] === 2 || t > T[k]) continue;
    state[k] = 2;
    const i = (k / nlon) | 0, j = k - i * nlon;
    for (const [di, dj] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const ni = i + di;
      if (ni < 0 || ni >= nlat) continue;
      const nj = (j + dj + nlon) % nlon, nk = ni * nlon + nj;
      if (state[nk] === 2 || !isFinite(slow[nk])) continue;
      const nt = solve(ni, nj);
      if (nt < T[nk]) { T[nk] = nt; state[nk] = 1; heap.push(nt, nk); }
    }
  }
  return T;
}

export function sampleAt(grid, T, lat, lon) {
  const y = (lat - grid.lat0) / grid.dlat, x = (lon - grid.lon0) / grid.dlon;
  const i0 = Math.floor(y), j0 = Math.floor(x);
  let sum = 0, w = 0;
  for (const [di, dj] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
    const i = i0 + di, j = (((j0 + dj) % grid.nlon) + grid.nlon) % grid.nlon;
    if (i < 0 || i >= grid.nlat) continue;
    const t = T[i * grid.nlon + j];
    if (!isFinite(t)) continue;
    const wt = (1 - Math.abs(y - i0 - di)) * (1 - Math.abs(x - j0 - dj));
    sum += wt * t; w += wt;
  }
  return w > 0 ? sum / w : NaN;
}
