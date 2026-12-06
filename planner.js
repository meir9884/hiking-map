// =====================================================================================
// Shared trip planner ("נסיעה משותפת"): who drives, who is picked up where, when each
// person leaves so everyone reaches the meeting point / trailhead on time.
// Drive times: OSRM (OpenStreetMap routing, no live traffic) + a traffic margin.
// Sharing: the whole plan travels inside the link (?trip=...). Reminders: calendar (.ics).
// =====================================================================================
(() => {
  const HF = window.HF; if (!HF) return;
  const { map, store } = HF;
  const OSRM = "https://router.project-osrm.org";
  const NOMINATIM = "https://nominatim.openstreetmap.org/search";
  const PICK_MIN = 3, MEET_MIN = 10;                       // minutes for a pickup / for regrouping at the meeting point
  const COLORS = ["#0b6bcb", "#dc2626", "#15803d", "#9333ea", "#ea580c", "#0e7490", "#be185d", "#4d7c0f"];
  const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

  // ---------------- styles ----------------
  const css = document.createElement("style");
  css.textContent = `
  .tp { position: absolute; z-index: 5; top: calc(64px + env(safe-area-inset-top)); right: 12px; width: min(400px, calc(100% - 24px)); max-height: calc(100% - 80px);
        border-radius: 16px; display: none; flex-direction: column; overflow: hidden; }
  .tp.open { display: flex; animation: pop .16s ease-out; }
  .tp.picking { display: none; }
  .tp-h { display: flex; align-items: center; gap: 8px; padding: 14px 16px 8px; }
  .tp-h input { flex: 1; min-width: 0; border: 0; background: none; font-size: 19px; font-weight: 700; outline: none; padding: 2px 0; }
  .tp-b { overflow-y: auto; padding: 0 16px 16px; }
  .tp h4 { margin: 14px 0 6px; font-size: 12px; font-weight: 600; color: var(--muted); }
  .tp .grid2 { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 8px; }
  .tp input[type=date], .tp input[type=time], .tp select, .tp .tin { width: 100%; height: 40px; border: 1px solid var(--line); border-radius: 10px; background: #fff; padding: 0 10px; font-size: 16px; }
  .tp select { font-size: 14px; }
  .pl { display: flex; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 10px; background: #fff; min-height: 40px; padding: 4px 6px 4px 10px; }
  .pl .pn { flex: 1; min-width: 0; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pl .pn.empty { color: var(--faint); }
  .pl { cursor: pointer; }
  .pl .plb { color: var(--water); font-size: 13px; font-weight: 600; padding: 0 6px; white-space: nowrap; }
  .pl button, .tp .lnk { border: 0; background: rgba(17,24,39,.06); border-radius: 8px; padding: 6px 9px; font-size: 12px; font-weight: 500; white-space: nowrap; }
  .pick { margin-top: 6px; border: 1px solid var(--line); border-radius: 12px; background: #fff; padding: 8px; }
  .pick .row1 { display: flex; gap: 6px; }
  .pick .row1 input { flex: 1; min-width: 0; height: 38px; border: 1px solid var(--line); border-radius: 9px; padding: 0 10px; font-size: 16px; }
  .pick ul { list-style: none; margin: 6px 0 0; padding: 0; max-height: 220px; overflow-y: auto; }
  .pick li button { width: 100%; border: 0; background: none; text-align: right; padding: 8px; border-radius: 8px; font-size: 14px; display: flex; justify-content: space-between; gap: 8px; }
  .pick li button:hover { background: var(--water-soft); }
  .pick li small { color: var(--muted); font-size: 11px; white-space: nowrap; }
  .pick .acts { display: flex; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
  .person { border: 1px solid var(--line); border-radius: 12px; padding: 10px; margin-bottom: 8px; background: rgba(255,255,255,.7); }
  .person .top1 { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; }
  .person .top1 input { flex: 1; min-width: 0; height: 36px; border: 1px solid var(--line); border-radius: 9px; padding: 0 10px; font-size: 16px; font-weight: 600; }
  .person .del { border: 0; background: none; color: var(--faint); font-size: 18px; width: 30px; height: 30px; }
  .person .opts { display: flex; gap: 8px; align-items: center; margin-top: 8px; flex-wrap: wrap; font-size: 13px; }
  .person .opts label { display: flex; align-items: center; gap: 6px; }
  .person .opts select { width: auto; height: 34px; }
  .chk { width: 18px; height: 18px; accent-color: var(--water); }
  .tp .primary { width: 100%; height: 46px; border: 0; border-radius: 12px; background: var(--ink); color: #fff; font-size: 15px; font-weight: 600; margin-top: 14px; }
  .tp .primary:disabled { opacity: .5; }
  .tp .ghost { width: 100%; height: 40px; border: 1px dashed rgba(17,24,39,.25); border-radius: 10px; background: none; font-size: 14px; font-weight: 500; }
  .res { margin-top: 14px; }
  .car { border-radius: 12px; padding: 10px 12px; margin-bottom: 10px; background: #fff; border: 1px solid var(--line); border-right: 5px solid var(--c); }
  .car h5 { margin: 0 0 6px; font-size: 14px; display: flex; justify-content: space-between; gap: 8px; }
  .pdot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-inline-end: 5px; vertical-align: -1px; box-shadow: 0 0 0 1.5px #fff, 0 0 0 2.5px rgba(0,0,0,.12); }
  .who .pdot { margin-inline-end: 6px; }
  .car h5 small { font-weight: 500; color: var(--muted); }
  .stop { display: grid; grid-template-columns: 3.2em minmax(0,1fr) auto; gap: 8px; align-items: baseline; padding: 4px 0; font-size: 13px; }
  .stop b { font-variant-numeric: tabular-nums; font-size: 14px; }
  .stop a { font-size: 11px; color: #0b6bcb; text-decoration: none; white-space: nowrap; }
  .stop .w { color: var(--muted); font-size: 12px; }
  .warn { background: #fff6e8; color: #8a4b00; border-radius: 10px; padding: 8px 10px; font-size: 13px; margin-bottom: 8px; line-height: 1.45; }
  .tip { background: #eef6ff; color: #1e3a8a; border-radius: 10px; padding: 8px 10px; font-size: 13px; margin-bottom: 8px; line-height: 1.45; display: flex; gap: 8px; align-items: center; justify-content: space-between; }
  .tip button { flex: none; }
  .me { border-radius: 14px; padding: 12px; background: var(--ink); color: #fff; margin: 4px 0 12px; }
  .me .big { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1; }
  .me .sub { font-size: 13px; opacity: .85; margin-top: 4px; line-height: 1.5; }
  .me .acts { display: flex; gap: 6px; margin-top: 10px; flex-wrap: wrap; }
  .me .acts a, .me .acts button { border: 0; border-radius: 999px; padding: 7px 12px; font-size: 12px; font-weight: 600; background: #fff; color: var(--ink); text-decoration: none; }
  .me .acts .waze { background: #33ccff; }
  .share { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 8px; margin-top: 10px; }
  .share button { height: 42px; border-radius: 11px; border: 1px solid var(--line); background: #fff; font-size: 13px; font-weight: 600; }
  .share .wa { background: #25d366; border-color: #25d366; color: #fff; }
  .note { font-size: 11px; color: var(--faint); margin-top: 10px; line-height: 1.5; }
  .trips li { display: flex; gap: 8px; align-items: center; }
  .trips li button.o { flex: 1; text-align: right; border: 1px solid var(--line); background: #fff; border-radius: 10px; padding: 9px 10px; font-size: 14px; }
  .trips li small { color: var(--muted); display: block; font-size: 12px; }
  .trips li + li { margin-top: 6px; }
  .who { display: flex; gap: 6px; flex-wrap: wrap; margin: 6px 0 4px; }
  .who button { border: 1px solid var(--line); background: #fff; border-radius: 999px; padding: 6px 12px; font-size: 13px; }
  .who button[aria-pressed=true] { background: var(--ink); color: #fff; border-color: var(--ink); }
  #trip-btn[aria-expanded=true] { background: var(--ink); color: #fff; }
  .tp .grab { display: none; flex: none; width: 100%; height: 20px; border: 0; background: none; position: relative; padding: 0; margin-bottom: -8px; }
  .tp .grab::after { content: ""; position: absolute; left: 50%; top: 8px; width: 40px; height: 5px; margin-left: -20px; border-radius: 99px; background: rgba(17,24,39,.22); }
  .tp .peekline { display: none; }
  @media (max-width: 640px) {
    .tp { top: auto; bottom: 0; right: 0; left: 0; width: auto; max-height: none; height: calc(100dvh - 70px - env(safe-area-inset-top)); border-radius: 18px 18px 0 0;
          padding-bottom: env(safe-area-inset-bottom); transition: height .28s cubic-bezier(.2,.8,.2,1); }
    .tp .grab { display: block; }
    .tp[data-sheet="half"] { height: 46dvh; }
    .tp[data-sheet="peek"] { height: calc(96px + env(safe-area-inset-bottom)); }
    .tp[data-sheet="peek"] .tp-b { overflow: hidden; }
    .tp[data-sheet="peek"] .peekline { display: block; font-size: 12px; color: var(--muted); padding: 0 16px; }
  }`;
  document.head.append(css);

  // ---------------- helpers ----------------
  const $ = id => document.getElementById(id);
  const h = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "class") e.className = v;
      else if (k === "style") e.style.cssText = v;
      else if (k in e && typeof v !== "string") e[k] = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
    return e;
  };
  // every participant has a colour of their own: their line on the map and their dot in the plan
  const pc = p => COLORS[Math.max(0, plan.people.findIndex(q => q.id === p.id)) % COLORS.length];
  const dot = p => h("i", { class: "pdot", style: `background:${pc(p)}` });
  const uid = () => Math.random().toString(36).slice(2, 8);
  const pad = n => String(n).padStart(2, "0");
  const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const mins = s => Math.round(s / 60);
  const durTxt = s => { const m = mins(s); return m < 60 ? `${m} דק׳` : `${Math.floor(m / 60)}:${pad(m % 60)} ש׳`; };
  const ll = p => ({ lat: p.lat, lng: p.lng });
  const todayStr = () => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const dateObj = (date, time) => { const [y, m, d] = date.split("-").map(Number), [H, M] = time.split(":").map(Number); return new Date(y, m - 1, d, H, M); };
  const dayTxt = date => { const [y, m, d] = date.split("-").map(Number); return `יום ${DAYS[new Date(y, m - 1, d).getDay()]} ${d}.${m}`; };
  const hav = (a, b) => { const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return 6371 * Math.hypot(x, y); };

  // ---------------- plan state ----------------
  const blank = () => ({ v: 1, id: uid(), title: "", date: todayStr(), time: "07:00", dest: null, meet: null, merge: true, margin: 15, tolls: false, safe: true,
    people: [{ id: uid(), name: "", from: null, car: true, seats: 4, ride: "", at: null, cont: null, drv: "" }] });
  let plan = null, result = null, me = "", view = "edit";   // view: list | edit | result

  function savePlan() {
    if (!plan) return;
    const all = store.get("hf_trips") || [];
    const i = all.findIndex(t => t.id === plan.id);
    const copy = JSON.parse(JSON.stringify(plan));
    if (i >= 0) all[i] = copy; else all.unshift(copy);
    store.set("hf_trips", all.slice(0, 30));
  }

  // ---------------- link encoding (deflate + base64url) ----------------
  async function encode(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let out = bytes;
    if (window.CompressionStream) out = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    let s = ""; for (const b of out) s += String.fromCharCode(b);
    return (window.CompressionStream ? "z" : "j") + btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  async function decode(str) {
    const kind = str[0], b64 = str.slice(1).replace(/-/g, "+").replace(/_/g, "/");
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const txt = kind === "z" ? await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text() : new TextDecoder().decode(bin);
    return JSON.parse(txt);
  }
  const linkFor = async () => `${location.origin}${location.pathname}?trip=${await encode(plan)}`;
  setTimeout(() => { api.link = linkFor; api.ics = pid => result && ics(result, pid); });

  // ---------------- place picker (meeting points, map POIs, addresses, map tap, GPS) ----------------
  // the map's own search index (streams, trails, meeting points, POIs) turned into points you can drive to
  let localIndex = null;
  async function localPlaces() {
    if (localIndex) return localIndex;
    const idx = await HF.buildIndex(), out = [];
    const lines = g => g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
    for (const o of idx) {
      const pr = o.f.properties, g = o.f.geometry, name = pr.name || pr.en;
      if (!name || !g) continue;
      let c = null, sub = o.label;
      if (g.type === "Point") c = g.coordinates;
      else if (o.t === "stream") { const L = lines(g), last = L[L.length - 1]; c = last?.[last.length - 1]; sub = "נחל · נקודת המוצא (אפשר לדייק במפה)"; }
      else if (o.t === "trail") { c = lines(g)[0]?.[0]; sub = o.label + " · תחילת השביל"; }
      if (!c) continue;
      out.push({ name, sub: o.t === "meet" && pr.addr ? sub + " · " + pr.addr : sub, lng: +c[0].toFixed(6), lat: +c[1].toFixed(6), meet: o.t === "meet" ? 1 : 0, rank: o.t === "meet" ? 0.3 : o.t === "stream" ? 0.2 : 0, keys: o.keys });
    }
    return (localIndex = out);
  }
  const strip = s => s.replace(/^(נחל|ואדי|עין|הר|חניון|wadi|nahal|ein|mount|mt) /, "");
  function findLocal(idx, q, n = 8) {
    const hits = [];
    for (const p of idx) {
      let sc = 0;
      for (const k of p.keys) sc = Math.max(sc, k === q || strip(k) === q ? 4 : k.startsWith(q) || strip(k).startsWith(q) ? 3 : k.includes(" " + q) ? 2 : k.includes(q) ? 1 : 0);
      if (sc) hits.push([sc + p.rank, p]);
    }
    const seen = new Set();
    return hits.sort((a, b) => b[0] - a[0]).map(x => x[1]).filter(p => { const k = p.name + "|" + p.sub; return !seen.has(k) && seen.add(k); }).slice(0, n);
  }
  let nomBusy = 0;
  async function geocode(q) {
    const wait = 1100 - (Date.now() - nomBusy); if (wait > 0) await new Promise(r => setTimeout(r, wait));   // Nominatim: max 1 request / second
    nomBusy = Date.now();
    const r = await fetch(`${NOMINATIM}?q=${encodeURIComponent(q)}&format=jsonv2&countrycodes=il,ps&accept-language=he&limit=6`);
    if (!r.ok) throw 0;
    const towns = new Set(["city", "town", "village", "hamlet", "suburb", "municipality", "isolated_dwelling"]);
    return (await r.json()).map(x => { const kind = towns.has(x.addresstype) || towns.has(x.type) ? "יישוב" : "";
      return { name: x.name || x.display_name.split(",")[0], kind, sub: (kind ? "יישוב · " : "") + x.display_name.split(",").slice(1, 3).join(",").trim(), lat: +(+x.lat).toFixed(6), lng: +(+x.lon).toFixed(6) }; });
  }
  let pickCb = null;
  const api = window.HFPlanner = {
    open, close, mapPick(lnglat) {
      if (!pickCb) return false;
      const cb = pickCb; pickCb = null;
      $("tp").classList.remove("picking"); HF.hideHint();
      cb({ name: `נקודה במפה (${lnglat.lat.toFixed(4)}, ${lnglat.lng.toFixed(4)})`, lat: +lnglat.lat.toFixed(6), lng: +lnglat.lng.toFixed(6) });
      return true;
    },
  };
  function picker(value, onPick, placeholder, { meetFirst = false, optional = false } = {}) {
    const wrap = h("div");
    const show = () => {
      wrap.replaceChildren(h("div", { class: "pl", role: "button", tabindex: "0", onclick: openPick, onkeydown: e => { if (e.key === "Enter") openPick(); } },
        h("span", { class: "pn" + (value ? "" : " empty") }, value ? value.name : placeholder),
        optional && value && h("button", { type: "button", "aria-label": "הסרה", onclick: e => { e.stopPropagation(); set(null); } }, "הסרה"),
        h("span", { class: "plb" }, value ? "שינוי" : "בחירה")));
    };
    const set = v => { value = v; onPick(v); show(); };
    function openPick() {
      const inp = h("input", { type: "search", placeholder: "נחל, חניון, עיר או כתובת", enterkeyhint: "search" });
      const ul = h("ul");
      const msg = t => h("li", { style: "padding:8px;font-size:13px;color:var(--muted)" }, t);
      const item = p => h("li", {}, h("button", { type: "button", onclick: () => set({ name: p.name, lat: p.lat, lng: p.lng }) }, h("span", {}, p.name), h("small", {}, p.sub || "")));
      let seq = 0, geoTimer = 0;
      const search = async (now = false) => {
        const my = ++seq, raw = inp.value.trim(), q = HF.norm(raw), idx = await localPlaces();
        clearTimeout(geoTimer);
        if (!q) { ul.replaceChildren(...(meetFirst ? idx.filter(p => p.meet).slice(0, 60).map(item) : [])); return; }
        const cc = HF.parseCoords?.(raw);   // coordinates typed in: that exact point
        if (cc) { ul.replaceChildren(item({ name: `${cc.lat.toFixed(5)}, ${cc.lng.toFixed(5)}`, sub: HF.SYS_HE[cc.sys], lat: +cc.lat.toFixed(6), lng: +cc.lng.toFixed(6) })); return; }
        const local = findLocal(idx, q);
        ul.replaceChildren(raw.length >= 2 ? msg("מחפש ערים ויישובים…") : "", ...local.map(item));
        if (raw.length < 2) return;
        // addresses / towns from OpenStreetMap: after a pause in typing (the service allows 1 request a second)
        geoTimer = setTimeout(async () => {
          let geo = []; try { geo = await geocode(raw); } catch { }
          if (my !== seq) return;
          const seen = new Set(local.map(p => p.name));
          geo = geo.filter(g => !seen.has(g.name));
          // for driving, towns and settlements come first, then streams and points of interest
          const town = g => /^(עיר|יישוב)/.test(g.kind || "") ? 0 : 1;
          geo.sort((a, b) => town(a) - town(b));
          ul.replaceChildren(...geo.map(item), ...local.map(item));
          if (!local.length && !geo.length) ul.append(msg("לא נמצא. נסו שם אחר, או \"בחירה במפה\"."));
        }, now ? 0 : 500);
      };
      inp.addEventListener("input", () => search());
      inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); search(true); } });
      wrap.replaceChildren(h("div", { class: "pick" },
        h("div", { class: "row1" }, inp, h("button", { type: "button", class: "lnk", onclick: () => search(true) }, "חיפוש")),
        ul,
        h("div", { class: "acts" },
          h("button", { type: "button", class: "lnk", onclick: () => { pickCb = set; $("tp").classList.add("picking"); HF.hint("הקישו על המפה במקום הרצוי", 0); } }, "בחירה במפה"),
          h("button", { type: "button", class: "lnk", onclick: () => navigator.geolocation?.getCurrentPosition(p => set({ name: "המיקום שלי", lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }), () => HF.alertHint("לא התקבל מיקום. אפשרו מיקום לאתר."), { enableHighAccuracy: true, timeout: 15000 }) }, "המיקום שלי"),
          optional && value && h("button", { type: "button", class: "lnk", onclick: () => set(null) }, "בלי נקודה"),
          h("button", { type: "button", class: "lnk", onclick: show }, "סגירה"))));
      search(); inp.focus();
    }
    show();
    return wrap;
  }

  // ---------------- routing ----------------
  const tableCache = new Map();
  async function table(points) {
    const key = points.map(p => p.lng.toFixed(5) + "," + p.lat.toFixed(5)).join(";");
    if (tableCache.has(key)) return tableCache.get(key);
    let d;
    try {
      const r = await fetch(`${OSRM}/table/v1/driving/${key}?annotations=duration`);
      const j = await r.json(); if (j.code !== "Ok") throw 0;
      d = { dur: j.durations, est: false };
    } catch {   // fallback: straight line × road factor at 65 km/h
      d = { dur: points.map(a => points.map(b => hav(a, b) * 1.35 / 65 * 3600)), est: true };
    }
    tableCache.set(key, d);
    return d;
  }
  async function routeLine(points) {
    try {
      const r = await fetch(`${OSRM}/route/v1/driving/${points.map(p => p.lng.toFixed(5) + "," + p.lat.toFixed(5)).join(";")}?overview=full&geometries=geojson`);
      const j = await r.json(); return j.code === "Ok" ? j.routes[0].geometry : null;
    } catch { return null; }
  }

  // ---------------- exact routes per car (Valhalla: can avoid toll roads and areas) ----------------
  const VALHALLA = "https://valhalla1.openstreetmap.de/route";
  // centres of Palestinian towns (Area A) that a route should not pass through: [name, lat, lng, radius km]
  const PAL = [["ג׳נין", 32.461, 35.295, 2.2], ["שכם", 32.221, 35.254, 2.6], ["טול כרם", 32.31, 35.029, 1.8], ["קלקיליה", 32.19, 34.971, 1.6],
    ["רמאללה", 31.904, 35.203, 2.2], ["אל בירה", 31.91, 35.216, 1.6], ["בית לחם", 31.705, 35.202, 1.6], ["בית ג׳אלה", 31.715, 35.187, 1.1],
    ["בית סאחור", 31.701, 35.226, 1.1], ["חברון", 31.532, 35.095, 2.4], ["יריחו", 31.866, 35.45, 1.6], ["טובאס", 32.321, 35.37, 1.2],
    ["סלפית", 32.084, 35.181, 1.1], ["יטא", 31.448, 35.09, 1.6], ["דורא", 31.507, 35.028, 1.4], ["חלחול", 31.58, 35.099, 1.3],
    ["בני נעים", 31.516, 35.164, 1.2], ["קבאטיה", 32.41, 35.281, 1.2], ["ענבתא", 32.307, 35.118, 0.9], ["חווארה", 32.153, 35.256, 0.8],
    ["אל עיזריה", 31.771, 35.266, 1], ["אבו דיס", 31.762, 35.262, 0.9], ["בית אומר", 31.62, 35.104, 0.9], ["סינג׳יל", 32.032, 35.264, 0.7],
    ["עזון", 32.174, 35.058, 0.8], ["ביתא", 32.143, 35.285, 0.7], ["עקרבא", 32.128, 35.343, 0.7], ["בית פג׳אר", 31.627, 35.157, 0.8],
    ["אל ח׳דר", 31.692, 35.166, 0.8], ["נחאלין", 31.687, 35.12, 0.7], ["תרקומיא", 31.576, 35.016, 0.8], ["סעיר", 31.578, 35.144, 0.8],
    ["ערבה", 32.408, 35.197, 0.8], ["יעבד", 32.447, 35.17, 0.8], ["בורקין", 32.457, 35.262, 0.6], ["ביר זית", 31.972, 35.193, 0.8],
    ["תורמוס עיא", 32.035, 35.287, 0.6], ["אל מוע׳ייר", 31.993, 35.346, 0.6], ["דיר שרף", 32.253, 35.19, 0.6], ["בית פוריכ", 32.17, 35.33, 0.7]];
  function decode6(str) {
    const out = []; let i = 0, lat = 0, lng = 0;
    const next = () => { let r = 0, sh = 0, b; do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
    while (i < str.length) { lat += next(); lng += next(); out.push([lng / 1e6, lat / 1e6]); }
    return out;
  }
  async function vRoute(points, exclude, alts) {
    const q = { locations: points.map(p => ({ lat: p.lat, lon: p.lng, type: "break" })), costing: "auto", units: "km",
      costing_options: { auto: { use_tolls: plan.tolls ? 0 : 0.5, ...(plan.offroad ? {} : { exclude_unpaved: true, use_tracks: 0 }) } },
      directions_options: { units: "km", directions_type: "maneuvers" } };
    if (alts) q.alternates = 2;
    if (exclude?.length) q.exclude_polygons = exclude;
    try {
      const r = await fetch(`${VALHALLA}?json=${encodeURIComponent(JSON.stringify(q))}`); if (!r.ok) return null;
      const j = await r.json(); if (!j.trip?.legs) return null;
      const one = t => {
        const geom = [], ok = [];
        for (const l of t.legs) {
          const g = decode6(l.shape), o = new Array(g.length).fill(false);
          // points on an Israeli main road (e.g. the tunnels road under Beit Jala) are not "inside a Palestinian town"
          for (const m of l.maneuvers || []) if ((m.street_names || []).some(n => SAFE_ROADS.has(n))) for (let i = m.begin_shape_index; i <= m.end_shape_index; i++) o[i] = true;
          geom.push(...g); ok.push(...o);
        }
        return { legs: t.legs.map(l => l.summary.time), geom, ok, toll: t.legs.some(l => l.summary.has_toll) };
      };
      const best = one(j.trip);
      // alternatives (only for a trip with one leg): kept on the main answer, the caller picks one
      best.alts = (j.alternates || []).map(a => a.trip?.legs ? one(a.trip) : null).filter(Boolean);
      return best;
    } catch { return null; }
  }
  // main roads Israelis use through Judea & Samaria; Huwara is the exception (road 60 runs through the town itself)
  const SAFE_ROADS = new Set(["1", "5", "50", "443", "60", "90", "55", "57", "505", "446", "465", "458", "35", "356", "317", "367", "375", "398", "437", "4370", "417", "436", "404", "3157", "3555"]);
  const dangerHits = r => PAL.filter(([nm, la, ln, rk]) => r.geom.some(([x, y], i) => !(r.ok?.[i] && nm !== "חווארה") && hav({ lat: y, lng: x }, { lat: la, lng: ln }) < rk));
  const square = (la, ln, km) => { const d = km / 2 / 111, e = km / 2 / 95; return [[ln - e, la - d], [ln + e, la - d], [ln + e, la + d], [ln - e, la + d], [ln - e, la - d]]; };
  async function safeRoute(points) {
    const safe = plan.safe !== false;
    let r = await vRoute(points, null, safe && points.length === 2);
    if (!r || !safe) return r;
    let hits = dangerHits(r);
    if (!hits.length) return r;
    // a slightly longer alternative that stays out of the towns is better than the shortest one
    for (const a of r.alts || []) { const ah = dangerHits(a); if (ah.length < hits.length) { a.alts = []; r = a; hits = ah; if (!hits.length) return r; } }
    // the public server allows only 10 km of excluded perimeter: block the town centres the route crosses
    const ex = hits.length === 1 ? [square(hits[0][1], hits[0][2], 2.4)] : hits.slice(0, 2).map(hh => square(hh[1], hh[2], 1.2));
    const r2 = await vRoute(points, ex);
    if (r2) { r2.danger = dangerHits(r2).map(x => x[0]); return r2; }
    r.danger = hits.map(x => x[0]); return r;
  }
  // replace the estimated times with the exact routes, then recompute every time backwards from the arrival
  async function refine(r) {
    const k = 1 + plan.margin / 100, notes = new Set(), tolls = [];
    if (r.onward) {
      const o = await safeRoute([plan.meet, plan.dest]);
      if (o) { r.onward.drive = o.legs[0] * k; r.onward.geom = o.geom; o.danger?.forEach(x => notes.add(x)); if (o.toll) tolls.push("הדרך מהמפגש"); }
      r.tTarget = new Date(+r.arrive - r.onward.drive * 1000 - MEET_MIN * 60e3);
      r.onward.leave = new Date(+r.tTarget + MEET_MIN * 60e3);
    }
    let ok = 0;
    for (const c of r.cars) {
      const v = await safeRoute([c.d.from, ...c.seq.map(x => x.at), c.direct || !plan.meet ? plan.dest : plan.meet]);
      c.end = c.direct || !plan.meet ? r.arrive : r.tTarget;
      if (!v) { continue; }
      ok++; c.geom = v.geom; v.danger?.forEach(x => notes.add(x)); if (v.toll) tolls.push(`הרכב של ${nm(c.d)}`);
      for (const s of c.seq) if (s.reach) {
        const w = await safeRoute([s.p.from, s.at]);
        if (w) { s.reach = w.legs[0] * k; s.geom = w.geom; w.danger?.forEach(x => notes.add(x)); }
      }
      let t = +c.end;
      for (let i = c.seq.length - 1; i >= 0; i--) { t -= v.legs[i + 1] * k * 1000; c.seq[i].time = new Date(t); t -= PICK_MIN * 60e3; }
      t -= v.legs[0] * k * 1000;
      c.depart = new Date(t); c.drive = (+c.end - t) / 1000;
    }
    r.refined = ok === r.cars.length;
    if (notes.size) r.warn.push(`המסלול עדיין עובר ליד / בתוך: ${[...notes].join(", ")}. בדקו בוויז (שנמנע מאזורים מסוכנים) או בחרו נקודת מפגש אחרת.`);
    if (tolls.length) r.warn.push(plan.tolls ? `לא נמצאה דרך בלי אגרה עבור: ${tolls.join(", ")}.` : `עובר בכביש אגרה (כביש 6 / מנהרות הכרמל): ${tolls.join(", ")}. אפשר לסמן "בלי כבישי אגרה".`);
  }

  // ---------------- the plan ----------------
  async function compute() {
    const P = plan.people.filter(p => p.from);
    const warn = [], tips = [];
    if (!plan.dest) return { error: "צריך לבחור יעד." };
    if (!P.length) return { error: "צריך לפחות משתתף אחד עם נקודת יציאה." };
    const missing = plan.people.filter(p => !p.from).map(p => p.name || "משתתף ללא שם");
    if (missing.length) warn.push(`ללא נקודת יציאה (לא נכללו): ${missing.join(", ")}`);

    // points: every start, every custom pickup, the destination, the meeting point, candidate meeting points
    const pts = [], idx = new Map();
    const add = (key, p) => { if (!idx.has(key)) { idx.set(key, pts.length); pts.push(p); } return idx.get(key); };
    for (const p of P) { add("from:" + p.id, p.from); if (p.at) add("at:" + p.id, p.at); }
    const iDest = add("dest", plan.dest);
    const iMeet = plan.meet ? add("meet", plan.meet) : -1;
    // places to meet / leave a car: the curated meeting points + car parks from OSM (hiking ones preferred)
    const ptOf = f => ({ name: f.properties.name, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] });
    const meetList = [...(await HF.loadData("meet").catch(() => HF.emptyFC())).features.map(ptOf),
      ...(await HF.loadData("parking").catch(() => HF.emptyFC())).features.filter(f => !f.properties.th).map(f => ({ ...ptOf(f), park: f.properties.k }))];
    // only places roughly between a participant and the target are worth checking
    const T = plan.meet || plan.dest;
    const cands = meetList.map(m => ({ m, d: Math.min(...P.map(p => hav(p.from, m) + hav(m, T) - hav(p.from, T))) + (m.park === "c" ? 1.5 : 0) }))
      .filter(x => x.d < 6).sort((a, b) => a.d - b.d).slice(0, 45).map(x => x.m);
    for (const m of cands) add("cand:" + m.name, m);
    const { dur, est } = await table(pts);
    if (est) warn.push("שירות זמני הנסיעה לא זמין כרגע. הזמנים מחושבים לפי מרחק ועלולים להיות לא מדויקים.");
    const k = 1 + plan.margin / 100;
    const D = (a, b) => (dur[a]?.[b] ?? 0) * k;
    const iT = iMeet >= 0 ? iMeet : iDest;
    const pickIdx = p => p._ati ?? (p.at ? idx.get("at:" + p.id) : idx.get("from:" + p.id));

    // cars: participants with a car; passengers: the rest
    const drivers = P.filter(p => p.car);
    let pass = P.filter(p => !p.car);
    if (!drivers.length) return { error: "אף משתתף לא מסומן עם רכב." };
    const cars = drivers.map((d, i) => {
      // a car for which the meeting point is a big detour drives straight to the destination
      const h = idx.get("from:" + d.id);
      const detour = iMeet >= 0 ? D(h, iMeet) + MEET_MIN * 60 + D(iMeet, iDest) - D(h, iDest) : 0;
      const direct = iMeet >= 0 && (d.via === "direct" || (d.via !== "meet" && detour > 45 * 60));
      if (iMeet >= 0 && !direct && !d.via && detour > 20 * 60) tips.push({ txt: `למפגש ב${plan.meet.name} יש ל${d.name || "נהג"} עקיפה של כ-${durTxt(detour)}. אפשר לסמן לו/ה "ישירות ליעד".`, apply: () => { d.via = "direct"; } });
      if (direct && !d.via) tips.push({ txt: `${d.name || "נהג"} נוסע/ת ישירות ליעד: המפגש ב${plan.meet.name} מוסיף לו/ה כ-${durTxt(detour)}.`, apply: () => { d.via = "meet"; }, label: "בכל זאת דרך המפגש" });
      return { d, color: pc(d), stops: [], seats: Math.max(0, (+d.seats || 4)), direct, iT: direct ? iDest : iT };
    });
    const routeCost = c => { let t = 0, cur = idx.get("from:" + c.d.id); for (const s of c.stops) { t += D(cur, pickIdx(s)) + PICK_MIN * 60; cur = pickIdx(s); } return t + D(cur, c.iT); };
    const bestInsert = (c, p) => {
      let best = null;
      for (let pos = 0; pos <= c.stops.length; pos++) {
        const trial = { ...c, stops: [...c.stops.slice(0, pos), p, ...c.stops.slice(pos)] };
        const cost = routeCost(trial) - routeCost(c);
        if (!best || cost < best.cost) best = { pos, cost };
      }
      return best;
    };
    // two cars on the same road make no sense. Try every choice of which drivers keep their car; everyone else
    // joins a car (picked up at home, or leaving their car at a car park on its way). The cheapest total wins:
    // all cars' driving + everyone's drive to a car park + 5 min per switch (a switch must be worth it).
    // "solo" keeps the own car.
    var merges = [];
    {
      const home = c => idx.get("from:" + c.d.id);
      const base = new Map(cars.map(c => [c, D(home(c), c.iT)]));
      const capOf = b => Math.max(12 * 60, Math.min(45 * 60, b * 0.15));     // a long trip is worth a longer detour
      const movable = cars.filter(A => !A.d.solo && !A.d.via && !pass.some(p => p.ride === A.d.id)).slice(0, 8);
      const optsOf = new Map(movable.map(A => [A, [{ im: home(A), reach: 0, m: null },
        ...cands.map(m => ({ im: idx.get("cand:" + m.name), m, reach: D(home(A), idx.get("cand:" + m.name)) }))
          .filter(o => o.reach <= Math.min(base.get(A) * 0.6, 30 * 60))]]));      // nobody drives alone for long just to switch cars
      const fixedRiders = c => pass.filter(p => p.ride === c.d.id).length;
      let best = null;
      for (let mask = 0; mask < 1 << movable.length; mask++) {
        const X = movable.filter((_, i) => mask >> i & 1), C = cars.filter(c => !X.includes(c));
        if (!C.length || C.reduce((s, c) => s + c.seats, 0) < pass.length + X.length) continue;
        const st = new Map(C.map(c => [c, []]));
        const cost = (c, arr = st.get(c)) => routeCost({ ...c, stops: arr.map(x => x.p) });
        let left = [...X], ok = true;
        while (left.length && ok) {
          let b = null;
          for (const A of left) for (const B of C) {
            if (B.direct !== A.direct || st.get(B).length + fixedRiders(B) >= B.seats) continue;
            const cur = cost(B);
            for (const o of optsOf.get(A)) {
              if (noMerge.has(`${A.d.id}|${B.d.id}|${o.m?.name || ""}`)) continue;
              const p = { ...A.d, car: false, ride: B.d.id, at: o.m ? { name: o.m.name, lat: o.m.lat, lng: o.m.lng } : null, _ati: o.im };
              for (let pos = 0; pos <= st.get(B).length; pos++) {
                const arr = [...st.get(B)]; arr.splice(pos, 0, { A, o, p });
                const add = cost(B, arr) - cur + o.reach + (o.m ? 12 * 60 : 0) + (o.m?.park === "c" ? 120 : 0);   // leaving the car at a lot is a hassle
                if (!b || add < b.add) b = { A, B, arr, add };
              }
            }
          }
          if (!b) ok = false; else { st.set(b.B, b.arr); left = left.filter(a => a !== b.A); }
        }
        if (!ok) continue;
        let sum = X.length * 5 * 60;
        for (const c of C) {
          const n = st.get(c).length, det = cost(c) - base.get(c);
          if (n && det > capOf(base.get(c)) + (n - 1) * 5 * 60) { ok = false; break; }   // the driver's detour stays reasonable
          sum += cost(c) + st.get(c).reduce((s, x) => s + x.o.reach + (x.o.m ? 12 * 60 : 0), 0);
        }
        if (ok && (!best || sum < best.sum)) best = { sum, st };
      }
      if (best) for (const [B, arr] of best.st) {
        if (!arr.length) continue;
        const det = routeCost({ ...B, stops: arr.map(x => x.p) }) - base.get(B);
        for (const { A, o, p } of arr) {
          cars.splice(cars.indexOf(A), 1);
          merges.push({ key: `${A.d.id}|${B.d.id}|${o.m?.name || ""}`, B });
          pass = [...pass, p];
          tips.push({ txt: `${A.d.name || "נהג"} מצטרף/ת לרכב של ${B.d.name || "נהג"}` + (o.m ? ` וחונה ב${o.m.name}` : " (איסוף מהבית)") +
            `: רכב אחד פחות על אותה דרך, תוספת של כ-${durTxt(Math.max(60, det))} ל${B.d.name || "נהג"}.`, apply: () => { A.d.solo = true; }, label: "כל אחד ברכב שלו" });
        }
      }
    }
    // fixed choices first, then cheapest insertion for the rest
    for (const p of pass.filter(p => p.ride)) {
      const c = cars.find(c => c.d.id === p.ride);
      if (!c) { p.ride = ""; continue; }
      if (c.stops.length >= c.seats) warn.push(`ברכב של ${c.d.name || "?"} אין מספיק מקומות.`);
      const b = bestInsert(c, p); c.stops.splice(b.pos, 0, p);
    }
    let free = pass.filter(p => !p.ride);
    while (free.length) {
      let best = null;
      for (const p of free) for (const c of cars) {
        if (c.stops.length >= c.seats) continue;
        const b = bestInsert(c, p);
        if (!best || b.cost < best.cost) best = { ...b, p, c };
      }
      if (!best) { warn.push(`אין מספיק מקומות ברכבים עבור: ${free.map(p => p.name || "?").join(", ")}`); break; }
      best.c.stops.splice(best.pos, 0, best.p);
      free = free.filter(p => p !== best.p);
    }

    // timing: work backwards from the arrival time
    const arrive = dateObj(plan.date, plan.time);
    const tTarget = iMeet >= 0 ? new Date(arrive - D(iMeet, iDest) * 1000 - MEET_MIN * 60e3) : arrive;
    for (const c of cars) {
      let t = c.direct ? +arrive : +tTarget, cur = c.iT;
      const seq = [];
      for (let i = c.stops.length - 1; i >= 0; i--) {
        const s = c.stops[i], at = pickIdx(s);
        t -= D(at, cur) * 1000;
        seq.unshift({ p: s, time: new Date(t), at: s.at || s.from, reach: s.at ? D(idx.get("from:" + s.id), at) : 0 });
        t -= PICK_MIN * 60e3; cur = at;
      }
      t -= D(idx.get("from:" + c.d.id), cur) * 1000;
      c.depart = new Date(t); c.seq = seq; c.end = c.direct ? arrive : tTarget; c.drive = (+c.end - t) / 1000;
      // detour tips: a meeting point on the driver's way can replace a pickup at home
      for (const s of seq) {
        if (s.p.at) continue;
        const home = pickIdx(s.p);
        const prev = (() => { const j = c.stops.indexOf(s.p); return j === 0 ? idx.get("from:" + c.d.id) : pickIdx(c.stops[j - 1]); })();
        const next = (() => { const j = c.stops.indexOf(s.p); return j === c.stops.length - 1 ? c.iT : pickIdx(c.stops[j + 1]); })();
        const viaHome = D(prev, home) + D(home, next), direct = D(prev, next);
        if (viaHome - direct < 10 * 60) continue;
        let bestM = null;
        for (const m of cands) {
          const im = idx.get("cand:" + m.name);
          const extra = D(prev, im) + D(im, next) - direct, reach = D(home, im);
          if (extra < 5 * 60 && reach < 40 * 60 && (!bestM || extra + reach * 0.3 < bestM.score)) bestM = { m, score: extra + reach * 0.3, save: viaHome - direct - extra, reach };
        }
        if (bestM && bestM.save > 8 * 60) tips.push({ p: s.p, m: bestM.m, txt: `${s.p.name || "?"} יכול/ה להגיע ל${bestM.m.name} (כ-${durTxt(bestM.reach)} ממנו/ה) ולחסוך ל${c.d.name || "נהג"} כ-${durTxt(bestM.save)} עקיפה.` });
      }
    }

    // a driver can leave the car at a car park on another car's way and continue with them: one car less
    if (cars.length >= 2) {
      const done = new Set();
      for (const A of cars) {
        if (A.d.via || done.has(A)) continue;
        const hA = idx.get("from:" + A.d.id), soloA = D(hA, A.iT);
        let best = null;
        for (const B of cars) {
          if (B === A || done.has(B) || B.direct !== A.direct || B.seats - B.stops.length < 1 + A.stops.length) continue;
          const hB = idx.get("from:" + B.d.id), base = D(hB, B.iT);
          for (const m of cands) {
            const im = idx.get("cand:" + m.name), extra = D(hB, im) + PICK_MIN * 60 + D(im, B.iT) - base, reach = D(hA, im);
            if (extra < 9 * 60 && reach < soloA * 0.6 && (!best || extra + reach * 0.15 < best.score)) best = { B, m, extra, reach, score: extra + reach * 0.15 };
          }
        }
        if (best && !A.stops.length) {
          done.add(A); done.add(best.B);
          tips.push({ txt: `${A.d.name || "נהג"} יכול/ה להחנות ב${best.m.name} (${durTxt(best.reach)} נסיעה) ולהמשיך ברכב של ${best.B.d.name || "נהג"}, שזה מוסיף לו/ה רק ${durTxt(best.extra)}. רכב אחד פחות בדרך.`,
            apply: () => { A.d.car = false; A.d.ride = best.B.d.id; A.d.at = { name: best.m.name, lat: best.m.lat, lng: best.m.lng }; A.d.self = true; }, label: "לעשות כך" });
        }
      }
    }

    // after the meeting point: which cars continue, and who sits where
    let onward = null;
    if (iMeet >= 0 && cars.some(c => !c.direct)) {
      const atMeet = cars.filter(c => !c.direct);
      const everyone = atMeet.flatMap(c => [c.d, ...c.stops]);
      const auto = !atMeet.some(c => c.d.cont != null);
      let cont = auto ? [] : atMeet.filter(c => c.d.cont !== false);
      if (auto) {
        if (plan.merge) {
          const bySeats = [...atMeet].sort((a, b) => (b.seats - a.seats) || (hav(b.d.from, plan.dest) - hav(a.d.from, plan.dest)));
          let cap = 0; for (const c of bySeats) { if (cap >= everyone.length) break; cont.push(c); cap += c.seats + 1; }
        } else cont = atMeet;
      }
      if (!cont.length && atMeet.length) cont = [atMeet[0]];
      const cap = cont.reduce((s, c) => s + c.seats + 1, 0);
      if (cap < everyone.length) warn.push(`אחרי המפגש חסרים ${everyone.length - cap} מקומות. סמנו עוד רכב שממשיך.`);
      // seat people: each continuing car keeps its own occupants first
      const seats = new Map(cont.map(c => [c, [c.d, ...c.stops]]));
      const left = everyone.filter(p => !cont.some(c => seats.get(c).includes(p)));
      for (const p of left) { const c = cont.find(c => seats.get(c).length < c.seats + 1) || cont[0]; seats.get(c).push(p); }
      onward = {
        leave: new Date(+tTarget + MEET_MIN * 60e3), drive: D(iMeet, iDest),
        cars: cont.map(c => {
          const occ = seats.get(c);
          const driver = P.find(p => p.id === c.d.drv && occ.includes(p)) || c.d;
          return { car: c, driver, occ };
        }),
        parked: atMeet.filter(c => !cont.includes(c)),
      };
    }
    // the quick estimate of each carrying car's detour, to check against the exact route later
    for (const m of merges) m.est = routeCost(m.B) - D(idx.get("from:" + m.B.d.id), m.B.iT);
    return { cars, onward, tTarget, arrive, warn, tips, iMeet, est, merges };
  }

  // ---------------- text for sharing ----------------
  const nm = p => p?.name || "משתתף";
  // someone who gets to the pickup point by themselves leaves home this long before (+5 min to park / walk)
  const leaveOf = s => new Date(+s.time - (s.reach || 0) * 1000 - 5 * 60e3);
  function personPlan(r, pid) {
    for (const c of r.cars) {
      if (c.d.id === pid) return { role: "driver", c, time: c.depart, where: c.d.from, next: c.seq[0]?.at || (c.direct ? plan.dest : plan.meet || plan.dest) };
      const s = c.seq.find(s => s.p.id === pid);
      if (s) return { role: "pass", c, s, time: s.reach ? leaveOf(s) : s.time, where: s.reach ? s.p.from : s.at, pick: s };
    }
    return null;
  }
  function summaryText(r, url) {
    const L = [];
    L.push(`${plan.title || "טיול"}: ${plan.dest.name}`);
    L.push(`${dayTxt(plan.date)} · הגעה ${plan.time}`);
    if (plan.meet) L.push(`נקודת מפגש: ${plan.meet.name} ב-${hhmm(r.tTarget)}\n${HF.wazeUrl(ll(plan.meet))}`);
    L.push("");
    for (const c of r.cars) {
      L.push(`רכב של ${nm(c.d)}: יציאה ${hhmm(c.depart)} מ${c.d.from.name}`);
      for (const s of c.seq) L.push(`  ${hhmm(s.time)} איסוף ${nm(s.p)} ב${s.at.name}${s.reach ? ` (${nm(s.p)} יוצא/ת מהבית ${hhmm(leaveOf(s))})` : ""}`);
      L.push(`  ${hhmm(c.end)} ${plan.meet && !c.direct ? "מפגש ב" + plan.meet.name : "הגעה ל" + plan.dest.name + (plan.meet ? " (ישירות, בלי המפגש)" : "")}`);
    }
    if (r.onward) {
      L.push("", `מהמפגש (${hhmm(r.onward.leave)}):`);
      for (const o of r.onward.cars) L.push(`  רכב של ${nm(o.car.d)}, נוהג/ת ${nm(o.driver)}: ${o.occ.map(nm).join(", ")}`);
      for (const c of r.onward.parked) L.push(`  הרכב של ${nm(c.d)} נשאר בחניה ב${plan.meet.name}`);
      L.push(`  ${plan.time} הגעה ל${plan.dest.name}`);
    }
    L.push("", `יעד: ${HF.wazeUrl(ll(plan.dest))}`);
    if (url) L.push("", `התוכנית המלאה וזמני היציאה האישיים:\n${url}`);
    return L.join("\n");
  }
  function ics(r, pid) {
    const pp = personPlan(r, pid); if (!pp) return null;
    const fmt = d => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;   // UTC, so any calendar app gets the right hour
    const esc = s => s.replace(/[\\,;]/g, m => "\\" + m).replace(/\n/g, "\\n");
    const title = pp.role === "driver" ? `יציאה לטיול: ${plan.dest.name}` : `איסוף לטיול: ${nm(pp.c.d)} אוסף/ת אותך`;
    const where = pp.where.name;
    const desc = summaryText(r, "");
    const start = pp.time, end = new Date(+r.arrive + 60 * 60e3);
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//hiking-map//trip//HE", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
      `UID:${plan.id}-${pid}@hiking-map`, `DTSTAMP:${fmt(new Date())}`, `DTSTART:${fmt(start)}`, `DTEND:${fmt(end)}`,
      `SUMMARY:${esc(title)}`, `LOCATION:${esc(where)}`, `GEO:${pp.where.lat};${pp.where.lng}`, `DESCRIPTION:${esc(desc)}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(title)}`, "TRIGGER:-PT30M", "END:VALARM",
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc("ערב לפני: " + title)}`, "TRIGGER:-PT10H", "END:VALARM",
      "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  }
  function downloadIcs(r, pid) {
    const txt = ics(r, pid); if (!txt) return;
    const a = h("a", { href: URL.createObjectURL(new Blob([txt], { type: "text/calendar" })), download: `trip-${plan.date}.ics` });
    document.body.append(a); a.click(); a.remove();
  }
  function gcal(r, pid) {
    const pp = personPlan(r, pid); if (!pp) return "#";
    const f = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
    const title = pp.role === "driver" ? `יציאה לטיול: ${plan.dest.name}` : `איסוף לטיול (${nm(pp.c.d)})`;
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${f(pp.time)}/${f(new Date(+r.arrive + 3600e3))}&ctz=Asia/Jerusalem&location=${encodeURIComponent(pp.where.name)}&details=${encodeURIComponent(summaryText(r, ""))}`;
  }

  // ---------------- map overlay ----------------
  function ensureLayers() {
    if (map.getSource("trip")) return;
    map.addSource("trip", { type: "geojson", data: HF.emptyFC() });
    map.addLayer({ id: "trip-casing", type: "line", source: "trip", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 7, "line-opacity": 0.9 } });
    map.addLayer({ id: "trip-line", type: "line", source: "trip", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "c"], "line-width": 4 } });
    map.addLayer({ id: "trip-pt", type: "circle", source: "trip", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 7, "circle-color": ["get", "c"], "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
    map.addLayer({ id: "trip-lbl", type: "symbol", source: "trip", filter: ["==", ["geometry-type"], "Point"],
      layout: { "text-field": ["get", "t"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-anchor": "top", "text-offset": [0, 0.9] },
      paint: { "text-color": "#111827", "text-halo-color": "#fff", "text-halo-width": 2 } });
  }
  async function drawResult(r) {
    ensureLayers();
    const feats = [];
    const pt = (p, c, t) => feats.push({ type: "Feature", properties: { c, t }, geometry: { type: "Point", coordinates: [p.lng, p.lat] } });
    const T = plan.meet || plan.dest;
    for (const c of r.cars) {
      pt(c.d.from, c.color, nm(c.d));
      for (const s of c.seq) {
        if (s.reach) { pt(s.p.from, pc(s.p), nm(s.p)); pt(s.at, c.color, s.at.name); }
        else pt(s.at, pc(s.p), nm(s.p));
      }
    }
    if (plan.meet) pt(plan.meet, "#111827", plan.meet.name);
    pt(plan.dest, "#111827", plan.dest.name);
    map.getSource("trip").setData({ type: "FeatureCollection", features: feats });
    const b = new maplibregl.LngLatBounds(); feats.forEach(f => b.extend(f.geometry.coordinates));
    map.fitBounds(b, { padding: innerWidth > 640 ? { top: 80, bottom: 60, left: 60, right: 430 } : { top: 70, bottom: innerHeight * 0.5, left: 30, right: 30 }, maxZoom: 12, duration: 700 });
    // each person's own way to the pickup point, in their colour (under the cars' lines)
    for (const c of r.cars) for (const s of c.seq) if (s.reach) {
      const g = s.geom ? { type: "LineString", coordinates: s.geom } : await routeLine([s.p.from, s.at]);
      if (g) { feats.unshift({ type: "Feature", properties: { c: pc(s.p) }, geometry: g }); map.getSource("trip")?.setData({ type: "FeatureCollection", features: feats }); }
    }
    // road geometry, one car at a time (the public routing server asks for gentle use)
    for (const c of [...r.cars, ...(r.onward ? [{ onward: 1 }] : [])]) {
      const pts = c.onward ? [plan.meet, plan.dest] : [c.d.from, ...c.seq.map(s => s.at), c.direct ? plan.dest : T];
      const g = c.onward ? (r.onward.geom ? { type: "LineString", coordinates: r.onward.geom } : await routeLine(pts)) : c.geom ? { type: "LineString", coordinates: c.geom } : await routeLine(pts);
      if (g) { feats.unshift({ type: "Feature", properties: { c: c.onward ? "#111827" : c.color }, geometry: g }); map.getSource("trip")?.setData({ type: "FeatureCollection", features: feats }); }
    }
  }
  const clearMap = () => map.getSource("trip")?.setData(HF.emptyFC());

  // ---------------- UI ----------------
  const panel = h("aside", { class: "tp glass", id: "tp", "aria-label": "נסיעה משותפת" });
  document.body.append(panel);
  // mobile: swipe the panel between full / half / header-only, so the route on the map can be seen (and screenshotted)
  const ORDER = ["peek", "half", "full"];
  const sheet = s => { panel.dataset.sheet = s; };
  (() => {
    let y0 = 0, dy = 0, mine = false, body = null;
    panel.addEventListener("touchstart", e => {
      if (innerWidth > 640) return;
      y0 = e.touches[0].clientY; dy = 0; body = e.target.closest(".tp-b");
      mine = !body || panel.dataset.sheet !== "full" || body.scrollTop <= 0;
    }, { passive: true });
    panel.addEventListener("touchmove", e => {
      if (!mine || innerWidth > 640) return;
      dy = e.touches[0].clientY - y0;
      if (body && panel.dataset.sheet === "full" && dy < 0) { mine = false; return; }   // scrolling the list up
      if (e.target.closest("input, select")) return;
      e.preventDefault();
    }, { passive: false });
    panel.addEventListener("touchend", () => {
      if (!mine || Math.abs(dy) < 40) return;
      const i = ORDER.indexOf(panel.dataset.sheet || "full");
      sheet(ORDER[Math.max(0, Math.min(2, i + (dy < 0 ? 1 : -1)))]);
      mine = false;
    });
  })();
  const btn = $("trip-btn");
  btn.setAttribute("aria-expanded", "false");
  btn.addEventListener("click", () => panel.classList.contains("open") ? close() : open());

  function open(opts = {}) {
    HF.closeCard(); HF.toggleLayers(false); window.HFWeather?.close?.();
    if (opts.plan) { plan = opts.plan; view = "result"; }
    else if (opts.dest) { if (!plan || view === "list") plan = blank(); plan.dest = opts.dest; view = "edit"; result = null; }
    else if (!plan) view = (store.get("hf_trips") || []).length ? "list" : (plan = blank(), "edit");
    panel.classList.add("open"); btn.setAttribute("aria-expanded", "true");
    render();
    if (view === "result") run();
  }
  function close() { panel.classList.remove("open", "picking"); btn.setAttribute("aria-expanded", "false"); pickCb = null; clearMap(); }

  function header(titleEl) {
    return h("div", { class: "tp-h" }, titleEl,
      view !== "list" && h("button", { class: "lnk", type: "button", onclick: () => { if (plan) savePlan(); view = "list"; render(); } }, "הטיולים שלי"),
      h("button", { class: "close", type: "button", "aria-label": "סגירה", style: "position:static", onclick: close },
        Object.assign(document.createElementNS("http://www.w3.org/2000/svg", "svg"), { innerHTML: '<path d="M2 2l10 10M12 2 2 12"/>' })));
  }
  function fixSvg() { panel.querySelectorAll(".close svg").forEach(s => { s.setAttribute("viewBox", "0 0 14 14"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "2"); s.setAttribute("stroke-linecap", "round"); s.style.cssText = "width:12px;height:12px"; }); }

  function render() {
    panel.replaceChildren(h("button", { class: "grab", type: "button", "aria-label": "הגדלה / הקטנה", onclick: () => { const i = ORDER.indexOf(panel.dataset.sheet || "full"); sheet(ORDER[(i + 1) % 3]); } }));
    sheet(view === "result" ? "half" : "full");
    if (view === "list") renderList(); else if (view === "result") renderResult(); else renderEdit();
    fixSvg();
  }

  function renderList() {
    const all = store.get("hf_trips") || [];
    panel.append(header(h("div", { style: "flex:1;font-size:19px;font-weight:700" }, "נסיעה משותפת")));
    const body = h("div", { class: "tp-b" },
      h("p", { style: "font-size:13px;color:var(--muted);margin:0 0 10px;line-height:1.5" }, "מתכננים מי אוסף את מי, איפה נפגשים בדרך ומתי כל אחד יוצא, כדי שכולם יגיעו בזמן."),
      h("button", { class: "primary", type: "button", style: "margin-top:0", onclick: () => { plan = blank(); result = null; view = "edit"; render(); } }, "תכנון נסיעה חדשה"),
      all.length ? h("h4", {}, "טיולים שמורים") : null,
      h("ul", { class: "trips", style: "list-style:none;margin:0;padding:0" }, ...all.map(t => h("li", {},
        h("button", { class: "o", type: "button", onclick: () => { plan = t; view = t.dest ? "result" : "edit"; render(); if (view === "result") run(); } },
          t.title || t.dest?.name || "טיול ללא שם", h("small", {}, `${dayTxt(t.date)} · ${t.time} · ${t.people.length} משתתפים`)),
        h("button", { class: "del", type: "button", "aria-label": "מחיקה", onclick: () => { store.set("hf_trips", all.filter(x => x.id !== t.id)); render(); } }, "×")))));
    panel.append(body);
  }

  function renderEdit() {
    const p = plan;
    panel.append(header(h("input", { value: p.title, placeholder: "שם הטיול", "aria-label": "שם הטיול", oninput: e => p.title = e.target.value })));
    const people = h("div");
    const drawPeople = () => people.replaceChildren(...p.people.map((x, i) => personRow(x, i, drawPeople)));
    drawPeople();
    const body = h("div", { class: "tp-b" },
      h("h4", {}, "יעד"),
      picker(p.dest, v => p.dest = v, "לאן נוסעים? (חניון, מעיין, נקודת התחלה)"),
      h("div", { class: "grid2", style: "margin-top:8px" },
        h("label", {}, h("h4", { style: "margin:0 0 4px" }, "תאריך"), h("input", { type: "date", value: p.date, onchange: e => p.date = e.target.value })),
        h("label", {}, h("h4", { style: "margin:0 0 4px" }, "שעת הגעה ליעד"), h("input", { type: "time", value: p.time, onchange: e => p.time = e.target.value }))),
      h("h4", {}, "נקודת מפגש בדרך (לא חובה)"),
      picker(p.meet, v => { p.meet = v; drawMerge(); drawPeople(); }, "למשל: יד בנימין, לטרון, צומת גולני", { meetFirst: true, optional: true }),
      h("div", { id: "tp-merge" }),
      h("h4", {}, "משתתפים"),
      people,
      h("button", { class: "ghost", type: "button", onclick: () => { p.people.push({ id: uid(), name: "", from: null, car: false, seats: 4, ride: "", at: null, cont: null, drv: "" }); drawPeople(); } }, "+ הוספת משתתף"),
      h("h4", {}, "העדפות דרך"),
      h("label", { style: "display:flex;gap:8px;align-items:center;font-size:14px;margin:4px 0" }, h("input", { type: "checkbox", class: "chk", checked: !!p.tolls, onchange: e => p.tolls = e.target.checked }), "בלי כבישי אגרה (כביש 6, מנהרות הכרמל)"),
      h("label", { style: "display:flex;gap:8px;align-items:center;font-size:14px;margin:4px 0" }, h("input", { type: "checkbox", class: "chk", checked: p.safe !== false, onchange: e => p.safe = e.target.checked }), "לא לעבור בתוך ערים פלסטיניות (שטח A)"),
      h("label", { style: "display:flex;gap:8px;align-items:center;font-size:14px;margin:4px 0" }, h("input", { type: "checkbox", class: "chk", checked: !!p.offroad, onchange: e => p.offroad = e.target.checked }), "לאפשר נסיעה בדרכי עפר ושטח"),
      h("h4", {}, "מרווח לפקקים"),
      h("select", { onchange: e => p.margin = +e.target.value }, ...[0, 10, 15, 25, 40].map(v => h("option", { value: v, selected: v === p.margin }, v ? `+${v}% לזמני הנסיעה` : "בלי מרווח"))),
      h("button", { class: "primary", type: "button", onclick: () => { savePlan(); view = "result"; render(); run(); } }, "חישוב תוכנית"),
      h("div", { class: "note" }, "זמני הנסיעה מחושבים לפי מפת הכבישים של OpenStreetMap, בלי מצב תנועה בזמן אמת. כדאי לבדוק בוויז בבוקר."));
    panel.append(body);
    function drawMerge() {
      const box = $("tp-merge"); if (!box) return;
      box.replaceChildren(p.meet ? h("label", { style: "display:flex;gap:8px;align-items:center;font-size:13px;margin-top:8px" },
        h("input", { type: "checkbox", class: "chk", checked: p.merge, onchange: e => p.merge = e.target.checked }), "במפגש מאחדים רכבים וממשיכים בכמה שפחות רכבים") : "");
    }
    drawMerge();
  }

  function personRow(x, i, redraw) {
    const drivers = plan.people.filter(q => q.car && q.id !== x.id);
    const pickAt = h("div", { style: "margin-top:8px" });
    const drawAt = () => pickAt.replaceChildren(x.car ? "" : h("div", {},
      h("div", { style: "font-size:12px;color:var(--muted);margin-bottom:4px" }, "נקודת איסוף"),
      x.at ? picker(x.at, v => { x.at = v; if (!v) drawAt(); }, "", { optional: true, meetFirst: true })
        : h("div", { class: "pl", role: "button", tabindex: "0", onclick: e => { const pk = picker(null, v => { x.at = v; drawAt(); }, "בחרו נקודת איסוף", { meetFirst: true }); e.currentTarget.replaceWith(pk); pk.querySelector(".pl").click(); } },
            h("span", { class: "pn" }, "מהבית (נקודת היציאה)"), h("span", { class: "plb" }, "נקודה אחרת"))));
    drawAt();
    return h("div", { class: "person" },
      h("div", { class: "top1" },
        h("input", { value: x.name, placeholder: i === 0 ? "השם שלך" : "שם", oninput: e => x.name = e.target.value }),
        plan.people.length > 1 && h("button", { class: "del", type: "button", "aria-label": "הסרה", onclick: () => { plan.people.splice(i, 1); plan.people.forEach(q => { if (q.ride === x.id) q.ride = ""; }); redraw(); } }, "×")),
      picker(x.from, v => x.from = v, "יוצא/ת מ…"),
      h("div", { class: "opts" },
        h("label", {}, h("input", { type: "checkbox", class: "chk", checked: x.car, onchange: e => { x.car = e.target.checked; if (x.car) { x.ride = ""; x.at = null; } redraw(); } }), "עם רכב"),
        x.car ? [h("label", {}, h("input", { type: "checkbox", class: "chk", checked: !x.solo, onchange: e => { x.solo = !e.target.checked; } }), "יכול/ה להצטרף לרכב אחר"),
          h("label", {}, "מקומות פנויים", h("select", { onchange: e => x.seats = +e.target.value }, ...[1, 2, 3, 4, 5, 6].map(n => h("option", { value: n, selected: n === x.seats }, n)))),
          plan.meet && h("label", {}, "מפגש", h("select", { onchange: e => x.via = e.target.value },
            ...[["", "אוטומטי"], ["meet", "דרך המפגש"], ["direct", "ישירות ליעד"]].map(([v, t]) => h("option", { value: v, selected: (x.via || "") === v }, t))))]
          : h("label", {}, "נוסע/ת עם", h("select", { onchange: e => x.ride = e.target.value },
            h("option", { value: "" }, "חלוקה אוטומטית"), ...drivers.map(d => h("option", { value: d.id, selected: d.id === x.ride }, d.name || "נהג ללא שם"))))),
      pickAt);
  }

  // a merge whose exact route turns out much longer than estimated is undone (each driver keeps the own car)
  const noMerge = new Set();
  async function badMerges(r) {
    let bad = false;
    for (const m of r.merges || []) {
      const c = m.B; if (!c.geom) continue;
      const solo = await vRoute([c.d.from, c.direct || !plan.meet ? plan.dest : plan.meet]); if (!solo) continue;
      const k = 1 + plan.margin / 100, extra = c.drive - solo.legs[0] * k;
      if (extra - m.est > 10 * 60 && extra > 15 * 60) { noMerge.add(m.key); bad = true; }
    }
    return bad;
  }
  async function run() {
    noMerge.clear();
    const box = $("tp-res"); if (!box) return;
    box.replaceChildren(h("div", { class: "empty" }, "מחשב מסלולים וזמנים…"));
    try {
      result = await compute(); if (!result.error) await refine(result);
      for (let n = 0; n < 4 && !result.error && await badMerges(result); n++) { result = await compute(); if (!result.error) await refine(result); }
    } catch (e) { result = { error: "החישוב נכשל. בדקו חיבור לרשת ונסו שוב." }; }
    renderResultBody();
  }

  function renderResult() {
    panel.append(header(h("div", { style: "flex:1;min-width:0" },
      h("div", { style: "font-size:19px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, plan.title || plan.dest?.name || "טיול"),
      h("div", { style: "font-size:12px;color:var(--muted)" }, `${plan.dest?.name || ""} · ${dayTxt(plan.date)} · הגעה ${plan.time}`))));
    panel.append(h("div", { class: "peekline" }, "החליקו למעלה לזמנים ולפרטים"), h("div", { class: "tp-b" }, h("div", { id: "tp-res", class: "res" })));
  }

  function renderResultBody() {
    const box = $("tp-res"), r = result; if (!box) return;
    box.replaceChildren();
    if (r.error) { box.append(h("div", { class: "warn" }, r.error), h("button", { class: "primary", type: "button", onclick: () => { view = "edit"; render(); } }, "חזרה לעריכה")); return; }
    drawResult(r);
    // "who am I" → personal card
    const everyone = r.cars.flatMap(c => [c.d, ...c.seq.map(s => s.p)]);
    box.append(h("div", { style: "font-size:12px;color:var(--muted)" }, "מי אני? (לזמן היציאה האישי ולתזכורת)"),
      h("div", { class: "who" }, ...everyone.map(p => h("button", { type: "button", "aria-pressed": String(me === p.id), onclick: () => { me = me === p.id ? "" : p.id; store.set("hf_me_" + plan.id, me); renderResultBody(); } }, dot(p), nm(p)))));
    const pp = me && personPlan(r, me);
    if (pp) {
      const self = pp.role === "pass" && pp.pick?.reach;
      const target = pp.role === "driver" ? pp.next : self ? pp.pick.at : pp.where;
      box.append(h("div", { class: "me" },
        h("div", { style: "font-size:13px;opacity:.8" }, pp.role === "driver" || self ? "יציאה מהבית" : "להיות מוכנים לאיסוף"),
        h("div", { class: "big" }, hhmm(pp.time)),
        h("div", { class: "sub" }, pp.role === "driver"
          ? `מ${pp.where.name}${pp.c.seq.length ? ` · אוספים: ${pp.c.seq.map(s => nm(s.p)).join(", ")}` : ""} · ${plan.meet && !pp.c.direct ? "מפגש ב" + plan.meet.name + " " + hhmm(r.tTarget) : "הגעה " + plan.time}`
          : self ? `נוסעים לבד ל${pp.pick.at.name} וחונים שם · ${nm(pp.c.d)} אוסף/ת אותך ב-${hhmm(pp.pick.time)}`
          : `ב${pp.where.name} · ${nm(pp.c.d)} אוסף/ת אותך`),
        h("div", { class: "acts" },
          h("a", { class: "waze", href: HF.wazeUrl(ll(target)), target: "_blank", rel: "noopener" }, "Waze ל" + (target.name.length > 18 ? "נקודה הבאה" : target.name)),
          h("button", { type: "button", onclick: () => downloadIcs(r, me) }, "תזכורת ביומן"),
          h("a", { href: gcal(r, me), target: "_blank", rel: "noopener" }, "Google Calendar"))));
    }
    for (const w of r.warn) box.append(h("div", { class: "warn" }, w));
    // cars
    for (const c of r.cars) {
      box.append(h("div", { class: "car", style: `--c:${c.color}` },
        h("h5", {}, h("span", {}, dot(c.d), `רכב של ${nm(c.d)}`), h("small", {}, `${c.direct ? "ישירות ליעד · " : ""}${c.seq.length + 1}/${c.seats + 1} · ${durTxt(c.drive)}`)),
        h("div", { class: "stop" }, h("b", {}, hhmm(c.depart)), h("span", {}, `יציאה מ${c.d.from.name}`), h("a", { href: HF.wazeUrl(ll(c.d.from)), target: "_blank", rel: "noopener" }, "Waze")),
        ...c.seq.map(s => h("div", { class: "stop" }, h("b", {}, hhmm(s.time)), h("span", {}, dot(s.p), `איסוף ${nm(s.p)} `, h("span", { class: "w" }, `ב${s.at.name}${s.reach ? ` (יוצא/ת מהבית ${hhmm(leaveOf(s))} ומגיע/ה לבד)` : ""}`)), h("a", { href: HF.wazeUrl(ll(s.at)), target: "_blank", rel: "noopener" }, "Waze"))),
        h("div", { class: "stop" }, h("b", {}, hhmm(c.end)), h("span", {}, plan.meet && !c.direct ? `מפגש ב${plan.meet.name}` : `הגעה ל${plan.dest.name}`), h("a", { href: HF.wazeUrl(ll(plan.meet && !c.direct ? plan.meet : plan.dest)), target: "_blank", rel: "noopener" }, "Waze"))));
    }
    if (r.onward) {
      const o = r.onward;
      box.append(h("div", { class: "car", style: "--c:#111827" },
        h("h5", {}, `מהמפגש ב${plan.meet.name}`, h("small", {}, durTxt(o.drive))),
        h("div", { class: "stop" }, h("b", {}, hhmm(o.leave)), h("span", {}, "ממשיכים יחד"), h("span")),
        ...o.cars.map(x => h("div", { class: "stop" }, h("b", {}), h("span", {}, `רכב של ${nm(x.car.d)}, נוהג/ת ${nm(x.driver)}: `, h("span", { class: "w" }, x.occ.map(nm).join(", "))),
          h("select", { style: "height:30px;width:auto;font-size:12px", "aria-label": "מי נוהג", onchange: e => { x.car.d.drv = e.target.value; savePlan(); run(); } }, ...x.occ.map(p => h("option", { value: p.id, selected: p.id === x.driver.id }, nm(p)))))),
        ...o.parked.map(c => h("div", { class: "stop" }, h("b", {}), h("span", { class: "w" }, `הרכב של ${nm(c.d)} נשאר בחניה`), h("button", { class: "lnk", type: "button", onclick: () => { r.cars.filter(k => !k.direct).forEach(k => k.d.cont = o.cars.some(x => x.car === k) || k === c); savePlan(); run(); } }, "ממשיך"))),
        h("div", { class: "stop" }, h("b", {}, plan.time), h("span", {}, `הגעה ל${plan.dest.name}`), h("a", { href: HF.wazeUrl(ll(plan.dest)), target: "_blank", rel: "noopener" }, "Waze"))));
    }
    if (r.tips.length) box.append(h("h4", {}, "הצעות לשיפור"));
    for (const t of r.tips) box.append(h("div", { class: "tip" }, h("span", {}, t.txt),
      h("button", { class: "lnk", type: "button", onclick: () => { if (t.apply) t.apply(); else t.p.at = { name: t.m.name, lat: t.m.lat, lng: t.m.lng }; savePlan(); run(); } }, t.label || "להחיל")));
    // share & save
    const share = h("div", { class: "share" },
      h("button", { class: "wa", type: "button", onclick: async () => { savePlan(); const url = await linkFor(); open1(`https://wa.me/?text=${encodeURIComponent(summaryText(r, url))}`); } }, "שליחה בוואטסאפ"),
      h("button", { type: "button", onclick: async e => {
        savePlan(); const url = await linkFor(), text = summaryText(r, url);
        if (navigator.share) { try { await navigator.share({ title: plan.title || "טיול", text }); } catch { } return; }
        try { await navigator.clipboard.writeText(text); e.target.textContent = "הועתק"; } catch { }
      } }, "שיתוף / העתקה"),
      h("button", { type: "button", onclick: () => { view = "edit"; render(); } }, "עריכה"),
      h("button", { type: "button", onclick: e => { savePlan(); e.target.textContent = "נשמר"; } }, "שמירה"));
    box.append(share, h("div", { class: "note" },
      `כל אחד פותח את הקישור, בוחר "מי אני", ומקבל את שעת היציאה שלו וקישור לוויז. "תזכורת ביומן" מוסיפה התראה חצי שעה לפני היציאה וערב לפני. `,
      r.est ? "" : `מסלולים וזמני נסיעה: ${r.refined ? "Valhalla" : "OSRM"} (מפת OpenStreetMap, בלי פקקים בזמן אמת)${plan.tolls ? ", בלי כבישי אגרה" : ""}${plan.safe !== false ? ", בלי מעבר בערים פלסטיניות" : ""}${plan.offroad ? "" : ", רק בכבישים סלולים"}. מרווח ${plan.margin}% לפקקים, ${PICK_MIN} דק׳ לכל איסוף${plan.meet ? ` ו-${MEET_MIN} דק׳ התארגנות במפגש` : ""}.`));
  }
  const open1 = url => { const a = h("a", { href: url, target: "_blank", rel: "noopener" }); document.body.append(a); a.click(); a.remove(); };

  // ---------------- opened from a shared link ----------------
  const q = new URLSearchParams(location.search).get("trip");
  if (q) {
    decode(q).then(p => {
      if (!p?.people) throw 0;
      me = store.get("hf_me_" + p.id) || "";
      const go = () => { plan = p; savePlan(); open({ plan: p }); };
      map.loaded() ? go() : map.once("load", go);
      history.replaceState(null, "", location.pathname + location.hash);
    }).catch(() => HF.alertHint("הקישור לטיול פגום או חלקי."));
  }
})();
