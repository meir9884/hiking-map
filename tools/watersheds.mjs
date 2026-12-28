// Drainage basins for named streams, computed from the Terrarium DEM (zoom 11, ~65 m).
// No dependencies: PNG decoding with zlib, priority-flood flow routing, raster→polygon tracing.
// usage: node watersheds.mjs <tilesDir> <streams.js> <outDir>
// <tilesDir> = Terrarium tiles, or data/dir: the flow directions saved by an earlier run (same grid, same routing, no DEM needed)
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";

const [tilesDir, streamsFile, outDir] = process.argv.slice(2);
const Z = 11, TX0 = 1218, TX1 = 1228, TY0 = 822, TY1 = 848;
const W = (TX1 - TX0 + 1) * 256, H = (TY1 - TY0 + 1) * 256, N = W * H;
const WORLD = 256 * (1 << Z);
const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + "s", ...a);

// ---------- PNG decode ----------
function decodePNG(buf) {
  let p = 8, w, h, ct, idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; if (data[8] !== 8) throw "bitdepth"; }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : ct === 0 ? 1 : (() => { throw "colortype " + ct; })();
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp;
  const out = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i], a = i >= bpp ? out[dst + i - bpp] : 0, b = y ? out[dst - stride + i] : 0, c = (y && i >= bpp) ? out[dst - stride + i - bpp] : 0;
      let v;
      if (f === 0) v = x; else if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      out[dst + i] = v & 255;
    }
  }
  return { w, h, bpp, px: out };
}

const elev = new Float32Array(N);
let dirs = null;   // set when the tiles are saved flow directions
for (let ty = TY0; ty <= TY1; ty++) for (let tx = TX0; tx <= TX1; tx++) {
  const { px, bpp } = decodePNG(fs.readFileSync(path.join(tilesDir, `${tx}_${ty}.png`)));
  const ox = (tx - TX0) * 256, oy = (ty - TY0) * 256;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const i = (y * 256 + x) * bpp;
    if (bpp === 1) { (dirs ??= new Uint8Array(N))[(oy + y) * W + ox + x] = px[i]; continue; }
    elev[(oy + y) * W + ox + x] = px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768;
  }
}
log("DEM", W, "x", H);

// ---------- geo helpers ----------
const lonOf = gx => (TX0 * 256 + gx) / WORLD * 360 - 180;
const latOf = gy => Math.atan(Math.sinh(Math.PI * (1 - 2 * (TY0 * 256 + gy) / WORLD))) * 180 / Math.PI;
const gxOf = lon => (lon + 180) / 360 * WORLD - TX0 * 256;
const gyOf = lat => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD - TY0 * 256; };
const cellKm2 = new Float64Array(H);
for (let y = 0; y < H; y++) { const m = 40075016.686 / WORLD * Math.cos(latOf(y + 0.5) * Math.PI / 180); cellKm2[y] = m * m / 1e6; }

// ---------- Dead Sea sink mask ----------
const SINK_DEADSEA = new Uint8Array(N);
for (let y = Math.floor(gyOf(31.85)); y < gyOf(30.95); y++) for (let x = Math.floor(gxOf(35.3)); x < gxOf(35.65); x++) {
  const i = y * W + x; if (dirs ? dirs[i] === 8 : elev[i] < -395) SINK_DEADSEA[i] = 1;
}

