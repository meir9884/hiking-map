// ---------- flood reaches: sections of each stream with the area that drains into them ----------
// usage: cat tools/watersheds.mjs tools/flood_tail.mjs > tools/_f.mjs; node tools/_f.mjs <tilesDir or data/dir> data/streams.js <outDir> data/wxgrid.json
{
const G = JSON.parse(fs.readFileSync(process.argv[5], "utf8"));
const gpos = new Map(G.idx.map((k, n) => [k, n]));
const gridOf = c => { const lat = latOf((c / W) | 0), lon = lonOf(c % W); const j = Math.round((lat - G.lat0) / G.step), i = Math.round((lon - G.lon0) / G.step);
  if (i < 0 || j < 0 || i >= G.nx || j >= G.ny) return -1; const n = gpos.get(j * G.nx + i); return n == null ? -1 : n; };
const gcell = new Int16Array(N); for (let c = 0; c < N; c++) gcell[c] = gridOf(c);
const lab = labSub;
// each region: its own rain weights (km² per forecast point) and the regions draining straight into it
const unitW = new Map(), unitCh = new Map();
for (let c = 0; c < N; c++) {
  const L = lab[c]; if (!L) continue;
  const n = gcell[c]; if (n >= 0) { let m = unitW.get(L); if (!m) unitW.set(L, m = new Map()); m.set(n, (m.get(n) || 0) + cellKm2[(c / W) | 0]); }
  const r = rec[c]; if (r >= 0 && lab[r] && lab[r] !== L) { let s = unitCh.get(lab[r]); if (!s) unitCh.set(lab[r], s = new Set()); s.add(L); }
}
const wArr = m => [...m].filter(([, a]) => a >= 0.05).map(([n, a]) => [n, +a.toFixed(1)]);
const units = {};
for (const [L, m] of unitW) units[L] = [[...(unitCh.get(L) || [])], wArr(m)];
for (const [L, s] of unitCh) if (!units[L]) units[L] = [[...s], []];
const upArea = new Map();
const upOf = L => { if (upArea.has(L)) return upArea.get(L); upArea.set(L, 0); let a = 0; for (const [, v] of units[L]?.[1] || []) a += v; for (const ch of units[L]?.[0] || []) a += upOf(ch); upArea.set(L, a); return a; };

const reaches = [];
const cellLL = c => [+lonOf(c % W + 0.5).toFixed(4), +latOf(((c / W) | 0) + 0.5).toFixed(4)];
const stepKm = c => Math.sqrt(cellKm2[(c / W) | 0]);
const REACH_KM = 3;
for (const s of S) {
  if (s.outlet < 0 || s.upKm2 < 5 || lab[s.outlet] !== s.id) continue;
  // main stem: from the stream's most upstream cell, follow the flow down to its outlet
  const cands = [...s.cells].sort((a, b) => acc[a] - acc[b]);
  let path = null;   // the longest flow path from one of the stream's cells to its outlet = the main stem
  for (let k = 0; k < cands.length; k += Math.max(1, Math.floor(cands.length / 300))) {
    const p = []; let c = cands[k], g = 0;
    while (c >= 0 && g++ < 100000) { p.push(c); if (c === s.outlet || acc[c] >= s.upKm2 * 0.98 || rec[c] < 0) break; c = rec[c]; }
    const end = acc[p[p.length - 1]];   // a path that jumps onto a bigger channel is not this stream's
    if (end >= s.upKm2 * 0.9 && end <= s.upKm2 * 1.02 && p.length > 3 && (!path || p.length > path.length)) path = p;
  }
  if (!path) {   // none of the drawn cells drains through the outlet: walk up from the outlet along the strongest channel, as far as the stream is long
    const p = [s.outlet]; let len = 0;
    for (let c = s.outlet; len < s.km;) {
      let b = -1; for (let k = 0; k < 8; k++) { const n = c + DY[k] * W + DX[k]; if (n >= 0 && n < N && rec[n] === c && lab[n] === s.id && (b < 0 || acc[n] > acc[b])) b = n; }
      if (b < 0) break; p.push(b); len += stepKm(b); c = b;
    }
    if (p.length > 3) path = p.reverse();
  }
  if (!path) continue;
  const total = path.reduce((a, c) => a + stepKm(c), 0) * 1.1;
  if (total < 1) continue;
  // walk down the stem; the area draining in grows; cut a section every ~2 km
  const seen = new Uint8Array(0); void seen;
  const visited = new Set(), own = new Map(), ch = new Set(), pathLabs = new Set(path.map(c => lab[c]));   // regions the stem itself runs through are counted cell by cell
  let km = 0, segStart = 0, bigChild = 0, bigChildUp = 0;
  const addUp = c0 => {
    const st = [c0];
    while (st.length) {
      const c = st.pop(); if (visited.has(c)) continue; visited.add(c);
      const n = gcell[c]; if (n >= 0) own.set(n, (own.get(n) || 0) + cellKm2[(c / W) | 0]);
      const cx = c % W, cy = (c / W) | 0;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx; if (rec[q] !== c || visited.has(q)) continue;
        if (lab[q] === lab[c]) st.push(q);   // same region: keep walking up; a different label here is that region's outlet: a whole unit joins
        else if (lab[q] && !pathLabs.has(lab[q])) { if (!ch.has(lab[q])) { ch.add(lab[q]); const u = upOf(lab[q]); if (u > bigChildUp && S[lab[q] - 1]?.name && S[lab[q] - 1].name !== s.name) { bigChildUp = u; bigChild = lab[q]; } } }
      }
    }
  };
  for (let k = 0; k < path.length; k++) {
    addUp(path[k]); km += stepKm(path[k]) * 1.1;
    const last = k === path.length - 1;
    if (km - (reaches.length && reaches[reaches.length - 1].s === s.id ? reaches[reaches.length - 1]._km : 0) >= REACH_KM || last) {
      const seg = path.slice(segStart, k + 1); segStart = k;
      if (seg.length < 2) continue;
      const line = dp(seg.map(c => [c % W + 0.5, ((c / W) | 0) + 0.5]), 1.2).map(([x, y]) => [+lonOf(x).toFixed(4), +latOf(y).toFixed(4)]);
      const frac = km / total;
      reaches.push({ s: s.id, _km: km, n: s.name, pos: frac < 0.34 ? 1 : frac < 0.67 ? 2 : 3, af: bigChild ? S[bigChild - 1].name : "",
        up: +acc[path[k]].toFixed(1), w: wArr(own), ch: [...ch], line });
    }
  }
}
for (const r of reaches) delete r._km;
const out = { units, reaches };
fs.writeFileSync(path.join(outDir, "flood.js"), `(window.HF_DATA=window.HF_DATA||{})["flood"]=` + JSON.stringify(out) + ";\n");
log("flood:", reaches.length, "reaches,", Object.keys(units).length, "units,", (fs.statSync(path.join(outDir, "flood.js")).size / 1024).toFixed(0), "KB");
}
