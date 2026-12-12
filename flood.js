// Flood risk for the next 3 days, per ~3 km section of every larger stream.
// For each section we know the area that drains into it (tools/flood.mjs, from the elevation model) split over the
// ~0.1° forecast points. Rain above what the ground soaks up becomes runoff: arid ground (Negev, Judean desert,
// Arava) sheds water from a few mm, Mediterranean soil takes much more. Runoff volume over the whole catchment
// above a section gives its level; three weather models give the confidence.
// A rough estimate from rain forecasts, not an official flood forecast.
(() => {
  const { map, getJSON, $, mobile, hebDate, snapMap, datePill, loadData, closeCard, toggleLayers } = window.HF;
  const MODELS = [["ecmwf_ifs025", "ECMWF"], ["icon_seamless", "ICON"], ["gfs_seamless", "GFS"], ["ecmwf_aifs025_single", "ECMWF AIFS"]];   // a level still needs two models
  const DAYS_N = 3, FRESH_HOURS = 6, EXPIRES_HOURS = 18, HOUR_MS = 3600e3;
  const WARNINGS = "https://ims.gov.il/he/warning";
  const ISRAEL = "Asia/Jerusalem";
  const ilDay = new Intl.DateTimeFormat("sv-SE", { timeZone: ISRAEL, year: "numeric", month: "2-digit", day: "2-digit" });
  const forecastStamp = new Intl.DateTimeFormat("he-IL", { timeZone: ISRAEL, dateStyle: "short", timeStyle: "short", hourCycle: "h23" });
  const forecastDay = new Intl.DateTimeFormat("he-IL", { timeZone: ISRAEL, weekday: "short", day: "numeric", month: "numeric" });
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
  function dayTxt(d) {
    return d ? forecastDay.format(new Date(d + "T12:00:00Z")) : "תאריך לא ידוע";
  }
  function forecastSlots(fc, now) {
    const today = ilDay.format(now);
    const wanted = Array.from({ length: DAYS_N }, (_, i) => new Date(Date.parse(today + "T12:00:00Z") + i * 24 * HOUR_MS).toISOString().slice(0, 10));
    const age = (now - fc?.t) / HOUR_MS;
    const usable = Number.isFinite(fc?.t) && age >= -0.25 && age < EXPIRES_HOURS;
    const input = Array.isArray(fc?.time) ? fc.time : [];
    return { wanted, usable, saved: Boolean(fc?.stale || age > FRESH_HOURS),
      slots: usable ? wanted.map(date => ({ date, i: input.indexOf(date) })).filter(x => x.i >= 0) : [] };
  }
  // how much rain a day the ground takes before water runs (mm)
  const soak = (lat, lon) => lat < 31.15 || (lon > 35.22 && lat < 31.95) || (lon > 35.45 && lat < 32.5) ? 6 : lat < 31.6 ? 14 : 28;

  let data = null, grid = null, res = null, busy = null, validityTimer = null;
  const F = { on: false, min: false, mode: "fc", day: null };   // mode stays "fc": flood history was removed in v47

  async function loadGrid() {
    if (grid) return grid;
    const g = await (await fetch("data/wxgrid.json")).json();
    g.pts = g.idx.map(k => [+(g.lat0 + Math.floor(k / g.nx) * g.step).toFixed(2), +(g.lon0 + (k % g.nx) * g.step).toFixed(2)]);
    g.T = g.pts.map(([la, lo]) => soak(la, lo));
    return (grid = g);
  }
  async function forecast(g) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${g.pts.map(p => p[0]).join(",")}&longitude=${g.pts.map(p => p[1]).join(",")}&daily=precipitation_sum&models=${MODELS.map(m => m[0]).join(",")}&timezone=Asia%2FJerusalem&forecast_days=${DAYS_N}`;
    // the file on wx-data first (see index.html): no quota; the service itself only when the file is old
    return window.HF.wxEither("flood", 6 * 3600e3, async () => {
      const r = await getJSON(url, "hf_flood_fc", 2 * 3600e3);
      const arr = Array.isArray(r.j) ? r.j : [r.j];
      // rain[m][d][n]
      return { t: r.t, stale: r.stale, time: arr[0].daily.time, rain: MODELS.map(([id]) => Array.from({ length: DAYS_N }, (_, d) => arr.map(a => a.daily[`precipitation_sum_${id}`]?.[d] ?? null))) };
    }, s => ({ t: s.at, stale: Date.now() - s.at > 12 * 3600e3, time: s.time, rain: s.rain }));
  }

  async function compute(fcIn, quiet, now = Date.now()) {
    const [D, g] = await Promise.all([loadData("flood"), loadGrid()]);
    data = D;
    const fc = fcIn || await forecast(g), view = forecastSlots(fc, now);
    const { wanted, slots } = view;
    const M = MODELS.length;
    // a model the saved file does not have yet (the runner adds it on its next run) is left out, not counted as missing
    const present = MODELS.map((_, m) => Array.isArray(fc.rain?.[m]) && fc.rain[m].some(d => Array.isArray(d) && d.some(Number.isFinite)));
    const expected = present.filter(Boolean).length;
    const coverage = wanted.map(() => ({ any: false, coverage: 0 }));
    // Return excess rain, rain × area, covered area, and whether any weighted cell was unavailable.
    const weights = (w, m, d) => {
      let q = 0, s = 0, area = 0, missing = false;
      for (const [n, a] of w) {
        if (!(a > 0)) continue;
        const r = fc.rain?.[m]?.[d]?.[n];
        if (!Number.isFinite(r) || r < 0) { missing = true; continue; }
        if (r > g.T[n]) q += a * (r - g.T[n]);
        s += a * r; area += a;
      }
      return { q, s, area, missing };
    };
    const merge = (base, part) => { base.q += part.q; base.s += part.s; base.area += part.area; base.missing ||= part.missing; };
    const memo = new Map();
    const unitQ = L => {
      if (memo.has(L)) return memo.get(L);
      const u = D.units[L];
      const out = Array.from({ length: M }, () => slots.map(() => ({ q: 0, s: 0, area: 0, missing: !u })));
      memo.set(L, out);
      if (!u) return out;
      for (let m = 0; m < M; m++) for (let d = 0; d < slots.length; d++) merge(out[m][d], weights(u[1], m, slots[d].i));
      for (const ch of u[0]) {
        const c = unitQ(ch);
        for (let m = 0; m < M; m++) for (let d = 0; d < slots.length; d++) merge(out[m][d], c[m][d]);
      }
      return out;
    };
    const median = a => { const v = a.slice().sort((x, y) => x - y); return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
    let eligible = 0;
    const reaches = D.reaches.map((r, i) => {
      const blank = { i, r, days: [], best: null, lvl: 0, weak: false, agree: 0 };
      if (SKIP(r)) return blank;
      eligible++;
      const days = slots.map(({ date, i: sourceIdx }, d) => {
        const available = [];
        for (let m = 0; m < M; m++) {
          if (!present[m]) continue;
          const a = weights(r.w, m, sourceIdx);
          for (const ch of r.ch) merge(a, unitQ(ch)[m][d]);
          if (!a.missing && a.area > 0) available.push({ m, q: a.q, mm: a.s / a.area, lvl: lvlOf(a.q, a.q / a.area) });
        }
        const ls = available.map(x => x.lvl).sort((a, b) => b - a);
        const hits = available.filter(x => x.lvl > 0);
        const slot = coverage[wanted.indexOf(date)];
        slot.any ||= available.length > 0;
        if (available.length === expected) slot.coverage++;
        return { date, lvl: ls[1] || 0, any: ls[0] || 0, agree: hits.length, available: available.length,
          // Label runoff/amount using models that actually showed potential; strongest category still requires two such models.
          q: hits.length ? median(hits.map(x => x.q)) : 0, mm: hits.length ? median(hits.map(x => x.mm)) : null,
          supporting: hits.length === 1 ? hits[0].m : null };
      });
      const rank = (a, b) => b.lvl - a.lvl || b.any - a.any || b.q - a.q || a.date.localeCompare(b.date);
      const best = days.filter(x => x.any > 0).sort(rank)[0] || null;
      return best ? { i, r, days, best, lvl: best.lvl, weak: best.lvl === 0, agree: best.agree } : { ...blank, days };
    });
    const coveredDays = wanted.filter((_, k) => coverage[k].any);
    const incomplete = !eligible || coverage.some(c => c.coverage !== eligible);
    const when = Number.isFinite(fc?.t) ? forecastStamp.format(fc.t) : "לא ידוע";
    const out = { fc, reaches, when, coveredDays, incomplete, usable: view.usable, saved: view.saved, day: wanted[0] };
    if (!quiet) res = out;
    return out;
  }

  // ---------- map ----------
  function draw(list) {
    const feats = (list || res.reaches.filter(x => x.lvl >= 1 || x.weak)).map(x => ({ type: "Feature", properties: { l: x.lvl || 0.5, s: x.r.n, i: x.i },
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
      const firstBest = xs.slice().sort((a, b) => b.lvl - a.lvl || b.best.any - a.best.any || b.best.q - a.best.q || a.best.date.localeCompare(b.best.date))[0];
      const pick = firstBest.best, lvl = firstBest.lvl, weak = firstBest.weak;
      // A label, extent and quantities must refer to the same forecast day, including weaker predictions that peak later.
      const match = x => x.date === pick.date && (weak ? x.lvl === 0 && x.any === pick.any : x.lvl === lvl);
      const top = xs.filter(x => x.days.some(match));
      const parts = [...new Set(top.map(x => x.r.pos))].sort();
      const all = res.reaches.filter(x => x.r.s === xs[0].r.s), whole = top.length >= all.length * 0.8;
      const first = top[0], af = first.r.af && first.r.pos > 1 ? `, מתחת למפגש עם ${first.r.af}` : "";
      const where = whole ? "לכל האורך" : parts.length === 1 ? PART[parts[0]] + af : `${PART[parts[0]]} עד ${PART[parts[parts.length - 1]]}`.replace("החלק ", "מהחלק ").replace(" עד החלק ", " עד ");
      const bb = [180, 90, -180, -90]; for (const x of top) for (const [lo, la] of x.r.line) { bb[0] = Math.min(bb[0], lo); bb[1] = Math.min(bb[1], la); bb[2] = Math.max(bb[2], lo); bb[3] = Math.max(bb[3], la); }
      out.push({ name: xs[0].r.n, lvl, weak, where, day: pick.date, agree: pick.agree, available: pick.available, model: pick.supporting,
        mm: pick.mm, up: firstBest.r.up, bb, q: pick.q });
    }
    return out.sort((a, b) => b.lvl - a.lvl || b.q - a.q);
  }
  const conf = x => x.available > 1 && x.agree === x.available
    ? `כל ${x.available} המודלים` : `${x.agree} מתוך ${x.available} מודלים זמינים`;
  const outlineTitle = (confirmed, weak, result) => !result.coveredDays.length ? "אין תחזית זמינה לחישוב"
    : confirmed ? `${confirmed} נחלים עם פוטנציאל זרימה`
    : weak ? "יש סימן לזרימה במודל יחיד"
    : result.incomplete ? "הנתונים חלקיים; אי אפשר לשלול סיכון"
    : "החישוב לא הצביע על פוטנציאל זרימה";
  function warningNote() {
    const note = el("div", "fl-sub", "זו הערכת מודלים, לא התרעה רשמית. ");
    const link = el("a", "", "אזהרות עדכניות של השמ״ט ↗");
    link.href = WARNINGS; link.target = "_blank"; link.rel = "noopener noreferrer";
    note.append(link);
    return note;
  }

  // ---------- panel ----------
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  let panel = null;
  function ensurePanel() {
    if (panel) return panel;
    panel = el("aside", "card glass fl-panel"); panel.id = "flood-panel"; panel.dataset.sheet = "half";
    // phones: drag the sheet up to see the whole list, down to shrink / hide it (the lines stay on the map)
    window.HF?.sheetDrag?.(panel, { get: () => panel.dataset.sheet || "half", set: n => { panel.dataset.sheet = n; }, scroller: () => body,
      dismiss: () => { minimize(); window.HF?.syncQuick?.(); },
      stops: () => ({ half: innerHeight * .46, full: innerHeight - 70 - window.HF.safeInset().top - window.HF.safeInset().bottom }) });
    // the title and the tabs stay put and only the list under them scrolls, so nothing ever runs behind the header and it needs no solid colour of its own.
    // every render appends straight to the panel; whatever is not the header is moved into the scrolling part right after.
    const body = el("div", "fl-scroll");
    new MutationObserver(() => {
      const kids = [...panel.children], fresh = !kids.includes(body);
      const rest = kids.filter(k => k !== body && !k.classList.contains("fl-top"));
      if (fresh) { body.replaceChildren(...rest); panel.append(body); body.scrollTop = 0; }
      else if (rest.length) body.append(...rest);
    }).observe(panel, { childList: true });
    document.body.append(panel);
    return panel;
  }
  function tabs() {
    // v48: the same header as the weather window: title, power (off), X, then the tabs of the "תחזית" chip
    const t = el("div", "seg tabs fl-tabs");
    for (const [v, txt] of [["models", "תחזית מודלים"], ["flood", "שיטפונות"]]) {
      const b = el("button", "", txt); b.type = "button"; b.setAttribute("aria-pressed", String(v === "flood"));
      if (v === "models") b.onclick = () => { window.HF.inheritSheet = panel.dataset.sheet; window.HFWeather?.open("fc"); window.HF?.syncQuick?.(); };
      t.append(b);
    }
    // X = hide the window only; the risk lines stay on the map until the "תחזית" chip is tapped
    const x = el("button", "close"); x.type = "button"; x.style.position = "static"; x.setAttribute("aria-label", "הסתרת החלון (השכבה נשארת)");
    x.innerHTML = '<svg viewBox="0 0 14 14" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="width:14px;height:14px"><path d="M2 2l10 10M12 2 2 12"/></svg>';
    x.onclick = () => { minimize(); window.HF?.syncQuick?.(); };
    const off = el("button", "off-btn"); off.type = "button"; off.title = "כיבוי – הורדה מהמפה"; off.setAttribute("aria-label", "כיבוי (הורדה מהמפה)");
    off.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 3.5v8"/><path d="M6.6 7.2a7.5 7.5 0 1 0 10.8 0"/></svg>';
    off.onclick = () => { $("flood").checked = false; $("flood").dispatchEvent(new Event("change")); window.HF?.syncQuick?.(); };
    const title = el("div", "", "תחזית"); title.style.cssText = "flex:1;font-size:19px;font-weight:700";
    const head = el("div", "tp-h"); head.append(title, off, x);
    const grab = el("button", "grab"); grab.type = "button"; grab.setAttribute("aria-label", "הגדלה / הקטנה");
    grab.onclick = () => { panel.dataset.sheet = panel.dataset.sheet === "full" ? "half" : "full"; };
    const top = el("div", "fl-top"); top.append(grab, head, t);
    return top;
  }
  function renderPanel(list) {
    const p = ensurePanel(); p.replaceChildren(tabs());
    const hd = el("header");
    const confirmed = list.filter(x => !x.weak).length;
    hd.append(el("div", "kind", "פוטנציאל זרימה"), el("h2", "", outlineTitle(confirmed, list.length - confirmed, res)), warningNote());
    if (res.usable) hd.append(el("div", "fl-date", `${res.saved ? "תחזית שמורה מ־" : "נתוני תחזית מ־"}${res.when} (שעון ישראל)`));
    if (res.coveredDays.length) hd.append(el("div", "fl-sub", `נתונים ל־${res.coveredDays.map(dayTxt).join(" · ")}`));
    if (res.coveredDays.length && res.incomplete) hd.append(el("div", "fl-sub", "הכיסוי חלקי בחלק מהאזורים או הימים. לא ניתן להסיק שהמסלול בטוח."));
    if (!res.usable) hd.append(el("div", "fl-sub", "הנתונים חסרים או ישנים מדי. ההערכה לא מוצגת."));
    const lg = el("div", "fl-legend");
    for (const v of LV) { const s = el("span"); const i = el("i"); i.style.background = v.c; s.append(i, v.t); lg.append(s); }
    const w = el("span"); const iw = el("i", "weak"); w.append(iw, "מודל אחד בלבד"); lg.append(w);
    if (list.length) hd.append(lg);
    const sh = el("button", "chip fl-share"); sh.innerHTML = '<svg class="ti" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 12.5V3m0 0L6.6 6.4M10 3l3.4 3.4M6 9H5a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 5 17h10a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 15 9h-1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>שיתוף</span>';
    sh.onclick = () => share(sh, list);
    if (res.coveredDays.length) hd.append(sh);
    p.append(hd);
    const ul = el("ul", "fl-list");
    for (const x of list.slice(0, 40)) {
      const li = el("li"), b = el("button");
      const dot = el("i", x.weak ? "weak" : ""); if (!x.weak) dot.style.background = LV[x.lvl - 1].c;
      const tx = el("span", "fl-tx");
      tx.append(el("b", "", x.name), el("small", "", `${x.weak ? `זרימה אפשרית לפי ${MODELS[x.model][1]} בלבד` : LV[x.lvl - 1].t} · ${x.where} · ${dayTxt(x.day)}`),
        el("small", "fl-conf", `${conf(x)} · כ-${Math.round(x.mm)} מ״מ במעלה האגן (${Math.round(x.up)} קמ״ר)`));
      b.append(dot, tx);
      b.onclick = () => { map.fitBounds([[x.bb[0], x.bb[1]], [x.bb[2], x.bb[3]]], { padding: HF.fitPad(), maxZoom: 12, duration: 700 }); };
      li.append(b); ul.append(li);
    }
    p.append(ul);
    const src = el("div", "fl-src", `הערכה גסה לפי תחזית הגשם של ${MODELS.map(m => m[1]).join(", ")} (Open-Meteo) והשטח שמתנקז לכל קטע. זו לא תחזית שיטפונות רשמית: בדקו התרעות של השירות המטאורולוגי ורשות הטבע והגנים לפני יציאה.`);
    p.append(src);
    if (!F.min) p.classList.add("open");
  }

  // ---------- share picture ----------
  async function share(btn, list) {
    if (await refreshIfOutdated()) return;
    const lbl = btn.querySelector("span"), old = lbl.textContent; lbl.textContent = "מכין תמונה…"; btn.disabled = true;
    try {
      await document.fonts?.ready;
      const all = list.filter(x => !x.weak), rows = list.slice(0, 10), weak = list.length - all.length;
      const caption = x => x.weak ? `זרימה אפשרית לפי ${MODELS[x.model][1]} בלבד` : LV[x.lvl - 1].t;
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
      setF(30, 700); ctx.fillStyle = "#b45309"; ctx.fillText("פוטנציאל זרימה · הערכת מודלים", R, y);
      datePill(ctx, res.when, PAD, y, FONT);
      y += 70; setF(56, 800); ctx.fillStyle = "#1d1d1f"; ctx.fillText(outlineTitle(all.length, weak, res), R, y, W - 2 * PAD);
      // legend
      y += 52; let lx = R; setF(24, 500);
      for (const v of LV) { ctx.fillStyle = v.c; ctx.beginPath(); ctx.arc(lx - 10, y - 8, 10, 0, 7); ctx.fill(); ctx.fillStyle = "#55555c"; ctx.fillText(v.t, lx - 28, y); lx -= 28 + ctx.measureText(v.t).width + 36; }
      y += 30;
      for (const x of rows) {
        y += 20; ctx.strokeStyle = "#ebe7dc"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(R, y); ctx.stroke();
        y += 44; ctx.fillStyle = (x.weak ? LV[0] : LV[x.lvl - 1]).c; ctx.beginPath(); ctx.arc(R - 12, y - 11, 12, 0, 7); ctx.fill();
        setF(34, 700); ctx.fillStyle = "#1d1d1f"; ctx.fillText(x.name, R - 38, y);
        setF(28, 600); ctx.fillStyle = (x.weak ? LV[0] : LV[x.lvl - 1]).c; ctx.textAlign = "left"; ctx.fillText(dayTxt(x.day), PAD, y); ctx.textAlign = "right";
        y += 40; setF(26, 400); ctx.fillStyle = "#55555c";
        let t = `${caption(x)} · ${x.where} · ${conf(x)}`; while (ctx.measureText(t).width > W - 2 * PAD - 38 && t.length > 10) t = t.slice(0, -2);
        ctx.fillText(t, R - 38, y);
      }
      if (list.length > rows.length) { y += 56; setF(24, 500); ctx.fillStyle = "#55555c"; ctx.fillText(`ועוד ${list.length - rows.length} נחלים ברשימה המלאה במפה.`, R, y); }
      if (res.incomplete || res.saved) { y += 40; setF(24, 400); ctx.fillStyle = "#55555c"; ctx.fillText(res.incomplete ? "הנתונים חלקיים. אין להסיק שהמסלול בטוח." : "נתוני תחזית שמורים.", R, y); }
      y += 56; setF(22, 400); ctx.fillStyle = "#8a8a90"; ctx.fillText(`הערכה לפי תחזית גשם (${MODELS.length} מודלים) והשטח שמתנקז לכל קטע. לא תחזית רשמית: בדקו התרעות לפני יציאה.`, R, y);
      y += 34; ctx.strokeStyle = "#e6e3da"; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(R, y); ctx.stroke();
      y += 44; setF(28, 700); ctx.fillStyle = "#1d1d1f"; ctx.fillText("מפת שטח ואגני ניקוז", R, y);
      setF(26, 400); ctx.fillStyle = "#6b6b70"; ctx.textAlign = "left"; ctx.direction = "ltr"; ctx.fillText("meir9884.github.io/hiking-map", PAD, y);
      const out = document.createElement("canvas"); out.width = W; out.height = y + 40; out.getContext("2d").drawImage(c, 0, 0);
      const blob = await new Promise(r => out.toBlob(r, "image/jpeg", 0.9));
      const file = new File([blob], "סיכון-שיטפונות.jpg", { type: "image/jpeg" });
      const url = location.href.split("?")[0];
      const text = ["פוטנציאל זרימה · הערכת מודלים", res.when, ...rows.slice(0, 8).map(x => `• ${x.name}: ${caption(x)}, ${x.where}, ${dayTxt(x.day)}`), res.incomplete ? "נתונים חלקיים." : "", `לא התרעה רשמית: ${WARNINGS}`, url].filter(Boolean).join("\n");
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


  // ======================================================================================
  // History (Judean desert & Negev): the same model run on the rain that really fell (data/rain, one file a month),
  // next to what the saved forecasts said (data/fcarchive) and floods that people reported (data/floods.json + this phone)
  // ======================================================================================
  const H = { days: null, busy: null, rain: new Map(), fc: new Map(), shared: null };
  const DOW = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
  const dLabel = d => { const x = new Date(d + "T12:00:00"); return `יום ${DOW[x.getDay()]} ${x.getDate()}.${x.getMonth() + 1}.${x.getFullYear()}`; };
  const addDays = (d, k) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + k); return x.toISOString().slice(0, 10); };
  const south = r => { const [lo, la] = r.line[r.line.length >> 1]; return la < 31.95 && soak(la, lo) <= 14; };   // Judean desert, Negev, Arava
  const getJ = (u, mem, k) => { if (!mem.has(k)) mem.set(k, fetch(u, { cache: "no-cache" }).then(r => r.ok ? r.json() : {}).catch(() => ({}))); return mem.get(k); };
  // reports: this phone (localStorage) + the shared list in the site
  const myRep = () => { try { return JSON.parse(localStorage.getItem("hf_flood_rep") || "{}"); } catch { return {}; } };
  const setRep = (key, v) => { const r = myRep(); if (v == null) delete r[key]; else r[key] = v; localStorage.setItem("hf_flood_rep", JSON.stringify(r)); };
  async function reports() {
    H.shared ??= fetch("data/floods.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : []).catch(() => []);
    const all = new Map();
    for (const x of await H.shared) all.set(`${x.d}|${x.s}`, { y: x.y ?? 1, note: x.note || "", shared: true });
    for (const [k, v] of Object.entries(myRep())) all.set(k, { ...(all.get(k) || {}), y: v, mine: true });
    return all;
  }

  // levels of every southern section for one day of rain (mm per grid point)
  function dayLevels(R, keep, coverage = null) {
    const g = grid, D = data, T = g.T;
    const ex = w => { let q = 0; for (const [n, a] of w) { const r = R[n]; if (r > T[n]) q += a * (r - T[n]); } return q; };
    const ra = w => { let s = 0, a0 = 0, missing = 0; for (const [n, a] of w) {
      if (coverage && !Number.isFinite(R[n])) missing += a;
      else s += a * R[n];
      a0 += a;
    } return [s, a0, missing]; };
    const memo = new Map();
    const uq = L => {
      if (memo.has(L)) return memo.get(L);
      const u = D.units[L], o = [0, 0, 0, 0]; memo.set(L, o); if (!u) return o;
      const [s, a, missing] = ra(u[1]); o[0] += ex(u[1]); o[1] += s; o[2] += a; o[3] += missing;
      for (const ch of u[0]) { const c = uq(ch); o[0] += c[0]; o[1] += c[1]; o[2] += c[2]; o[3] += c[3]; }
      return o;
    };
    const out = [];
    for (const i of keep) {
      const r = D.reaches[i]; let Q = ex(r.w), [S, A, missing] = ra(r.w);
      for (const ch of r.ch) { const c = uq(ch); Q += c[0]; S += c[1]; A += c[2]; missing += c[3]; }
      if (coverage && (missing > 1e-8 || !(A > 0))) { coverage.skipped++; continue; }
      if (coverage) coverage.known++;
      const l = lvlOf(Q, A > 0 ? Q / A : 0);
      if (l) out.push({ i, r, lvl: l, q: Q, mm: A > 0 ? S / A : 0 });
    }
    return out;
  }
  const byStream = xs => {   // one line per stream: its strongest level and where
    const m = new Map();
    for (const x of xs) { const k = x.r.s; const o = m.get(k) || { name: x.r.n, lvl: 0, q: 0, parts: new Set(), xs: [] }; o.xs.push(x); if (x.lvl > o.lvl) o.lvl = x.lvl; o.q = Math.max(o.q, x.q); o.parts.add(x.r.pos); m.set(k, o); }
    return [...m.values()].sort((a, b) => b.lvl - a.lvl || b.q - a.q);
  };

  async function histDays() {
    if (H.days) return H.days;
    const [D, g] = await Promise.all([loadData("flood"), loadGrid()]); data = D;
    const keep = D.reaches.map((r, i) => i).filter(i => !SKIP(D.reaches[i]) && south(D.reaches[i]));
    const aridPts = g.pts.map((p, n) => n).filter(n => g.T[n] <= 14 && g.pts[n][0] < 31.95);
    const idx = await getJ("data/rain/index.json", H.rain, "index");
    const days = [];
    for (const m of (idx.months || []).slice().reverse()) {
      const mon = await getJ(`data/rain/${m}.json`, H.rain, m);
      for (const d of Object.keys(mon).sort().reverse()) {
        const R = mon[d].map(v => v / 10);
        if (!aridPts.some(n => R[n] > g.T[n])) continue;   // no point got more rain than the ground takes: nothing can flow
        const xs = dayLevels(R, keep);
        if (xs.length) days.push({ d, xs, streams: byStream(xs) });
      }
    }
    return (H.days = days);
  }
  // what the saved forecasts said for day d: issued that morning, a day before and two days before
  async function forecastFor(d) {
    const idx = await getJ("data/fcarchive/index.json", H.fc, "index");
    const out = [];
    for (let lead = 2; lead >= 0; lead--) {
      const issue = addDays(d, -lead), m = issue.slice(0, 7);
      if (!(idx.months || []).includes(m)) continue;
      const rows = (await getJ(`data/fcarchive/${m}.json`, H.fc, m))[issue];
      if (!rows) continue;
      const keep = data.reaches.map((r, i) => i).filter(i => !SKIP(data.reaches[i]) && south(data.reaches[i]));
      const per = [0, 1, 2].map(mo => new Map(dayLevels(rows[mo * 3 + lead].map(v => v / 10), keep).map(x => [x.i, x.lvl])));
      const lv = new Map();
      for (const i of keep) { const ls = per.map(p => p.get(i) || 0).sort((a, b) => a - b); if (ls[1]) lv.set(i, ls[1]); }   // middle of 3 models
      out.push({ lead, lv });
    }
    return out;   // empty: no forecast was saved for this day
  }

  async function renderHist() {
    const p = ensurePanel(); p.replaceChildren(tabs(), el("div", "empty", "מחשב את ימי הזרימה מאז נובמבר 2025…")); if (!F.min) p.classList.add("open");
    hide();
    let days;
    try { days = await (H.busy ??= histDays().finally(() => { H.busy = null; })); } catch (e) { console.warn(e); p.replaceChildren(tabs(), el("div", "empty", "לא הצלחתי לטעון את ארכיון הגשם. בדקו חיבור לרשת ונסו שוב.")); return; }
    if (!F.on || F.mode !== "hist") return;
    if (F.day) return renderDay(days.find(x => x.d === F.day));
    const rep = await reports();
    const hd = el("header");
    hd.append(el("div", "kind", "היסטוריה · מדבר יהודה והנגב"), el("h2", "", `${days.length} ימים עם זרימה צפויה לפי הגשם שירד`),
      el("div", "fl-sub", "לכל יום: אילו נחלים היו אמורים לזרום לפי הגשם שנמדד, מה אמרה התחזית מראש, ומה דווח בפועל. לחצו על יום כדי לראות אותו במפה ולדווח."));
    p.append(hd);
    const ul = el("ul", "fl-list");
    if (!days.length) ul.append(el("li", "fl-none", "אין עדיין ימים שבהם ירד מספיק גשם בדרום כדי שנחלים יזרמו."));
    for (const x of days) {
      const li = el("li"), b = el("button"), lvl = Math.max(...x.streams.map(s => s.lvl));
      const dot = el("i"); dot.style.background = LV[lvl - 1].c;
      const tx = el("span", "fl-tx");
      const reported = [...rep.entries()].filter(([k, v]) => k.startsWith(x.d + "|") && v.y);
      tx.append(el("b", "", dLabel(x.d)), el("small", "", `${x.streams.length} נחלים · ${x.streams.slice(0, 3).map(s => s.name).join(", ")}${x.streams.length > 3 ? "…" : ""}`));
      if (reported.length) tx.append(el("small", "fl-rep", `דווח שיטפון: ${reported.map(([k]) => k.split("|")[1]).join(", ")}`));
      b.append(dot, tx); b.onclick = () => { F.day = x.d; renderDay(x); };
      li.append(b); ul.append(li);
    }
    p.append(ul, el("div", "fl-src", "חישוב לפי הגשם היומי בכל נקודת רשת (ניתוח מודלים של Open-Meteo, נשמר כל לילה) והשטח שמתנקז לכל קטע נחל. ארכיון התחזיות נשמר מ-6.12.2026, כך שההשוואה לתחזית קיימת רק מהתאריך הזה."));
    myShareBtn(p);
  }

  async function renderDay(x) {
    const p = ensurePanel(); if (!x) { F.day = null; return renderHist(); }
    p.replaceChildren(tabs(), el("div", "empty", "טוען…"));
    const [fcs, rep] = await Promise.all([forecastFor(x.d), reports()]);
    if (!F.on || F.mode !== "hist" || F.day !== x.d) return;
    draw(x.xs);
    const bb = [180, 90, -180, -90]; for (const s of x.xs) for (const [lo, la] of s.r.line) { bb[0] = Math.min(bb[0], lo); bb[1] = Math.min(bb[1], la); bb[2] = Math.max(bb[2], lo); bb[3] = Math.max(bb[3], la); }
    map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: HF.fitPad(), maxZoom: 11, duration: 700 });
    p.replaceChildren(tabs());
    const hd = el("header");
    const back = el("button", "chip", "→ כל הימים"); back.onclick = () => { F.day = null; renderHist(); };
    const fcTxt = !fcs.length ? "לא נשמרה תחזית ליום הזה (הארכיון התחיל ב-6.12.2026)." :
      `תחזית שמורה: ${fcs.map(f => f.lead === 0 ? "מאותו בוקר" : f.lead === 1 ? "מיום לפני" : "מיומיים לפני").join(", ")}.`;
    hd.append(back, el("div", "kind", "היסטוריה · " + dLabel(x.d)), el("h2", "", `${x.streams.length} נחלים זרמו לפי הגשם שירד`), el("div", "fl-sub", fcTxt));
    p.append(hd);
    const ul = el("ul", "fl-list");
    for (const s of x.streams) {
      const li = el("li", "fl-day");
      const top = el("button"); const dot = el("i"); dot.style.background = LV[s.lvl - 1].c;
      const tx = el("span", "fl-tx");
      const parts = [...s.parts].sort(), where = parts.length >= 3 ? "לכל האורך" : parts.map(k => PART[k]).join(" ו");
      tx.append(el("b", "", s.name), el("small", "", `לפי הגשם שירד: ${LV[s.lvl - 1].t} · ${where}`));
      if (fcs.length) {
        const said = fcs.map(f => ({ lead: f.lead, l: Math.max(0, ...s.xs.map(z => f.lv.get(z.i) || 0)) })).filter(z => z.l);
        tx.append(el("small", said.length ? "fl-ok" : "fl-miss", said.length ? `התחזית צפתה: ${LV[said[0].l - 1].t}, ${said[0].lead === 0 ? "באותו בוקר" : said[0].lead === 1 ? "יום מראש" : "יומיים מראש"}` : "התחזית לא צפתה זרימה"));
      }
      top.append(dot, tx);
      const bb2 = [180, 90, -180, -90]; for (const z of s.xs) for (const [lo, la] of z.r.line) { bb2[0] = Math.min(bb2[0], lo); bb2[1] = Math.min(bb2[1], la); bb2[2] = Math.max(bb2[2], lo); bb2[3] = Math.max(bb2[3], la); }
      top.onclick = () => map.fitBounds([[bb2[0], bb2[1]], [bb2[2], bb2[3]]], { padding: HF.fitPad(), maxZoom: 12, duration: 700 });
      li.append(top, repRow(x.d, s.name, rep));
      ul.append(li);
    }
    // a flood the model missed
    const li = el("li", "fl-add");
    const inp = el("input"); inp.placeholder = "נחל אחר ששטף ביום הזה"; inp.setAttribute("list", "fl-names");
    const add = el("button", "chip", "הוספה"); add.type = "button";
    add.onclick = () => { const n = inp.value.trim(); if (!n) return; setRep(`${x.d}|${n}`, 1); renderDay(x); };
    li.append(inp, add); ul.append(li);
    for (const [k, v] of rep) if (k.startsWith(x.d + "|") && !x.streams.some(s => k === `${x.d}|${s.name}`)) {
      const li2 = el("li", "fl-day"); const tx = el("span", "fl-tx fl-pad"); tx.append(el("b", "", k.split("|")[1]), el("small", "fl-miss", "לא זרם לפי החישוב, אבל דווח")); li2.append(tx, repRow(x.d, k.split("|")[1], rep)); ul.append(li2);
    }
    p.append(ul);
    myShareBtn(p);
  }
  function repRow(d, name, rep) {
    const key = `${d}|${name}`, cur = rep.get(key), row = el("div", "fl-rep-row");
    row.append(el("span", "", cur?.shared && !cur.mine ? "דווח:" : "בפועל:"));
    for (const [v, t] of [[1, "היה שיטפון"], [0, "לא היה"]]) {
      const b = el("button", "chip", t); b.type = "button"; b.setAttribute("aria-pressed", String(cur?.y === v));
      b.onclick = () => { setRep(key, cur?.y === v && cur?.mine ? null : v); b.closest(".fl-panel") && (F.day ? renderDay(H.days.find(z => z.d === d)) : renderHist()); };
      row.append(b);
    }
    return row;
  }
  // send my reports (to add them to the shared list in the site)
  function myShareBtn(p) {
    const r = Object.entries(myRep()); if (!r.length) return;
    const b = el("button", "btn fl-send", `שליחת הדיווחים שלי (${r.length})`); b.type = "button";
    b.onclick = async () => {
      const text = "דיווחי שיטפונות:\n" + r.sort().map(([k, v]) => `${k.replace("|", " · ")} · ${v ? "היה שיטפון" : "לא היה"}`).join("\n");
      try { if (navigator.share) await navigator.share({ title: "דיווחי שיטפונות", text }); else { await navigator.clipboard.writeText(text); b.textContent = "הועתק, אפשר להדביק"; } } catch {}
    };
    p.append(b);
  }
  async function show() {
    if (F.mode === "hist") return renderHist();
    hide(); return setOn(true);
  }

  // ---------- on / off ----------
  async function setOn(on) {
    F.on = on; F.min = false;
    clearTimeout(validityTimer); validityTimer = null;
    if (!on) { hide(); panel?.classList.remove("open"); return; }
    closeCard(); toggleLayers(false);
    const wx = window.HFWeather; if (wx?.isOpen() && wx.tab === "fc") wx.close(); else wx?.minimize?.();   // one window / one forecast layer at a time
    if (F.mode === "hist") return renderHist();
    ensurePanel(); panel.dataset.sheet = window.HF?.inheritSheet || "half"; if (window.HF) window.HF.inheritSheet = null;
    panel.replaceChildren(tabs(), warningNote(), el("div", "empty", "מחשב פוטנציאל זרימה לפי תחזית הגשם…")); panel.classList.add("open");
    try {
      busy ??= compute().finally(() => { busy = null; });
      await busy;
      if (!F.on) return;
      if (res.coveredDays.length && res.reaches.some(x => x.lvl || x.weak)) draw(); else hide();
      renderPanel(summary());
      scheduleValidity();
    } catch (e) {
      console.warn(e);
      if (!F.on) return;
      res = null; hide();
      panel.replaceChildren(tabs(), warningNote(), el("div", "empty", e?.status === 429 ? "שירות התחזית (Open-Meteo) הגיע למכסת הבקשות היומית מהרשת הזו. הוא חוזר לעבוד מחר, ובינתיים הוא עובד ברשת אחרת, למשל סלולרית." : "לא הצלחתי לקבל את תחזית הגשם. בדקו חיבור לרשת ונסו שוב."));
    }
  }
  function scheduleValidity() {
    clearTimeout(validityTimer);
    if (F.on && res?.usable) validityTimer = setTimeout(refreshIfOutdated, 60000);
  }
  async function refreshIfOutdated() {
    if (!F.on || !res?.usable) return false;
    const now = Date.now();
    if (!forecastSlots(res.fc, now).usable || res.day !== ilDay.format(now)) {
      try {
        busy ??= compute().finally(() => { busy = null; });
        await busy;
        if (!F.on) return true;
        if (res.coveredDays.length && res.reaches.some(x => x.lvl || x.weak)) draw(); else hide();
        renderPanel(summary());
      } catch {
        if (F.on) {
          res = null; hide();
          panel?.replaceChildren(tabs(), warningNote(), el("div", "empty", "התחזית השמורה התיישנה ולא נמצאה תחזית חדשה."));
        }
      }
      scheduleValidity();
      return true;
    }
    scheduleValidity();
    return false;
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshIfOutdated(); });
  function minimize() { if (F.on) { F.min = true; panel?.classList.remove("open"); } }
  // the highest level anywhere in the next 3 days, for the dot on the "תחזית" chip. Only from the forecast file, and the
  // answer is kept until that file changes, so opening the site does not load the reaches or spend the quota each time.
  async function peek() {
    const s = await window.HF.wxStatic("flood"), now = Date.now();
    if (!s || !forecastSlots({ t: s.at, time: s.time }, now).slots.length) return 0;
    const today = ilDay.format(now), k = window.HF.store.get("hf_flood_peek");
    if (k && k.at === s.at && k.today === today) return k.lvl;
    const r = await compute({ t: s.at, time: s.time, rain: s.rain }, true, now), lvl = Math.max(0, ...r.reaches.map(x => x.lvl));
    window.HF.store.set("hf_flood_peek", { at: s.at, today, lvl }); return lvl;
  }
  // Estimated potential only; the older archive still contains a legacy multiplier.
  async function fell() {
    const [D, g] = await Promise.all([loadData("flood"), loadGrid()]); data = D;
    const j = await fetch("https://raw.githubusercontent.com/meir9884/hiking-map/radar-data/fell.json?t=" + Math.floor(Date.now() / 600e3)).then(r => { if (!r.ok) throw Error("Radar history unavailable"); return r.json(); });
    if (j.version !== 2 || !Array.isArray(j.days) || !Array.isArray(j.rain) || !Array.isArray(j.partial)) throw Error("Radar flow archive awaiting recalculation");
    const keep = D.reaches.map((r, i) => i).filter(i => !SKIP(D.reaches[i]));
    return { at: j.at, days: j.days.map((d, k) => {
      const coverage = {known:0, skipped:0};
      const rain = j.rain[k], valid = Array.isArray(rain) && rain.length === g.T.length;
      const xs = valid ? dayLevels(rain, keep, coverage) : [];
      return {d, hours:j.hours?.[k], part:j.partial[k], basis:j.basis?.[k], available:coverage.known > 0, limited:coverage.skipped > 0, xs, streams:byStream(xs)};
    }) };
  }
  window.HFFlood = { fell, LV, showList(xs) { draw(xs); }, hideList() { if (!F.on) hide(); }, peek, setOn, minimize, get on() { return F.on; }, get min() { return F.min; }, restore() { if (F.on) { window.HFWeather?.minimize?.(); closeCard(); F.min = false; ensurePanel().classList.add("open"); } }, reachAt: i => res?.reaches[i] };
})();