// ---------- priority flood (Barnes et al. 2014, with epsilon) ----------
const rec = new Int32Array(N).fill(-2);   // receiver; -1 = outlet/sink; -2 = unvisited
const order = new Int32Array(N); let nOrder = 0;
const fill = new Float32Array(elev);
// binary heap on (fill, index)
let hk = new Float64Array(1 << 20), hi = new Int32Array(1 << 20), hn = 0;
function hpush(k, i) {
  if (hn === hk.length) { const a = new Float64Array(hn * 2); a.set(hk); hk = a; const b = new Int32Array(hn * 2); b.set(hi); hi = b; }
  let c = hn++;
  while (c > 0) { const p = (c - 1) >> 1; if (hk[p] <= k) break; hk[c] = hk[p]; hi[c] = hi[p]; c = p; }
  hk[c] = k; hi[c] = i;
}
function hpop() {
  const top = hi[0], k = hk[--hn], i = hi[hn];
  let c = 0;
  for (;;) { let l = 2 * c + 1; if (l >= hn) break; if (l + 1 < hn && hk[l + 1] < hk[l]) l++; if (hk[l] >= k) break; hk[c] = hk[l]; hi[c] = hi[l]; c = l; }
  hk[c] = k; hi[c] = i;
  return top;
}
const pit = new Int32Array(N); let pitHead = 0, pitTail = 0;
if (!dirs) for (let i = 0; i < N; i++) {
  const x = i % W, y = (i / W) | 0;
  if (x === 0 || y === 0 || x === W - 1 || y === H - 1 || SINK_DEADSEA[i]) { rec[i] = -1; hpush(fill[i], i); }
}
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];
const EPS = 1e-3;
while (hn > 0 || pitHead < pitTail) {
  const c = pitHead < pitTail ? pit[pitHead++] : hpop();
  order[nOrder++] = c;
  const cx = c % W, cy = (c / W) | 0, cf = fill[c];
  for (let k = 0; k < 8; k++) {
    const nx = cx + DX[k], ny = cy + DY[k];
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const n = ny * W + nx;
    if (rec[n] !== -2) continue;
    rec[n] = c;
    if (fill[n] <= cf) { fill[n] = cf + EPS; pit[pitTail++] = n; }
    else hpush(fill[n], n);
  }
}
if (dirs) {   // saved directions: only the order (every cell after the one it drains to) has to be rebuilt
  const first = new Int32Array(N).fill(-1), next = new Int32Array(N).fill(-1);
  for (let c = N - 1; c >= 0; c--) {
    if (dirs[c] === 8) { rec[c] = -1; continue; }
    const r = c + DY[dirs[c]] * W + DX[dirs[c]]; rec[c] = r; next[c] = first[r]; first[r] = c;
  }
  for (let c = 0; c < N; c++) if (rec[c] === -1) order[nOrder++] = c;
  for (let j = 0; j < nOrder; j++) for (let c = first[order[j]]; c >= 0; c = next[c]) order[nOrder++] = c;
  if (nOrder !== N) throw new Error("saved directions have a loop");
}
log("flow routing done", nOrder);

// ---------- flow accumulation (km²) ----------
const acc = new Float32Array(N);
for (let j = nOrder - 1; j >= 0; j--) { const c = order[j]; acc[c] += cellKm2[(c / W) | 0]; if (rec[c] >= 0) acc[rec[c]] += acc[c]; }
log("accumulation done");

