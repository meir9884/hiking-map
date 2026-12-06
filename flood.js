// Flood risk for the next 3 days, per ~3 km section of every larger stream.
// For each section we know the area that drains into it (tools/flood.mjs, from the elevation model) split over the
// ~0.1° forecast points. Rain above what the ground soaks up becomes runoff: arid ground (Negev, Judean desert,
// Arava) sheds water from a few mm, Mediterranean soil takes much more. Runoff volume over the whole catchment
// above a section gives its level; three weather models give the confidence.
// A rough estimate from rain forecasts, not an official flood forecast.
(() => {
  const { map, getJSON, $, mobile, hebDate, snapMap, datePill, loadData, closeCard, toggleLayers } = window.HF;
  const MODELS = [["ecmwf_ifs025", "ECMWF"], ["icon_seamless", "ICON"], ["gfs_seamless", "GFS"]];
  const DAYS_N = 3;
  const LV = [   // runoff volume (km² × mm = 1000 m³) at which each level starts
    { q: 15, t: "זרימה אפשרית", c: "#e9b308" },
    { q: 80, t: "שיטפון סביר", c: "#f07c00" },
    { q: 400, t: "שיטפון חזק", c: "#d62828" },
  ];
  // a level needs both volume and depth: a huge basin with a thin film of runoff is not a flood
  const DEP = [0.2, 1, 4];   // mm of runoff averaged over the whole upstream catchment
  const lvlOf = (q, dep = 99) => Math.min(q >= LV[2].q ? 3 : q >= LV[1].q ? 2 : q >= LV[0].q ? 1 : 0, dep >= DEP[2] ? 3 : dep >= DEP[1] ? 2 : dep >= DEP[0] ? 1 : 0);
  // perennial rivers and streams outside Israel are not what this layer is about
  const abroad = line => { const [lo, la] = line[line.length >> 1]; return (la > 31 && la < 32.7 && lo > 35.58) || lo > 35.9 || la > 33.12 + (lo - 35.1) * 0.4; };   // east of the Jordan (south of the Kinneret; the Golan stays), north of the Lebanese border
  const SKIP = r => !/[\u05d0-\u05ea]/.test(r.n) || /^נהר (הירדן|הירמוך)/.test(r.n) || abroad(r.line) || r.up > 5000;   // only the Jordan system drains more than that
  const PART = ["", "החלק העליון", "החלק האמצעי", "החלק התחתון"];
  const dayTxt = i => ["היום", "מחר", "מחרתיים"][i];
  // how much rain a day the ground takes before water runs (mm)
  const soak = (lat, lon) => lat < 31.15 || (lon > 35.22 && lat < 31.95) || (lon > 35.45 && lat < 32.5) ? 6 : lat < 31.6 ? 14 : 28;

  let data = null, grid = null, res = null, busy = null;
  const F = { on: false };

  async function loadGrid() {
    if (grid) return grid;
    const g = await (await fetch("data/wxgrid.json")).json();
    g.pts = g.idx.map(k => [+(g.lat0 + Math.floor(k / g.nx) * g.step).toFixed(2), +(g.lon0 + (k % g.nx) * g.step).toFixed(2)]);
    g.T = g.pts.map(([la, lo]) => soak(la, lo));
    return (grid = g);
  }
  async function forecast(g) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${g.pts.map(p => p[0]).join(",")}&longitude=${g.pts.map(p => p[1]).join(",")}&daily=precipitation_sum&models=${MODELS.map(m => m[0]).join(",")}&timezone=Asia%2FJerusalem&forecast_days=${DAYS_N}`;
    const r = await getJSON(url, "hf_flood_fc", 2 * 3600e3);
    const arr = Array.isArray(r.j) ? r.j : [r.j];
    // rain[m][d][n]
    return { t: r.t, stale: r.stale, time: arr[0].daily.time, rain: MODELS.map(([id]) => Array.from({ length: DAYS_N }, (_, d) => arr.map(a => a.daily[`precipitation_sum_${id}`]?.[d] ?? null))) };
  }

  async function compute() {
    const [D, g] = await Promise.all([loadData("flood"), loadGrid()]);
    data = D;
    const fc = await forecast(g);
    const M = MODELS.length;
    // runoff of one set of weights for model m, day d
    const ex = (w, m, d) => { let q = 0; for (const [n, a] of w) { const r = fc.rain[m][d][n]; if (r != null && r > g.T[n]) q += a * (r - g.T[n]); } return q; };
    const rainAvg = (w, m, d) => { let s = 0, a0 = 0; for (const [n, a] of w) { const r = fc.rain[m][d][n]; if (r != null) { s += a * r; a0 += a; } } return [s, a0]; };
    const memo = new Map();
    const unitQ = L => {   // [m][d] → [runoff, rain·area, area] of a region and everything upstream of it
      if (memo.has(L)) return memo.get(L);
      const u = D.units[L], out = Array.from({ length: M }, () => Array.from({ length: DAYS_N }, () => [0, 0, 0]));
      memo.set(L, out);
      if (!u) return out;
      for (let m = 0; m < M; m++) for (let d = 0; d < DAYS_N; d++) { const [s, a] = rainAvg(u[1], m, d); out[m][d][0] += ex(u[1], m, d); out[m][d][1] += s; out[m][d][2] += a; }
      for (const ch of u[0]) { const c = unitQ(ch); for (let m = 0; m < M; m++) for (let d = 0; d < DAYS_N; d++) for (let k = 0; k < 3; k++) out[m][d][k] += c[m][d][k]; }
      return out;
    };
    const reaches = D.reaches.map((r, i) => {
      const q = Array.from({ length: M }, () => Array(DAYS_N).fill(0)), lv = Array.from({ length: M }, () => Array(DAYS_N).fill(0)), rain = Array.from({ length: M }, () => Array(DAYS_N).fill(0));
      for (let m = 0; m < M; m++) for (let d = 0; d < DAYS_N; d++) {
        const [s, a] = rainAvg(r.w, m, d); let Q = ex(r.w, m, d), S = s, A = a;
        for (const ch of r.ch) { const c = unitQ(ch)[m][d]; Q += c[0]; S += c[1]; A += c[2]; }
        q[m][d] = Q; rain[m][d] = A > 0 ? S / A : 0; lv[m][d] = SKIP(r) ? 0 : lvlOf(Q, A > 0 ? Q / A : 0);
      }
      // per day: the middle model sets the level; how many models reach "possible" is the confidence
      const days = Array.from({ length: DAYS_N }, (_, d) => {
        const ls = lv.map(x => x[d]).sort((a, b) => a - b), mid = (a => a.sort((x, y) => x - y)[Math.floor(M / 2)]);
        return { lvl: ls[Math.floor(M / 2)], any: ls[M - 1], agree: ls.filter(x => x >= 1).length, q: mid(q.map(x => x[d])), mm: mid(rain.map(x => x[d])) };
      });
      let best = 0; for (let d = 1; d < DAYS_N; d++) if (days[d].lvl > days[best].lvl || (days[d].lvl === days[best].lvl && days[d].q > days[best].q)) best = d;
      const top = days[best];
      return { i, r, days, best, lvl: top.lvl, weak: top.lvl === 0 && days.some(x => x.any >= 1), agree: top.agree };
    });
    res = { fc, reaches, when: hebDate() };
    return res;
  }

  // ---------- map ----------
  function draw() {
    const feats = res.reaches.filter(x => x.lvl >= 1 || x.weak).map(x => ({ type: "Feature", properties: { l: x.lvl || 0.5, s: x.r.n, i: x.i },
      geometry: { type: "LineString", coordinates: x.r.line } }));
    const fc = { type: "FeatureCollection", features: feats };
    dim(true);
    if (map.getSource("flood")) map.getSource("flood").setData(fc);
    else {
      map.addSource("flood", { type: "geojson", data: fc });
      const before = map.getStyle().layers.find(l => l.type === "symbol")?.id;
      map.addLayer({ id: "flood-glow", type: "line", source: "flood", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#fff", "line-opacity": 0.85, "line-width": ["interpolate", ["linear"], ["zoom"], 6, ["+", 3, ["*", 1.6, ["get", "l"]]], 13, ["*", 4.5, ["+", 1.5, ["get", "l"]]]] } }, before);
      map.addLayer({ id: "flood-line", type: "line", source: "flood", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["step", ["get", "l"], "#f3d36b", 1, LV[0].c, 2, LV[1].c, 3, LV[2].c],
          "line-dasharray": ["case", ["<", ["get", "l"], 1], ["literal", [1.5, 1.5]], ["literal", [1, 0]]],
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, ["+", 1.4, ["get", "l"]], 13, ["*", 2.6, ["+", 1, ["get", "l"]]]] } }, before);
    }
  }
  // while the layer is on, the ordinary streams step back so the coloured ones read at a glance
  const DIM = { "streams-line": 0.3, "trails-line": 0.45, "trails-casing": 0.25 };
  let dimmed = null;
  function dim(on) {
    if (on && !dimmed) { dimmed = {}; for (const [id, o] of Object.entries(DIM)) if (map.getLayer(id)) { dimmed[id] = map.getPaintProperty(id, "line-opacity"); map.setPaintProperty(id, "line-opacity", o); } }
    else if (!on && dimmed) { for (const [id, o] of Object.entries(dimmed)) if (map.getLayer(id)) map.setPaintProperty(id, "line-opacity", o ?? 1); dimmed = null; }
  }
  function hide() { dim(false); for (const id of ["flood-line", "flood-glow"]) if (map.getLayer(id)) map.removeLayer(id); if (map.getSource("flood")) map.removeSource("flood"); }

  // ---------- summary per stream: which part, which day, how sure ----------
  function summary() {
    const by = new Map();
    for (const x of res.reaches) if (x.lvl >= 1 || x.weak) { if (!by.has(x.r.s)) by.set(x.r.s, []); by.get(x.r.s).push(x); }
    const out = [];
    for (const xs of by.values()) {
      const lvl = Math.max(...xs.map(x => x.lvl)), top = xs.filter(x => x.lvl === lvl);
      const parts = [...new Set(top.map(x => x.r.pos))].sort();
      const all = res.reaches.filter(x => x.r.s === xs[0].r.s), whole = top.length >= all.length * 0.8;
      const first = top[0], af = first.r.af && first.r.pos > 1 ? `, מתחת למפגש עם ${first.r.af}` : "";
      const where = whole ? "לכל האורך" : parts.length === 1 ? PART[parts[0]] + af : `${PART[parts[0]]} עד ${PART[parts[parts.length - 1]]}`.replace("החלק ", "מהחלק ").replace(" עד החלק ", " עד ");
      const best = top.reduce((a, b) => (b.days[b.best].q > a.days[a.best].q ? b : a));
      const day = Math.min(...top.map(x => x.best));
      const bb = [180, 90, -180, -90]; for (const x of top) for (const [lo, la] of x.r.line) { bb[0] = Math.min(bb[0], lo); bb[1] = Math.min(bb[1], la); bb[2] = Math.max(bb[2], lo); bb[3] = Math.max(bb[3], la); }
      out.push({ name: xs[0].r.n, lvl, weak: lvl === 0, where, day, agree: best.agree, mm: best.days[best.best].mm, up: Math.max(...top.map(x => x.r.up)), bb, q: best.days[best.best].q });
    }
    return out.sort((a, b) => b.lvl - a.lvl || b.q - a.q);
  }
  const conf = a => a >= 3 ? "כל 3 המודלים" : a === 2 ? "2 מתוך 3 מודלים" : a === 1 ? "מודל אחד מתוך 3" : "אף מודל לא מגיע לסף";

  // ---------- panel ----------
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  let panel = null;
  function ensurePanel() {
    if (panel) return panel;
    panel = el("aside", "card glass fl-panel"); panel.id = "flood-panel"; panel.dataset.sheet = "full";
    document.body.append(panel);
    return panel;
  }
  function renderPanel(list) {
    const p = ensurePanel(); p.replaceChildren();
    const hd = el("header");
    const close = el("button", "close"); close.setAttribute("aria-label", "סגירה"); close.innerHTML = '<svg viewBox="0 0 14 14" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 2l10 10M12 2 2 12"/></svg>';
    close.onclick = () => { $("flood").checked = false; $("flood").dispatchEvent(new Event("change")); };
    hd.append(el("div", "kind", "סיכון לשיטפונות · 3 ימים"), el("h2", "", list.filter(x => !x.weak).length ? `${list.filter(x => !x.weak).length} נחלים עלולים לזרום` : "אין סיכון משמעותי"), el("div", "fl-date", res.when), close);
    const lg = el("div", "fl-legend");
    for (const v of LV) { const s = el("span"); const i = el("i"); i.style.background = v.c; s.append(i, v.t); lg.append(s); }
    const w = el("span"); const iw = el("i", "weak"); w.append(iw, "מודל אחד בלבד"); lg.append(w);
    hd.append(lg);
    const sh = el("button", "chip fl-share"); sh.innerHTML = '<svg class="ti" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 12.5V3m0 0L6.6 6.4M10 3l3.4 3.4M6 9H5a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 5 17h10a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 15 9h-1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>שיתוף</span>';
    sh.onclick = () => share(sh, list);
    hd.append(sh);
    p.append(hd);
    const ul = el("ul", "fl-list");
    if (!list.length) ul.append(el("li", "fl-none", "לפי שלושת המודלים לא צפוי גשם שיגרום לזרימה בנחלים ב-3 הימים הקרובים."));
    for (const x of list.slice(0, 40)) {
      const li = el("li"), b = el("button");
      const dot = el("i", x.weak ? "weak" : ""); if (!x.weak) dot.style.background = LV[x.lvl - 1].c;
      const tx = el("span", "fl-tx");
      tx.append(el("b", "", x.name), el("small", "", `${x.weak ? "זרימה אפשרית לפי מודל אחד" : LV[x.lvl - 1].t} · ${x.where} · ${dayTxt(x.day)}`),
        el("small", "fl-conf", `${conf(x.agree)} · כ-${Math.round(x.mm)} מ״מ במעלה האגן (${Math.round(x.up)} קמ״ר)`));
      b.append(dot, tx);
      b.onclick = () => { map.fitBounds([[x.bb[0], x.bb[1]], [x.bb[2], x.bb[3]]], { padding: innerWidth > 640 ? { top: 80, bottom: 40, left: 40, right: 380 } : { top: 80, bottom: innerHeight * 0.55, left: 30, right: 30 }, maxZoom: 12, duration: 700 }); };
      li.append(b); ul.append(li);
    }
    p.append(ul);
    const src = el("div", "fl-src", `הערכה גסה לפי תחזית הגשם של ${MODELS.map(m => m[1]).join(", ")} (Open-Meteo) והשטח שמתנקז לכל קטע. זו לא תחזית שיטפונות רשמית: בדקו התרעות של השירות המטאורולוגי ורשות הטבע והגנים לפני יציאה.`);
    if (res.fc.stale) src.prepend(el("b", "", "אין רשת, מוצגת תחזית שמורה. "));
    p.append(src);
    p.classList.add("open");
  }

  // ---------- share picture ----------
  async function share(btn, list) {
    const lbl = btn.querySelector("span"), old = lbl.textContent; lbl.textContent = "מכין תמונה…"; btn.disabled = true;
    try {
      await document.fonts?.ready;
      const all = list.filter(x => !x.weak), rows = all.slice(0, 10), weak = list.filter(x => x.weak).length;
      // frame the flagged streams in the part of the map this panel leaves open, take the picture, then put the view back
      const mc0 = map.getCanvas().getBoundingClientRect(), pr0 = panel.getBoundingClientRect(), view = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
      if (all.length) {
        const bb = all.reduce((b, x) => [Math.min(b[0], x.bb[0]), Math.min(b[1], x.bb[1]), Math.max(b[2], x.bb[2]), Math.max(b[3], x.bb[3])], [180, 90, -180, -90]);
        const pad = mobile.matches ? { top: 40, bottom: Math.max(40, mc0.bottom - pr0.top + 30), left: 30, right: 30 } : { top: 50, bottom: 50, left: 50, right: Math.max(50, mc0.right - pr0.left + 40) };
        map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: pad, duration: 0, maxZoom: 11, bearing: 0, pitch: 0 });
        await new Promise(r => { map.once("idle", r); setTimeout(r, 4000); });
      }
      const shot = await snapMap();
      map.jumpTo(view);
      const W = 1080, MH = 940, PAD = 64, R = W - PAD, FONT = '"Heebo", system-ui, sans-serif';
      const H = MH + 330 + Math.max(1, rows.length) * 104 + 250;
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      const ctx = c.getContext("2d"), setF = (s, w) => ctx.font = `${w} ${s}px ${FONT}`;
      ctx.fillStyle = "#fbfaf6"; ctx.fillRect(0, 0, W, H);
      if (shot) {   // the map part not covered by this panel
        const a = W / MH, mc = map.getCanvas(), k0 = shot.width / mc.clientWidth, pr = panel.getBoundingClientRect(), mr = mc.getBoundingClientRect();
        let vx1 = mc.clientWidth, vy1 = mc.clientHeight;
        if (mobile.matches) vy1 = Math.max(vy1 * 0.35, pr.top - mr.top); else vx1 = Math.max(vx1 * 0.4, pr.left - mr.left);
        let sw = Math.min(Math.max(vx1, vy1 * a) * k0, shot.width, shot.height * a); const sh = sw / a;
        const sx = Math.min(Math.max(0, vx1 / 2 * k0 - sw / 2), shot.width - sw), sy = Math.min(Math.max(0, vy1 / 2 * k0 - sh / 2), shot.height - sh);
        ctx.drawImage(shot, sx, sy, sw, sh, 0, 0, W, MH);
        const gr = ctx.createLinearGradient(0, MH - 60, 0, MH); gr.addColorStop(0, "rgba(251,250,246,0)"); gr.addColorStop(1, "#fbfaf6"); ctx.fillStyle = gr; ctx.fillRect(0, MH - 60, W, 60);
      }
      ctx.direction = "rtl"; ctx.textAlign = "right";
      let y = MH + 50;
      setF(30, 700); ctx.fillStyle = "#b45309"; ctx.fillText("סיכון לשיטפונות · 3 ימים", R, y);
      datePill(ctx, res.when, PAD, y, FONT);
      y += 70; setF(56, 800); ctx.fillStyle = "#1d1d1f"; ctx.fillText(all.length ? `${all.length} נחלים עלולים לזרום` : "אין סיכון משמעותי לשיטפונות", R, y);
      // legend
      y += 52; let lx = R; setF(24, 500);
      for (const v of LV) { ctx.fillStyle = v.c; ctx.beginPath(); ctx.arc(lx - 10, y - 8, 10, 0, 7); ctx.fill(); ctx.fillStyle = "#55555c"; ctx.fillText(v.t, lx - 28, y); lx -= 28 + ctx.measureText(v.t).width + 36; }
      y += 30;
      for (const x of rows) {
        y += 20; ctx.strokeStyle = "#ebe7dc"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(R, y); ctx.stroke();
        y += 44; ctx.fillStyle = LV[x.lvl - 1].c; ctx.beginPath(); ctx.arc(R - 12, y - 11, 12, 0, 7); ctx.fill();
        setF(34, 700); ctx.fillStyle = "#1d1d1f"; ctx.fillText(x.name, R - 38, y);
        setF(28, 600); ctx.fillStyle = LV[x.lvl - 1].c; ctx.textAlign = "left"; ctx.fillText(dayTxt(x.day), PAD, y); ctx.textAlign = "right";
        y += 40; setF(26, 400); ctx.fillStyle = "#55555c";
        let t = `${LV[x.lvl - 1].t} · ${x.where} · ${conf(x.agree)}`; while (ctx.measureText(t).width > W - 2 * PAD - 38 && t.length > 10) t = t.slice(0, -2);
        ctx.fillText(t, R - 38, y);
      }
      if (!rows.length) { y += 60; setF(28, 400); ctx.fillStyle = "#55555c"; ctx.fillText("לפי שלושת המודלים לא צפויה זרימה בנחלים ב-3 הימים הקרובים.", R, y); }
      if (all.length > rows.length) { y += 56; setF(24, 500); ctx.fillStyle = "#55555c"; ctx.fillText(`ועוד ${all.length - rows.length} נחלים ברשימה המלאה במפה.`, R, y); }
      if (weak) { y += all.length > rows.length ? 40 : 56; setF(24, 400); ctx.fillStyle = "#8a8a90"; ctx.fillText(`ועוד ${weak} נחלים שרק מודל אחד צופה בהם זרימה.`, R, y); }
      y += 56; setF(22, 400); ctx.fillStyle = "#8a8a90"; ctx.fillText("הערכה לפי תחזית גשם (3 מודלים) והשטח שמתנקז לכל קטע. לא תחזית רשמית: בדקו התרעות לפני יציאה.", R, y);
      y += 34; ctx.strokeStyle = "#e6e3da"; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(R, y); ctx.stroke();
      y += 44; setF(28, 700); ctx.fillStyle = "#1d1d1f"; ctx.fillText("מפת שטח ואגני ניקוז", R, y);
      setF(26, 400); ctx.fillStyle = "#6b6b70"; ctx.textAlign = "left"; ctx.direction = "ltr"; ctx.fillText("meir9884.github.io/hiking-map", PAD, y);
      const out = document.createElement("canvas"); out.width = W; out.height = y + 40; out.getContext("2d").drawImage(c, 0, 0);
      const blob = await new Promise(r => out.toBlob(r, "image/jpeg", 0.9));
      const file = new File([blob], "סיכון-שיטפונות.jpg", { type: "image/jpeg" });
      const url = location.href.split("?")[0];
      const text = [`סיכון לשיטפונות · 3 ימים`, res.when, ...rows.slice(0, 8).map(x => `• ${x.name}: ${LV[x.lvl - 1].t}, ${x.where}, ${dayTxt(x.day)}`), "הערכה לפי תחזית גשם, לא תחזית רשמית.", url].join("\n");
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: "סיכון לשיטפונות", text });
      else if (navigator.share) await navigator.share({ title: "סיכון לשיטפונות", text, url });
      else {
        const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        try { await navigator.clipboard.writeText(text); } catch {}
        lbl.textContent = "התמונה נשמרה"; setTimeout(() => lbl.textContent = old, 1600); btn.disabled = false; return;
      }
    } catch (err) { if (err?.name !== "AbortError") console.warn("flood share failed", err); }
    lbl.textContent = old; btn.disabled = false;
  }

  // ---------- on / off ----------
  async function setOn(on) {
    F.on = on;
    if (!on) { hide(); panel?.classList.remove("open"); return; }
    closeCard(); toggleLayers(false);
    ensurePanel(); panel.replaceChildren(el("div", "empty", "מחשב סיכון לשיטפונות לפי תחזית הגשם…")); panel.classList.add("open");
    try {
      busy ??= compute().finally(() => { busy = null; });
      await busy;
      if (!F.on) return;
      draw(); renderPanel(summary());
    } catch (e) {
      console.warn(e);
      panel.replaceChildren(el("div", "empty", "לא הצלחתי לקבל את תחזית הגשם. בדקו חיבור לרשת ונסו שוב."));
    }
  }
  window.HFFlood = { setOn, get on() { return F.on; }, reachAt: i => res?.reaches[i] };
})();
