import { makeGrid, travelTimes } from "./src/fmm.js";

let grid = null;

self.onmessage = async ({ data }) => {
  if (data.type === "init") {
    const alt = new Int16Array(data.alt);
    grid = makeGrid(alt, data.meta);
    self.postMessage({ type: "ready" });
    return;
  }
  if (data.type === "solve") {
    const t0 = performance.now();
    const T = travelTimes(grid, data.sources);
    const minutes = new Float32Array(T.length);
    for (let i = 0; i < T.length; i++) minutes[i] = T[i] / 60;
    self.postMessage({ type: "solved", id: data.id, minutes, ms: performance.now() - t0 }, [minutes.buffer]);
  }
};