// ---------- streams: snap to DEM channels, find outlets ----------
const src = fs.readFileSync(streamsFile, "utf8");
const streams = JSON.parse(src.slice(src.indexOf("\"]=") + 3).trim().replace(/;$/, "")).features;
const mark = new Int32Array(N);         // channel cell -> stream id (1-based)
const S = streams.map((f, k) => ({ id: k + 1, name: f.properties.name, en: f.properties.en || "", ar: f.properties.ar || "", lines: f.geometry.coordinates, km: 0, cells: [] }));
function kmLen(a, b) { const dx = (b[0] - a[0]) * Math.cos((a[1] + b[1]) * Math.PI / 360) * 111.32, dy = (b[1] - a[1]) * 110.57; return Math.hypot(dx, dy); }
function snap(gx, gy) {
  let best = -1, bv = -1;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const x = Math.round(gx) + dx, y = Math.round(gy) + dy;
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    const i = y * W + x; if (acc[i] > bv) { bv = acc[i]; best = i; }
  }
  return best;
}
for (const s of S) for (const line of s.lines) for (let k = 1; k < line.length; k++) s.km += kmLen(line[k - 1], line[k]);
function onLonger(c, id) {   // a cell within 2 cells of a longer stream's channel that carries at least as much water
  const cx = c % W, cy = (c / W) | 0;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue;
    const n = y * W + x, m = mark[n];
    if (m && m !== id && acc[n] >= 0.7 * acc[c]) return true;
  }
  return false;
}
// longest streams first: a channel cell belongs to the longest stream drawn on it, so a short named stretch lying on
// a big stream (e.g. "גיא בהק" on Nahal Tze'elim) does not take that stream's whole upper basin
for (const s of [...S].sort((a, b) => b.km - a.km)) {
  for (const line of s.lines) {
    // densify in grid space
    const pts = [];
    for (let k = 1; k < line.length; k++) {
      const ax = gxOf(line[k - 1][0]), ay = gyOf(line[k - 1][1]), bx = gxOf(line[k][0]), by = gyOf(line[k][1]);
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.7));
      for (let t = 0; t < n; t++) pts.push([ax + (bx - ax) * t / n, ay + (by - ay) * t / n]);
    }
    const last = line[line.length - 1]; pts.push([gxOf(last[0]), gyOf(last[1])]);
    if (pts.length < 2) continue;
    // downstream end = lower end; drop ~3 cells there so a tributary's outlet is not snapped onto the main channel
    const e0 = elev[Math.round(pts[0][1]) * W + Math.round(pts[0][0])] ?? 0, e1 = elev[Math.round(pts[pts.length - 1][1]) * W + Math.round(pts[pts.length - 1][0])] ?? 0;
    // without heights: does the water run along the line as it is drawn, or against it? (OSM draws streams downstream, so that is the tie-break)
    let against = false;
    if (dirs) {
      const cs = []; for (const [gx, gy] of pts) { const c = snap(gx, gy); if (c >= 0 && cs[cs.length - 1] !== c) cs.push(c); }
      const runs = (a, b) => { for (let k = 0; k < 6 && a >= 0; k++) { if (a === b) return 1; a = rec[a]; } return 0; };
      let v = 0; for (let k = 1; k < cs.length; k++) v += runs(cs[k - 1], cs[k]) - runs(cs[k], cs[k - 1]);
      against = v < 0;
    }
    const trimmed = (dirs ? against : e0 < e1) ? pts.slice(4).reverse() : pts.slice(0, -4);   // downstream end last
    const cells = [];
    for (const [gx, gy] of trimmed) { const c = snap(gx, gy); if (c >= 0 && cells[cells.length - 1] !== c) cells.push(c); }
    // a tributary's line often runs right up to (or along) the bigger channel it joins. There the flow jumps
    // several-fold in one step: cut the line before that jump, or the whole parent basin is taken as this stream's.
    let end = cells.length;
    for (let k = Math.max(1, cells.length - 20, Math.floor(cells.length * 0.7)); k < cells.length; k++) {   // only the last ~1.3 km
      const a = acc[cells[k - 1]], b = acc[cells[k]];
      if (b > 2.5 * a + 3) { end = k; break; }
    }
    (s.ends ??= []).push({ head: cells[0], end: line[(dirs ? against : e0 < e1) ? 0 : line.length - 1], cells, len: cells.length });
    for (const c of cells.slice(0, end)) {
      if (onLonger(c, s.id)) continue;   // already a longer stream's channel (or right next to it)
      s.cells.push(c);
      if (!mark[c]) mark[c] = s.id;
    }
  }
  // outlet = the biggest-flow cell that the stream's own cells really drain through. The plain maximum is not enough:
  // one cell of נחל תמר snapped onto the neighbouring, bigger נחל פרס channel and handed it that whole basin (its own
  // valley was left without a basin, and נחל תחמס appeared inside "אגן נחל תמר").
  let o = -1, ov = -1, top = 0;
  if (s.cells.length) {
    const own = new Map(s.cells.map(c => [c, 0]));
    for (const c of own.keys()) if (acc[c] > top) top = acc[c];
    for (const c0 of own.keys()) {
      let c = c0, steps = 0;
      while (c >= 0 && acc[c] <= top && steps++ < 30000) { if (own.has(c)) own.set(c, own.get(c) + 1); c = rec[c]; }
    }
    const need = 2;   // a cell that only itself drains through is a mis-snap, not the stream's channel
    for (const [c, n] of own) if (n >= need && acc[c] > ov) { ov = acc[c]; o = c; }
    if (o < 0) for (const c of own.keys()) if (acc[c] > ov) { ov = acc[c]; o = c; }      // very short lines: as before
    // cells on a bigger channel than the outlet are not this stream's: give them back
    const keep = s.cells.filter(c => acc[c] <= ov);
    for (const c of s.cells) if (acc[c] > ov && mark[c] === s.id) mark[c] = 0;
    s.cells = keep;
  }
  s.outlet = o; s.upKm2 = ov;
  // a named stretch of a bigger valley (a canyon section like "גיא בהק" inside Nahal Tze'elim) starts on an already big
  // channel; a real stream starts near its head. A stretch gets no basin of its own, the valley's stream keeps it.
  const sorted = s.cells.map(c => acc[c]).sort((a, b) => a - b), head = sorted[Math.floor(sorted.length * 0.25)] ?? 0;   // robust "head" flow
  if (s.cells.length && head > 20 && head > 0.5 * top) { s.outlet = -1; s.stretch = true; for (const c of s.cells) if (mark[c] === s.id) mark[c] = 0; }
}
log("streams snapped", S.length);

// ---------- confluences: a tributary must end before the bigger stream's water joins it ----------
// A line that runs next to the channel it joins snaps onto that channel, and its outlet then sits below the confluence:
// נחל עשת (9 km) held the whole basin of נחל פארן. The heads tell the truth: follow the water from the head of each of
// the two streams; where the two paths meet is the confluence, and the tributary's outlet is the last cell before it.
const pathOf = c => { const p = []; for (let k = 0; c >= 0 && k < 200000; k++) { p.push(c); c = rec[c]; } return p; };
const headsOf = s => once("h" + s.id, () => { const L = (s.ends || []).filter(e => e.len > 3).sort((a, b) => b.len - a.len); return L.filter(e => e.len >= 0.3 * L[0].len).map(stemHead); });
function stemHead(e) {   // the cell in the upper half of a line whose water follows most of the line (the very first cell may fall into the next valley)
  if (e.stem != null) return e.stem;
  const idx = new Set(e.cells), n = e.cells.length; let b = e.head, bv = -1;
  for (let k = 0; k <= n / 2; k += Math.max(1, Math.floor(n / 24))) {
    let c = e.cells[k], v = 0, off = 0; const seen = new Set();
    while (c >= 0 && off < 60) { if (idx.has(c) && !seen.has(c)) { v++; seen.add(c); off = 0; } else off++; c = rec[c]; }
    if (v > bv * 1.1) { bv = v; b = e.cells[k]; }
  }
  return (e.stem = b);
}
const nearKm = (p, s) => {   // distance from a point to a stream's line, and whether the nearest spot is one of the line's own ends
  let m = 1e9, edge = false;
  for (const l of s.lines) for (let k = 0; k < l.length; k++) { const d = kmLen(p, l[k]); if (d < m) { m = d; edge = Math.min(kmLen(l[k], l[0]), kmLen(l[k], l[l.length - 1])) < 0.1; } }
  return { km: m, edge };
};
const mouth = s => { let b = null, v = -1; for (const e of s.ends || []) { const a = Math.max(...e.cells.slice(-40).map(c => acc[c])); if (e.cells.length > 1 && a > v) { v = a; b = e; } } return b?.end; };   // where the drawn stream ends
const memo = new Map(), once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
const mouthTo = (s, t) => once(s.id + ">" + t.id, () => { const e = mouth(s); return e ? nearKm(e, t) : { km: 1e9, edge: false }; });
const joins = (s, t, km = 0.15) => { const n = mouthTo(s, t); return n.km < km && !n.edge; };   // is s drawn as ending on the side of t?
const ll = c => [lonOf(c % W + 0.5), latOf(((c / W) | 0) + 0.5)];
const bothInto = (s, t) => once(s.id + "&" + t.id, () => S.some(r => r !== s && r !== t && r.outlet >= 0 && joins(s, r) && joins(t, r)));   // two neighbours that end on the same stream
const headPath = c => once("p" + c, () => pathOf(c));
const moved = [];
for (let pass = 0; pass < 6; pass++) {
  let changes = 0;
  const at = new Map(); for (const s of S) if (s.outlet >= 0) { if (!at.has(s.outlet)) at.set(s.outlet, []); at.get(s.outlet).push(s); }
  const through = new Map();   // stream -> the streams (and head paths) whose water runs through its outlet
  for (const t of S) if (t.outlet >= 0) for (const h of headsOf(t)) for (const c of headPath(h)) for (const s of at.get(c) || []) if (s !== t) { if (!through.has(s)) through.set(s, []); through.get(s).push([t, h]); }
  for (const s of [...S].sort((a, b) => a.upKm2 - b.upKm2)) {
    if (s.outlet < 0 || s.upKm2 < 5) continue;
    const heads = headsOf(s); if (!heads.length) continue;
    const sp = pathOf(heads[0]), pos = new Map(sp.map((c, k) => [c, k]));
    let best = null;
    for (const [t, th] of through.get(s) || []) {
      if (s.upKm2 > 20 && joins(s, t) && !joins(t, s) && headPath(th).includes(sp[0])) {   // the whole line lies on t's channel (flat land): keep only what reaches the line from the side
        const onT = new Set(headPath(th)), taken = new Set(); let o = -1;
        for (const q of S) if (q !== s && q !== t && q.outlet >= 0) for (let c of [q.outlet, ...headsOf(q)]) while (c >= 0 && !onT.has(c) && !taken.has(c)) { taken.add(c); c = rec[c]; }
        for (const l of s.ends) for (const c of l.cells) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const n = c + dy * W + dx; if (n >= 0 && n < N && !onT.has(n) && !taken.has(n) && !mark[n] && acc[n] < 0.3 * s.upKm2 && (o < 0 || acc[n] > acc[o])) o = n; }
        if (o >= 0 && acc[o] >= 0.5) { best = { t, side: o, tp: headPath(th), drawn: true }; break; }
      }
      if (pos.has(th)) continue;            // t starts on s's channel: s is the upper part of t
      const drawn = joins(s, t, s.km < t.km ? 0.7 : 0.15) && !joins(t, s, s.km < t.km ? 0.15 : 0.7);   // t's water already runs through s's outlet, so a mouth a little short of t's line counts too
      let beside = !drawn && bothInto(s, t);
      if (!drawn && !beside) {   // both are drawn down to the same shore, side by side, and t is clearly the bigger one (נחל כזיב and נחל שעל)
        const a = mouth(s), b = mouth(t);
        beside = !!a && !!b && kmLen(a, b) < 1 && !joins(t, s) && nearKm(a, t).km > 0.15 && nearKm(b, s).km > 0.15 && t.km > 1.5 * s.km;
      }
      if (!drawn && !beside) continue;
      const tp = headPath(th); let k = 0; while (k < tp.length && !pos.has(tp[k])) k++;
      if (k === 0 || k === tp.length) continue;
      const j = pos.get(tp[k]); if (j < 1) continue;
      const mine = acc[sp[j - 1]], theirs = acc[tp[k - 1]];
      if (beside && theirs < 2 * mine) continue;
      if (mine < 1 && !joins(s, t)) continue;   // a short link between two streams keeps the water that runs through it
      if (theirs < 0.3 * (s.upKm2 - mine)) continue;     // most of the extra water is not t's: t is not the one that was swallowed
      if (acc[sp[j - 1]] < s.upKm2 - 0.01 && (!best || (drawn && !best.drawn) || (drawn === best.drawn && j < best.j))) best = { t, j, tp, drawn };
    }
    // the DEM may bring the two channels together only further down a flat valley: the drawn mouth is the limit. Near it, the
    // cell where the flow jumps right on t's line is the confluence
    if (!best?.side && (!best || best.drawn)) {
      const m = mouth(s), mx = m && gxOf(m[0]), my = m && gyOf(m[1]); let im = -1, md = 12;   // cells
      if (m) for (let k = 0; k < sp.length; k++) { const d = Math.hypot(sp[k] % W + 0.5 - mx, ((sp[k] / W) | 0) + 0.5 - my); if (d < md) { md = d; im = k; } }
      if (im > 0) {
        const t = best?.t ?? S.filter(t => t !== s && t.outlet >= 0 && t.km > s.km / 2 && nearKm(m, t).km < 0.15 && joins(s, t) && !joins(t, s)).sort((a, b) => b.km - a.km)[0];
        if (t) for (let k = 3; k <= Math.min(im + 15, sp.length - 1); k++) {
          if (acc[sp[k]] <= 2 * acc[sp[k - 1]] + 3) continue;
          if (acc[sp[k - 1]] >= s.upKm2 - 0.01) break;
          if ((k < im - 45 && acc[sp[k]] < 0.5 * s.upKm2) || nearKm(ll(sp[k]), t).km > 0.4) continue;
          if (!best || k < best.j) best = { t, j: k, tp: sp.slice(k, sp.length), drawn: true, jump: true };
          break;
        }
      }
    }
    if (!best) continue;
    const { t, j, tp, drawn } = best, old = s.outlet, oldUp = s.upKm2;
    const onT = new Set(tp); for (const c of s.cells) if (onT.has(c) && mark[c] === s.id) mark[c] = t.id;   // cells on t's channel are t's
    s.outlet = best.side ?? sp[j - 1]; s.upKm2 = acc[s.outlet];
    if (!mark[s.outlet]) mark[s.outlet] = s.id;
    s.cells = s.cells.filter(c => !onT.has(c) && acc[c] <= s.upKm2); if (!s.cells.includes(s.outlet)) s.cells.push(s.outlet);
    if (acc[old] > t.upKm2 && pathOf(t.outlet).includes(old)) { t.outlet = old; t.upKm2 = acc[old]; }   // t goes on to where s wrongly ended
    moved.push(`${s.name} ${oldUp.toFixed(1)} -> ${s.upKm2.toFixed(1)} (${drawn ? "ends on" : "beside"} ${t.name}, now ${t.upKm2.toFixed(1)}) ${best.jump ? "jump " : ""}own path ${(j / 15).toFixed(0)}km line ${s.km.toFixed(0)}km`); changes++;
  }
  if (!changes) break;
}
log("confluences corrected:", moved.length); if (process.env.VERBOSE) console.log(moved.join("\n"));

// without heights the sea cannot be told from the map's edge: a stream keeps the destination of the last run (its water still ends in the same cell)
const oldDest = new Map();
if (dirs) for (const n of ["basins_main", "basins_sub"]) {
  const t = fs.readFileSync(path.join(path.dirname(streamsFile), n + ".js"), "utf8");
  for (const f of JSON.parse(t.slice(t.indexOf("\"]=") + 3).trim().replace(/;$/, "")).features) if (!oldDest.has(f.properties.name)) oldDest.set(f.properties.name, f.properties.dest);
}

// parent: the first other named stream met when walking downstream from the outlet
for (const s of S) {
  s.parent = 0; s.dest = "";
  if (s.outlet < 0) continue;
  let c = s.outlet, steps = 0;
  while (c >= 0 && steps++ < 200000) {
    const m = mark[c];
    if (m && m !== s.id && S[m - 1].upKm2 > s.upKm2) { s.parent = m; break; }
    if (rec[c] === -1) {
      const lat = latOf((c / W) | 0), lon = lonOf(c % W);
      s.dest = SINK_DEADSEA[c] ? "ים המלח" : dirs ? (oldDest.get(s.name) ?? "ממשיך מחוץ לאזור המפה") : elev[c] < 1 ? (lat < 29.9 ? "מפרץ אילת" : "הים התיכון") : "ממשיך מחוץ לאזור המפה";
      void lon;
      break;
    }
    c = rec[c];
  }
}
// final destination for tributaries = destination of their main stream
const rootOf = s => { let r = s, g = 0; while (r.parent && g++ < 100) r = S[r.parent - 1]; return r; };
for (const s of S) { const r = rootOf(s); s.root = r.id; s.dest = r.dest; }
log("hierarchy done; main streams:", S.filter(s => !s.parent && s.outlet >= 0).length);

// ---------- labelling ----------
function label(isOutlet) {
  const lab = new Int32Array(N);
  for (let j = 0; j < nOrder; j++) {
    const c = order[j];
    const o = isOutlet[c];
    lab[c] = o ? o : rec[c] >= 0 ? lab[rec[c]] : 0;
  }
  return lab;
}
const mainOut = new Int32Array(N), subOut = new Int32Array(N);
for (const s of S) {
  if (s.outlet < 0 || s.upKm2 < 0.5) continue;
  if (!s.parent) mainOut[s.outlet] = s.id;
  if (!subOut[s.outlet] || S[subOut[s.outlet] - 1].upKm2 < s.upKm2) subOut[s.outlet] = s.id;
}
const labMain = label(mainOut), labSub = label(subOut);
// who a tributary drains to = the region its water enters next, so a basin plus everything drawn into it is exactly its area
const reparented = [];
for (const s of S) if (s.outlet >= 0 && subOut[s.outlet] === s.id) {
  const q = rec[s.outlet] >= 0 ? labSub[rec[s.outlet]] : 0;
  if (q !== s.parent) { reparented.push(`${s.name}: ${s.parent ? S[s.parent - 1].name : "-"} -> ${q ? S[q - 1].name : "-"}`); if (q || S[s.parent - 1]?.upKm2 < s.upKm2) s.parent = q; }
}
if (process.env.VERBOSE) console.log("PARENTS\n" + reparented.join("\n"));
log("labelled");

// ---------- raster → polygons ----------
function polygonize(lab, minCells) {
  const VW = W + 1;
  const edges = new Map(); // label -> array of [from,to]
  const add = (L, a, b) => { let e = edges.get(L); if (!e) edges.set(L, e = []); e.push(a, b); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const L = lab[y * W + x]; if (!L) continue;
    if (y === 0 || lab[(y - 1) * W + x] !== L) add(L, y * VW + x, y * VW + x + 1);
    if (x === W - 1 || lab[y * W + x + 1] !== L) add(L, y * VW + x + 1, (y + 1) * VW + x + 1);
    if (y === H - 1 || lab[(y + 1) * W + x] !== L) add(L, (y + 1) * VW + x + 1, (y + 1) * VW + x);
    if (x === 0 || lab[y * W + x - 1] !== L) add(L, (y + 1) * VW + x, y * VW + x);
  }
  const out = new Map();
  for (const [L, e] of edges) {
    const next = new Map();
    for (let k = 0; k < e.length; k += 2) { const a = e[k]; if (!next.has(a)) next.set(a, []); next.get(a).push(e[k + 1]); }
    const rings = [];
    for (const [start] of next) {
      while (next.get(start)?.length) {
        const ring = [start]; let v = start, guard = 0;
        do { const arr = next.get(v); const w = arr.pop(); if (!arr.length) next.delete(v); v = w; ring.push(v); } while (v !== start && next.has(v) && guard++ < 5e6);
        if (ring.length > 3) rings.push(ring.map(id => [id % VW, (id / VW) | 0]));
      }
    }
    out.set(L, rings);
  }
  // simplify + classify. Shared borders must come out identical in both neighbours (the app merges a basin with its
  // upstream basins by cancelling shared edges), so each ring is cut at junctions (where 3+ regions meet, or a
  // diagonal pinch) and every arc between two junctions is simplified in one canonical direction.
  const labAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? -1 : lab[y * W + x];
  const junction = ([x, y]) => {
    const a = labAt(x - 1, y - 1), b = labAt(x, y - 1), c = labAt(x - 1, y), d = labAt(x, y);
    const n = new Set([a, b, c, d]).size;
    return n >= 3 || (n === 2 && a === d && b === c);
  };
  const vid = ([x, y]) => y * VW + x;
  const arcDP = arc => {
    const rev = vid(arc[0]) > vid(arc[arc.length - 1]) || (vid(arc[0]) === vid(arc[arc.length - 1]) && vid(arc[1]) > vid(arc[arc.length - 2]));
    const a = rev ? arc.slice().reverse() : arc, sArc = dp(a, 0.9);
    return rev ? sArc.reverse() : sArc;
  };
  const simplifyRing = r => {   // r closed (first == last)
    const n = r.length - 1;
    let js = []; for (let i = 0; i < n; i++) if (junction(r[i])) js.push(i);
    if (js.length < 2) {   // a ring touching at most one junction: cut it at its smallest and largest vertex ids
      let lo = 0, hi = 0; for (let i = 0; i < n; i++) { if (vid(r[i]) < vid(r[lo])) lo = i; if (vid(r[i]) > vid(r[hi])) hi = i; }
      js = [...new Set([...js, lo, hi])].sort((a, b) => a - b);
      if (js.length < 2) return dp(r, 0.9);
    }
    const outR = [];
    for (let k = 0; k < js.length; k++) {
      const i0 = js[k], i1 = k + 1 < js.length ? js[k + 1] : js[0] + n;
      const arc = []; for (let i = i0; i <= i1; i++) arc.push(r[i % n]);
      const sa = arcDP(arc); outR.push(...sa.slice(0, -1));
    }
    outR.push(outR[0]);
    return outR;
  };
  const res = new Map();
  for (const [L, rings] of out) {
    const polys = [], holes = [];
    for (const r of rings) {
      const A = area(r);
      if (Math.abs(A) < minCells) continue;
      const s = simplifyRing(r);
      if (s.length < 4) continue;
      (A > 0 ? polys : holes).push(s);
    }
    if (!polys.length) continue;
    const P = polys.map(p => [p]);
    for (const h of holes) { const t = P.find(p => pip(h[0], p[0])); if (t) t.push(h); }
    res.set(L, P);
  }
  return res;
}
function area(r) { let s = 0; for (let i = 0; i < r.length - 1; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return s / 2; }
function dropCollinear(r) {
  const o = [r[0]];
  for (let i = 1; i < r.length - 1; i++) { const a = o[o.length - 1], b = r[i], c = r[i + 1]; if ((b[0] - a[0]) * (c[1] - b[1]) !== (b[1] - a[1]) * (c[0] - b[0])) o.push(b); }
  o.push(r[r.length - 1]); return o;
}
function dp(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / L));
      const d = Math.hypot(pts[i][0] - ax - t * dx, pts[i][1] - ay - t * dy); if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function pip(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const toLL = ([x, y]) => [+lonOf(x).toFixed(5), +latOf(y).toFixed(5)];

// label point: inside cell of the region farthest from its boundary (coarse) – use the region's
// cell with the largest flow accumulation that is not the outlet area: simpler, take centroid of cells if inside
function labelPoints(lab) {
  const sx = new Map(), sy = new Map(), n = new Map();
  for (let i = 0; i < N; i += 3) { const L = lab[i]; if (!L) continue; sx.set(L, (sx.get(L) || 0) + i % W); sy.set(L, (sy.get(L) || 0) + ((i / W) | 0)); n.set(L, (n.get(L) || 0) + 1); }
  const pts = new Map();
  for (const [L, c] of n) {
    let x = Math.round(sx.get(L) / c), y = Math.round(sy.get(L) / c);
    if (lab[y * W + x] !== L) { // centroid outside: nearest cell of the region on a spiral
      outer: for (let r = 1; r < 400; r++) for (let dy = -r; dy <= r; dy++) for (const dx of [-r, r]) {
        const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && lab[yy * W + xx] === L) { x = xx; y = yy; break outer; }
      }
    }
    pts.set(L, toLL([x + 0.5, y + 0.5]));
  }
  return pts;
}

function regionArea(lab) { const a = new Map(); for (let i = 0; i < N; i++) { const L = lab[i]; if (L) a.set(L, (a.get(L) || 0) + cellKm2[(i / W) | 0]); } return a; }

function writeLayer(lab, key, minKm2) {
  const polys = polygonize(lab, 6), areas = regionArea(lab), lbl = labelPoints(lab);
  // streams in each region (by majority of their snapped cells)
  const members = new Map();
  for (const s of S) {
    const cnt = new Map(); for (const c of s.cells) { const L = lab[c]; if (L) cnt.set(L, (cnt.get(L) || 0) + 1); }
    let best = 0, bn = 0; for (const [L, k] of cnt) if (k > bn) { bn = k; best = L; }
    if (best) { if (!members.has(best)) members.set(best, []); members.get(best).push([s.name, +s.km.toFixed(1)]); }
  }
  const feats = [], labels = [];
  for (const [L, P] of polys) {
    const s = S[L - 1], a = areas.get(L) || 0;
    if (a < minKm2) continue;
    const list = (members.get(L) || []).sort((x, y) => y[1] - x[1]).slice(0, 150);
    const parent = s.parent ? S[s.parent - 1].name : "";
    const props = { id: L, name: s.name, en: s.en, ar: s.ar, area: +a.toFixed(1), up: +s.upKm2.toFixed(1), dest: s.dest, parent, pid: s.parent, streams: list };
    feats.push({ type: "Feature", properties: props,
      geometry: P.length === 1 ? { type: "Polygon", coordinates: P[0].map(r => r.map(toLL)) } : { type: "MultiPolygon", coordinates: P.map(p => p.map(r => r.map(toLL))) } });
    labels.push({ type: "Feature", properties: { id: L, name: s.name, area: +a.toFixed(1) }, geometry: { type: "Point", coordinates: lbl.get(L) } });
  }
  const js = (name, obj) => fs.writeFileSync(path.join(outDir, name + ".js"), `(window.HF_DATA=window.HF_DATA||{})["${name}"]=` + JSON.stringify(obj) + ";\n");
  js(key, { type: "FeatureCollection", features: feats });
  js(key + "_labels", { type: "FeatureCollection", features: labels });
  log(key, feats.length, "basins");
  return feats;
}

const main = writeLayer(labMain, "basins_main", 1);
writeLayer(labSub, "basins_sub", 0.5);

// quick report
for (const n of ["נחל קדרון", "נחל אוג", "ואדי מזין", "נחל דרגה", "נחל ערוגות", "נחל שורק", "נחל הבשור", "נהר הירדן", "נחל צין"]) {
  const f = main.find(f => f.properties.name === n);
  const s = S.find(s => s.name === n);
  console.log(n.padEnd(12), f ? `MAIN ${f.properties.area} km² → ${f.properties.dest}` : `tributary of ${s?.parent ? S[s.parent - 1].name : "?"} (up ${s?.upKm2?.toFixed(0)} km²)`);
}
