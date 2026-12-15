// =====================================================================================
// Weather panel ("מזג אוויר"): three views over the map
//   מכ״ם      – the Israel Meteorological Service radar, live (5-minute frames) or any past date
//   גשם שירד  – rain totals for the last day / week / month / season / year, or any dates (model analysis grid)
//   תחזית     – rain forecast maps of 7 models side by side, and a model comparison for any point
// Radar images: ims.gov.il (shown as a plain <img> over the map, their server has no CORS).
// Rain grid: Open-Meteo (past days come from data/rain/*.json, refreshed daily by a GitHub Action).
// =====================================================================================
(() => {
  const HF = window.HF; if (!HF) return;
  const { map, store } = HF;
  const OM = "https://api.open-meteo.com/v1/forecast";
  const ENS = "https://ensemble-api.open-meteo.com/v1/ensemble";
  const RADAR = "https://ims.gov.il/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_";
  const RB = { n: 34.5318966003582659, e: 37.864813247553009, s: 29.4468656950938161, w: 31.7662931774178858 };   // radar PNG bounds (from ims.gov.il)
  // The public composite is the same product shown by the IMS site. Its
  // page uses these axis-aligned display bounds, not the regular radar bounds.
  const RC = { w: 31.9347389087, s: 29.4373462909, e: 37.8574239563, n: 34.5078463729 };
  const COMPOSITE_URL = "https://ims.gov.il/sites/default/files/ims_data/map_images/radarComposite/radarComposite_";
  const RADAR_SCALE = [[0.1, "#0165ef"], [0.2, "#00c3c9"], [0.7, "#00a09b"], [1.2, "#008c4d"], [2, "#00b02c"], [4, "#01d31c"], [6, "#12f218"], [9, "#7cff21"],
    [13, "#fefd19"], [18, "#ffcf00"], [24, "#ffa800"], [30, "#ff7d01"], [40, "#fb3f00"], [50, "#e10a12"], [100, "#d00078"], [200, "#ff00fe"]];
  const MODELS = [
    ["ecmwf_ifs", "ECMWF", "EC", "אירופי", "#0b6bcb"], ["icon_seamless", "ICON", "ICON", "גרמני", "#dc2626"], ["gfs_seamless", "GFS", "GFS", "אמריקאי", "#15803d"],
    ["ecmwf_aifs025_single", "ECMWF AIFS", "AIFS", "אירופי, בינה מלאכותית", "#7c3aed"]];
  const PT_MODELS = MODELS;   // the point comparison and the maps use the same four models
  // ensembles: many runs of one model, each started a little differently. Four systems, 186 runs together
  const ENS_SETS = [["ecmwf_ifs025", "ECMWF"], ["ncep_gefs_seamless", "GEFS"], ["icon_seamless_eps", "ICON"], ["google_weathernext2_ensemble", "Google"]];
  // rain colours = the IMS radar colour bar, so the maps read like the ones on ims.gov.il
  // colour-blind safe alternative for the maps the site draws itself (viridis, light = little rain, dark = a lot): its lightness
  // rises steadily, so it reads in every kind of colour blindness and even in grey. The live radar pictures keep the IMS colours.
  const CVD_COLORS = ["#fde725", "#d2e21b", "#a5db36", "#7ad151", "#54c568", "#35b779", "#22a884", "#1f988b", "#23888e", "#2a788e", "#31688e", "#39568c", "#414487", "#472d7b", "#481a6c", "#440154"];
  const cvdOn = () => { try { return localStorage.getItem("hf_cvd") === "1"; } catch { return false; } };
  let RAIN_COLORS = cvdOn() ? CVD_COLORS : RADAR_SCALE.map(x => x[1]);
  const SCALES = {
    short: RADAR_SCALE.map(x => x[0]),                                                  // an hour to 3 days: the IMS values themselves
    mid: [0.5, 1, 2, 4, 6, 9, 13, 18, 24, 30, 40, 50, 70, 100, 150, 250],               // a week to a month
    long: [2, 5, 10, 20, 30, 50, 70, 100, 150, 200, 250, 300, 400, 500, 700, 1000] };  // a season or a year
  const CITIES = [["מטולה", 33.28, 35.58], ["קריית שמונה", 33.21, 35.57], ["צפת", 32.96, 35.5], ["מג׳דל שמס", 33.27, 35.77], ["קצרין", 32.99, 35.69], ["נהריה", 33.01, 35.1],
    ["כרמיאל", 32.92, 35.3], ["טבריה", 32.79, 35.53], ["חיפה", 32.8, 34.99], ["נצרת", 32.7, 35.3], ["עפולה", 32.61, 35.29], ["בית שאן", 32.5, 35.5], ["חדרה", 32.44, 34.92],
    ["נתניה", 32.33, 34.86], ["אריאל", 32.1, 35.17], ["תל אביב", 32.08, 34.78], ["מודיעין", 31.9, 35.01], ["ירושלים", 31.78, 35.21], ["יריחו", 31.86, 35.46],
    ["אשדוד", 31.8, 34.65], ["בית שמש", 31.75, 34.99], ["אשקלון", 31.67, 34.57], ["קריית גת", 31.61, 34.77], ["חברון", 31.53, 35.1], ["שדרות", 31.52, 34.6],
    ["עין גדי", 31.46, 35.39], ["באר שבע", 31.25, 34.79], ["ערד", 31.26, 35.21], ["דימונה", 31.07, 35.03], ["ירוחם", 30.99, 34.93], ["מצפה רמון", 30.61, 34.8],
    ["עין יהב", 30.66, 35.24], ["יטבתה", 29.9, 35.06], ["אילת", 29.56, 34.95]];
  const DAYS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
  const DAYS_L = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

  // ---------------- styles (the panel shell reuses .tp from planner.js) ----------------
  const css = document.createElement("style");
  css.textContent = `
  #wx-btn[aria-expanded=true] { background: var(--ink); color: #fff; }
  .wxp .tp-b { padding-bottom: 20px; }
  .wxp .wx-hist-body { min-inline-size: 0; overflow-x: hidden; }
  .wxp .hist-dates label, .wxp .hist-dates input[type="date"] { min-inline-size: 0; max-inline-size: 100%; }
  .wxp .hist-dates input[type="date"] { display: block; inline-size: 100%; }
  @media (max-width: 450px) { .wxp .hist-dates { grid-template-columns: minmax(0,1fr); } }
  .wxp .tabs { margin: 0 16px 10px; }
  .wxp .ctl { display: flex; align-items: center; gap: 8px; margin: 2px 0 8px; }
  .wxp .hist-anim { position: static; margin: 8px 0 4px; padding: 8px 10px 6px; border-radius: 14px; background: rgba(17,24,39,.045); box-shadow: none; height: auto; }
  .wxp .hist-anim input[type=range] { -webkit-appearance: none; appearance: none; display: block; width: 100%; height: 20px; margin: 2px 0 0; background: transparent; direction: ltr; }
  .wxp .hist-anim input[type=range]::-webkit-slider-runnable-track { height: 4px; border-radius: 99px; background: rgba(17,24,39,.14); }
  .wxp .hist-anim input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 8px; height: 18px; margin-top: -7px; border-radius: 4px; background: var(--water); border: 1.5px solid #fff; box-shadow: 0 1px 3px rgba(17,24,39,.25); }
  .wxp .hist-anim .ends { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); direction: ltr; }
  .wxp .hist-anim .r1 { display: flex; align-items: center; gap: 10px; }
  .wxp .hist-anim .rnd { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border: 0; border-radius: 50%; background: var(--water); color: #fff; cursor: pointer; }
  .wxp .hist-anim .rnd svg { width: 12px; height: 12px; }
  .wxp .hist-anim .tt b { font-size: 13.5px; font-weight: 600; }
  .wxp .hist-anim input[type=range]:disabled { opacity: .4; }
  .wxp .hist-anim .tt { display: flex; flex-direction: column; min-width: 0; }
  .wxp .hist-anim .tt small { color: var(--muted); font-size: 12px; }
  .wxp .flow-note { margin-top: 10px; padding: 9px 11px; border-radius: 12px; background: rgba(255,255,255,.08); font-size: 12.5px; line-height: 1.55; opacity: .92; }
  .wxp .flow-note > div + div { margin-top: 4px; }
  .wxp .ctl input[type=range] { flex: 1; min-width: 0; accent-color: var(--water); }
  .wxp input[type=range], .wx-fl input[type=range], .wx-fl .ends { direction: ltr; }   /* time runs left to right everywhere: the earliest on the left, the latest on the right (the user's final choice, v94) */
  .wxp .tm { font-variant-numeric: tabular-nums; font-size: 13px; font-weight: 600; min-width: 8.5em; text-align: center; }
  .wxp .tm small { display: block; font-weight: 400; font-size: 11px; color: var(--muted); }
  .wxp .chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 4px 0 8px; }
  .wxp .chips .chip { cursor: pointer; padding: 6px 11px; font-size: 13px; }
  .wxp .chips .chip[aria-pressed=true] { background: var(--ink); color: #fff; border-color: var(--ink); }
  .wxp .chips .chip i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .wxp .lg { display: flex; direction: ltr; margin: 6px 0 2px; border-radius: 6px; overflow: hidden; }
  .wxp .lg span { flex: 1; height: 8px; }
  .wxp .lgt { position: relative; height: 13px; font-size: 10px; color: var(--muted); font-variant-numeric: tabular-nums; direction: ltr; }
  .wxp .lgt span { position: absolute; top: 1px; transform: translateX(-50%); }
  .wxp .lgt span:first-child { transform: none; }
  .wxp .row2 { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 8px; }
  .wxp .row3 { display: grid; grid-template-columns: minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr); gap: 8px; }
  .wxp label.f h4 { margin: 6px 0 4px; }
  .wxp .stat { display: flex; gap: 8px; margin: 8px 0; }
  .wxp .stat div { flex: 1; background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 8px 10px; }
  .wxp .stat b { display: block; font-size: 21px; font-variant-numeric: tabular-nums; }
  .wxp .stat small { font-size: 11px; color: var(--muted); }
  .wxp .cities { list-style: none; margin: 0; padding: 0; }
  .wxp .fell { list-style: none; margin: 4px 0 0; padding: 0; }
  .wxp .fell button { width: 100%; border: 0; background: none; display: grid; grid-template-columns: 10px minmax(0,1fr) auto; gap: 8px; align-items: center; padding: 6px; border-radius: 8px; font: inherit; color: inherit; text-align: right; cursor: pointer; }
  .wxp .fell button:hover { background: var(--water-soft); }
  .wxp .fell i { width: 10px; height: 10px; border-radius: 50%; }
  .wxp .fell .v { font-size: 12px; color: var(--muted); }
  .wxp .lnk { border: 0; background: none; font: inherit; font-size: 13px; font-weight: 600; color: var(--water, #0b6bcb); padding: 6px; cursor: pointer; }
  .wxp .cities button { width: 100%; border: 0; background: none; display: grid; grid-template-columns: 6.5em minmax(0,1fr) 3.4em; gap: 8px; align-items: center; padding: 5px 6px; border-radius: 8px; font-size: 13px; text-align: right; }
  .wxp .cities button:hover { background: var(--water-soft); }
  .wxp .cities .bar { height: 7px; border-radius: 4px; background: #2a78d6; min-width: 2px; }
  .wxp .cities .v { font-variant-numeric: tabular-nums; color: var(--muted); font-size: 12px; text-align: left; direction: ltr; }
  .wxp .pt { border-radius: 14px; padding: 12px; background: var(--ink); color: #fff; margin: 10px 0; }
  .wxp .pt .big { font-size: 30px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.1; }
  .wxp .pt .sub { font-size: 13px; opacity: .88; margin-top: 4px; line-height: 1.55; }
  .wxp .pt .x { float: left; border: 0; background: rgba(255,255,255,.14); color: #fff; border-radius: 999px; padding: 4px 10px; font-size: 12px; }
  .wxp .an { background: #eef6ff; color: #1e3a8a; border-radius: 10px; padding: 9px 11px; font-size: 13px; line-height: 1.6; margin: 8px 0; }
  .wxp .an b { font-weight: 600; }
  .wxp.hist-local .hist-national { display: none; }
  .wxp .hist-drill { margin-top: 14px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,.16); }
  .wxp .hist-drill-top, .wxp .hist-day-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .wxp .hist-drill-top { margin-bottom: 6px; font-size: 13px; }
  .wxp .hist-drill-top small, .wxp .hist-day-note { color: #c6d3e5; font-size: 11px; line-height: 1.5; }
  .wxp .hist-day-strip { display: flex; gap: 5px; overflow-x: auto; overscroll-behavior-inline: contain; padding: 3px 2px 6px; direction: rtl; }
  .wxp .hist-day-chip, .wxp .hist-back { flex: none; border: 1px solid #536078; color: #fff; background: #202e43; font: inherit; font-size: 11px; padding: 5px 8px; min-height: 32px; border-radius: 8px; cursor: pointer; }
  .wxp .hist-day-chip[aria-pressed=true] { background: #e5f1ff; color: #132842; border-color: #e5f1ff; }
  .wxp .hist-day-chip b { display: block; font-variant-numeric: tabular-nums; font-size: 12px; }
  .wxp .hist-slides { display: grid; grid-template-columns: minmax(0,1fr); overflow: hidden; direction: rtl; }
  .wxp .hist-slide { grid-area: 1 / 1; align-self: start; min-width: 0; transition: transform .22s ease, opacity .22s ease; }
  .wxp .hist-detail { transform: translateX(105%); opacity: 0; pointer-events: none; background: #18263b; border: 1px solid #3a4c65; border-radius: 10px; padding: 8px; }
  .wxp .hist-slides.is-day .hist-overview { transform: translateX(-105%); opacity: 0; pointer-events: none; }
  .wxp .hist-slides.is-day .hist-detail { transform: translateX(0); opacity: 1; pointer-events: auto; }
  .wxp .hist-slide[aria-hidden=true] { max-height: 0; overflow: hidden; padding-block: 0; }
  .wxp .hist-day-head b { font-size: 13px; }
  .wxp .hist-back { padding: 3px 8px; }
  .wxp .hist-day-note { margin-top: 4px; }
  .wxp .hist-chart-hit { display: grid; position: absolute; inset: 0; grid-auto-flow: column; grid-auto-columns: minmax(0,1fr); direction: rtl; }
  .wxp .hist-chart-hit button { color: transparent; background: none; border: 0; padding: 0; border-radius: 4px; cursor: pointer; }
  .wxp .hist-chart-hit button:focus-visible { outline: 2px solid #9dd2ff; outline-offset: -2px; background: #ffffff22; }
  @media (prefers-reduced-motion: reduce) { .wxp .hist-slide { transition: none; } }
  .wxp svg.ch { width: 100%; display: block; overflow: visible; }
  .wxp svg.ch text { font-size: 9px; fill: #6b7280; font-family: inherit; }
  .wxp .mt { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; table-layout: fixed; }
  .wxp .mt th { font-weight: 600; font-size: 10px; color: var(--muted); padding: 3px 0; }
  .wxp .mt th:first-child { width: 3.6em; text-align: right; }
  .wxp .mt td { text-align: center; padding: 4px 0; border-radius: 5px; }
  .wxp .mt td:first-child { text-align: right; font-size: 11px; color: var(--muted); }
  .wxp .mt tr.tot td { font-weight: 700; border-top: 1px solid var(--line); }
  .wxp .minis { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 6px; margin: 8px 0; }
  .wxp .minis button { border: 1px solid var(--line); background: #fff; border-radius: 10px; padding: 4px 2px 3px; font-size: 11px; font-weight: 600; display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .wxp .minis button[aria-pressed=true] { border-color: var(--ink); box-shadow: 0 0 0 1.5px var(--ink); }
  .wxp .minis canvas { width: 100%; height: auto; display: block; }
  .wxp .minis small { font-weight: 400; color: var(--muted); font-size: 10px; font-variant-numeric: tabular-nums; }
  .wxp .sat-st { font-size: 12.5px; color: var(--muted); margin: 2px 0 8px; padding: 6px 10px; border-radius: 10px; background: rgba(11,74,138,.06); }
  .wxp .sat-st:empty { display: none; }
  .wxp .sat-st.wet { color: #0b4a8a; font-weight: 600; background: rgba(1,211,28,.12); }
  .wxp .src { font-size: 11px; color: var(--faint); margin-top: 12px; line-height: 1.55; }
  .wxp .src a, .wxp .lnks a { color: var(--water); text-decoration: none; }
  .wxp .lnks { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
  .wxp .lnks a { border: 1px solid var(--line); background: #fff; border-radius: 999px; padding: 5px 10px; font-size: 12px; font-weight: 500; }
  .wxp .empty { font-size: 13px; color: var(--muted); padding: 10px 0; }
  .wxp .spin { border-color: var(--water); border-top-color: transparent; }
  #wx-radar { position: absolute; left: 0; top: 0; width: 940px; height: 940px; transform-origin: 0 0; pointer-events: none; opacity: .72; display: none; }
  /* v52: on phones the radar starts as a small floating bar (play, time line, range); pull it up for the settings */
  .wx-fl, #wx-lgf { display: none; }
  .wx-sh { flex: none; width: 34px; height: 34px; border: 0; border-radius: 50%; background: rgba(120,120,128,.14); color: inherit; display: grid; place-items: center; cursor: pointer; padding: 0; }
  @media (max-width: 640px) {
    .wxp { transition: height .32s cubic-bezier(.2,.8,.2,1), left .32s, right .32s, bottom .32s, border-radius .32s; }
    .wxp[data-sheet="peek"] { height: calc(178px + env(safe-area-inset-bottom)); }
    .maplibregl-ctrl-bottom-right { bottom: calc(144px + env(safe-area-inset-bottom)); transition: none; }
    .maplibregl-ctrl-bottom-right .maplibregl-ctrl-attrib { position: absolute; right: 0; bottom: 0; }
    .maplibregl-ctrl-bottom-right .maplibregl-ctrl-attrib.maplibregl-compact-show { width: max-content; max-width: calc(100vw - 30px); }   /* the credits button changes height when it opens: it must not push the buttons above it */   /* the map buttons keep one fixed place on a phone, whether the bar is up, put away or not there at all */   /* the bar is centred, full width: the map buttons step up above it */
    .wxp.rdr[data-sheet="peek"] { left: 12px; right: 12px; bottom: calc(28px + env(safe-area-inset-bottom)); height: 84px; border-radius: 20px; padding-bottom: 0;
                                   background: rgba(255,255,255,.74); box-shadow: 0 4px 18px rgba(17,24,39,.13); }
    .wxp.rdr[data-sheet="peek"] > .tp-h, .wxp.rdr[data-sheet="peek"] > .tabs, .wxp.rdr[data-sheet="peek"] > .tp-b { display: none; }
    .wxp.rdr[data-sheet="peek"] > .wx-fl { display: block; }
    .wxp.rdr[data-sheet="peek"] > .grab { height: 16px; }
    .wxp.rdr[data-sheet="peek"] > .grab::after { top: 6px; width: 30px; height: 4px; margin-left: -15px; }
    .wx-fl { padding: 3px 12px 0; }
    .wx-fl .r1 { display: flex; align-items: center; gap: 8px; }
    .wx-fl .rnd { width: 30px; height: 30px; background: var(--water); }
    .wx-fl .rnd svg { width: 11px; height: 11px; }
    .wxp.t-fc .wx-fl .rnd { background: var(--topic); }
    .wxp.t-fc .wx-fl input[type=range]::-webkit-slider-thumb { background: var(--topic); }
    .wxp.t-fc .wx-fl input[type=range]::-moz-range-thumb { background: var(--topic); }
    .wx-fl .tt { flex: 1; min-width: 0; line-height: 1.2; }
    .wx-fl .tt b { display: block; font-size: 13px; font-weight: 600; }
    .wx-fl .tt small { display: block; font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .wx-fl .seg { flex: none; margin: 0; padding: 2px; border-radius: 9px; background: rgba(17,24,39,.06); }
    .wx-fl .seg button { padding: 3px 8px; font-size: 11.5px; font-weight: 500; white-space: nowrap; flex: none; border-radius: 7px; }
    .wx-fl input[type=range] { -webkit-appearance: none; appearance: none; display: block; width: 100%; height: 20px; margin: 2px 0 0; background: transparent; }
    .wx-fl input[type=range]::-webkit-slider-runnable-track { height: 4px; border-radius: 99px; background: linear-gradient(90deg, rgba(17,24,39,.3) 0 1.5px, rgba(17,24,39,.11) 1.5px) 0 0 / calc(100% / 12) 100%; }
    .wx-fl input[type=range]::-moz-range-track { height: 4px; border-radius: 99px; background: linear-gradient(90deg, rgba(17,24,39,.3) 0 1.5px, rgba(17,24,39,.11) 1.5px) 0 0 / calc(100% / 12) 100%; }
    .wx-fl input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 8px; height: 18px; margin-top: -7px; border-radius: 4px; background: var(--water); border: 1.5px solid #fff; box-shadow: 0 1px 3px rgba(17,24,39,.28); }
    .wx-fl input[type=range]::-moz-range-thumb { width: 5px; height: 15px; border-radius: 4px; background: var(--water); border: 1.5px solid #fff; box-shadow: 0 1px 3px rgba(17,24,39,.28); }
    .wx-fl .ends { display: flex; justify-content: space-between; font-size: 10px; color: var(--muted); font-variant-numeric: tabular-nums; margin-top: -3px; }
    /* the rain-rate key: a hairline strip on the right edge, above the map buttons */
    /* the small rain key is one of the map's own buttons column (top of it): same right edge, same white card, and it moves with them */
    #wx-lgf.on { display: flex; flex-direction: row-reverse; align-items: stretch; justify-content: center; gap: 3px; box-sizing: border-box; min-width: 29px; padding: 6px 4px; border-radius: 12px; font-size: 8.5px; line-height: 1; color: var(--muted);
                 background: #fff; box-shadow: var(--shadow); font-variant-numeric: tabular-nums; direction: ltr; pointer-events: none; }
    #wx-lgf.on.up { position: fixed; z-index: 4; right: 10px; margin: 0; }   /* sheet half open: the buttons are under it, the key sits just above the sheet */
    body:has(#card.open) #wx-lgf.on { display: none; }   /* a place card is up */
    body:has(#wxp.open:not(.rdr)[data-sheet="peek"]) .maplibregl-ctrl-bottom-right { bottom: calc(184px + env(safe-area-inset-bottom)); }   /* folded sheet: the buttons stand on it */
    #wx-lgf .st { display: flex; flex-direction: column-reverse; width: 4px; height: 96px; border-radius: 3px; overflow: hidden; }
    #wx-lgf .st span { flex: 1; }
    #wx-lgf .nm { display: flex; flex-direction: column-reverse; justify-content: space-between; text-align: right; }
    #wx-lgf .nm span:last-child { font-size: 7.5px; }
    .wxp .minis { grid-template-columns: repeat(4, minmax(0,1fr)); }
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
  const svgEl = (tag, attrs = {}) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const pad = n => String(n).padStart(2, "0");
  const mm = v => v == null || isNaN(v) ? "—" : v < 10 ? (Math.round(v * 10) / 10).toFixed(1) : String(Math.round(v));
  const SPIN = () => h("span", { class: "spin" });
  // Israel wall-clock parts of a moment, whatever the phone's own time zone
  const IL = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" });
  const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const ilParts = t => { const o = {}; for (const p of IL.formatToParts(new Date(t))) o[p.type] = p.value; return { y: +o.year, m: +o.month, d: +o.day, H: +o.hour, M: +o.minute, wd: WD[o.weekday] }; };
  const ilDate = t => { const p = ilParts(t); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
  // the moment (ms) of an Israel wall-clock date+time
  const ilTime = (date, time = "00:00") => {
    const [y, m, d] = date.split("-").map(Number), [H, M] = time.split(":").map(Number);
    let t = Date.UTC(y, m - 1, d, H, M) - 2 * 3600e3;
    for (let k = 0; k < 2; k++) { const p = ilParts(t); t += (Date.UTC(y, m - 1, d, H, M) - Date.UTC(p.y, p.m - 1, p.d, p.H, p.M)); }
    return t;
  };
  const addDays = (date, n) => { const [y, m, d] = date.split("-").map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return x.toISOString().slice(0, 10); };
  const dayLbl = date => { const [y, m, d] = date.split("-").map(Number); return `${DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}.${m}`; };
  const timeLbl = t => { const p = ilParts(t); return `${pad(p.H)}:${pad(p.M)}`; };
  const fullLbl = t => { const p = ilParts(t); return `יום ${DAYS[p.wd]} ${p.d}.${p.m}.${String(p.y).slice(2)} · ${pad(p.H)}:${pad(p.M)}`; };
  const agoLbl = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 60 ? `לפני ${m} דק׳` : m < 48 * 60 ? `לפני ${Math.floor(m / 60)}:${pad(m % 60)} שע׳` : `לפני ${Math.round(m / 1440)} ימים`; };
  // The country-wide grid is 411 points, and the forecast service counts every point as a request against a daily quota.
  // So a grid answer is kept on the device (Cache API) and reused until it is `ttl` old; a failed fetch falls back to the kept copy.
  async function cachedJSON(url, key, ttl, ms) {
    const K = "https://hf.local/wx/" + key; let c = null, hit = null;
    try { c = await caches.open("hf-data"); hit = await c.match(K); } catch { }
    if (hit && Date.now() - (+hit.headers.get("x-t") || 0) < ttl) return hit.json();
    try {
      const j = await getJSON(url, ms);
      try { await c?.put(K, new Response(JSON.stringify(j), { headers: { "content-type": "application/json", "x-t": String(Date.now()) } })); } catch { }
      return j;
    } catch (e) { if (hit) return hit.json(); throw e; }
  }
  async function getJSON(url, ms = 30000) {
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), ms);
    try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 120)); return await r.json(); }
    finally { clearTimeout(to); }
  }
  const firstSym = () => map.getStyle()?.layers.find(l => l.type === "symbol")?.id;

  // ---------------- state ----------------
  const S = { tab: "radar", open: false, pt: null, marker: null,
    radar: { mode: "live", frames: [], i: 0, play: null, refresh: null, date: "", time: "", span: 3, token: 0 },
    hist: { period: "24h", src: "radar", from: "", to: "", vals: null, info: "" },
    fc: { model: "ecmwf_ifs", mode: "day", day: 0, step: 0, data: null, compare: false, play: null } };

  // ======================================================================================
  // Radar: the IMS PNG is in Web Mercator with fixed corners, so three projected corners give an exact CSS matrix
  // ======================================================================================
  const radarImg = h("img", { id: "wx-radar", alt: "", decoding: "async" });
  map.getCanvas().after(radarImg);
  function placeRadar() {
    if (radarImg.style.display === "none") return;
    const composite = S.radar.active === "composite", B = composite ? RC : RB;
    const size = composite ? 1122 : 940;
    const nw = map.project([B.w, B.n]), ne = map.project([B.e, B.n]), sw = map.project([B.w, B.s]);
    radarImg.style.width = radarImg.style.height = size + "px";
    radarImg.style.transform = `matrix(${(ne.x - nw.x) / size},${(ne.y - nw.y) / size},${(sw.x - nw.x) / size},${(sw.y - nw.y) / size},${nw.x},${nw.y})`;
  }
  map.on("move", placeRadar); map.on("resize", placeRadar);

  // South of about 30.75° the IMS radar (one radar, at Beit Dagan) sees nothing: the beam passes over the clouds.
  // There we show the EUMETSAT H-SAF satellite rain estimate (H60, every 15 minutes, about 30 minutes late), under the radar picture.
  const SAT = { w: 34.2, e: 35.95, s: 29.4, n: 30.75 }, SAT_ID = "wx-sat";
  const merc = (lon, lat) => [lon * 20037508.34 / 180, Math.log(Math.tan((90 + lat) * Math.PI / 360)) * 6378137];
  const satT = t => { const lim = S.radar.mode === "live" ? Date.now() - 40 * 60e3 : Infinity; return Math.floor(Math.min(t, lim) / 900e3) * 900e3; };
  // H60 colours (pale yellow → dark blue, 0–50 mm/h) are read off its legend and repainted in the IMS radar colours,
  // so the south reads like the rest of the map. The tiles allow CORS, so this works in a canvas.
  const H60 = "https://view.eumetsat.int/geoserver/wms?service=WMS&version=1.1.1&layers=msg_fes:h60b&styles=";
  const LEG_X = [[152, 0], [170, 2], [198, 5], [252, 10], [298, 15], [345, 20], [435, 30], [630, 50]];
  let legP = null;
  const legend60 = () => legP ??= (async () => {
    const bm = await createImageBitmap(await (await fetch(H60 + "&request=GetLegendGraphic&layer=msg_fes:h60b&format=image/png")).blob());
    const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext("2d"); x.drawImage(bm, 0, 0);
    const d = x.getImageData(0, 0, bm.width, bm.height).data, out = [];
    for (let px = 150; px < 636; px++) {
      const i = (12 * bm.width + px) * 4; if (d[i + 3] < 200) continue;
      let k = 0; while (k < LEG_X.length - 2 && px > LEG_X[k + 1][0]) k++;
      const [xa, va] = LEG_X[k], [xb, vb] = LEG_X[k + 1];
      out.push([d[i], d[i + 1], d[i + 2], Math.max(0.1, va + (vb - va) * Math.min(1, Math.max(0, (px - xa) / (xb - xa))))]);
    }
    return out;
  })().catch(e => { legP = null; throw e; });
  const radarRGB = mm => { let c = RADAR_SCALE[0][1]; for (const [v, col] of RADAR_SCALE) if (mm >= v) c = col; return [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16)); };
  let satTok = 0;
  async function satShow(t) {
    const tok = ++satTok, ts = satT(t);
    const [x0, y0] = merc(SAT.w, SAT.s), [x1, y1] = merc(SAT.e, SAT.n), W = 240, H = Math.round(240 * (y1 - y0) / (x1 - x0));
    const url = H60 + `&request=GetMap&srs=EPSG:3857&bbox=${x0},${y0},${x1},${y1}&width=${W}&height=${H}&format=image/png&transparent=true&time=${new Date(ts).toISOString()}`;
    const p = ilParts(ts), when = `${pad(p.H)}:${pad(p.M)}`;
    let img, max = 0, wet = 0;
    try {
      const [leg, bm] = await Promise.all([legend60(), fetch(url).then(r => { if (!r.ok) throw 0; return r.blob(); }).then(createImageBitmap)]);
      if (tok !== satTok) return;
      const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); x.drawImage(bm, 0, 0);
      const id = x.getImageData(0, 0, W, H), d = id.data, memo = new Map();
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 40) { d[i + 3] = 0; continue; }
        const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
        let v = memo.get(key);
        if (v == null) { let best = 1e9; for (const [r, g, b, mm] of leg) { const e = (r - d[i]) ** 2 + (g - d[i + 1]) ** 2 + (b - d[i + 2]) ** 2; if (e < best) { best = e; v = mm; } } memo.set(key, v); }
        const [r, g, b] = radarRGB(v); d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 235; wet++; if (v > max) max = v;
      }
      x.putImageData(id, 0, 0); img = c.toDataURL();
    } catch { if (tok !== satTok) return; satStatus(`דרום הערבה ואילת: אין כרגע נתוני לוויין (${when}).`, false); return; }
    satStatus(wet < 3 ? `דרום הערבה ואילת (לוויין, ${when}): לא זוהה אות גשם בלוויין.` : `דרום הערבה ואילת (לוויין, ${when}): יש גשם, עד כ-${max < 1 ? "1" : Math.round(max)} מ״מ לשעה.`, wet >= 3);
    const coordinates = [[SAT.w, SAT.n], [SAT.e, SAT.n], [SAT.e, SAT.s], [SAT.w, SAT.s]];
    const src = map.getSource(SAT_ID);
    if (src) { src.updateImage({ url: img, coordinates }); return; }
    const zone = { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...coordinates, coordinates[0]]] } };
    map.addSource(SAT_ID + "-zone", { type: "geojson", data: zone });
    map.addLayer({ id: SAT_ID + "-zone", type: "fill", source: SAT_ID + "-zone", paint: { "fill-color": "#0b4a8a", "fill-opacity": 0.05 } }, firstSym());
    map.addSource(SAT_ID, { type: "image", url: img, coordinates });
    map.addLayer({ id: SAT_ID, type: "raster", source: SAT_ID, paint: { "raster-opacity": 0.9, "raster-fade-duration": 0 } }, firstSym());
    map.addSource(SAT_ID + "-edge", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[SAT.w, SAT.n], [SAT.e, SAT.n]] } } });
    map.addLayer({ id: SAT_ID + "-edge", type: "line", source: SAT_ID + "-edge", paint: { "line-color": "#0b4a8a", "line-opacity": 0.55, "line-width": 1.4, "line-dasharray": [3, 3] } }, firstSym());
  }
  const satStatus = (txt, wet) => { const e = $("wx-sst"); if (e) { e.textContent = txt; e.classList.toggle("wet", !!wet); } };
  function satHide() { satTok++; satStatus(""); for (const id of [SAT_ID + "-edge", SAT_ID, SAT_ID + "-zone"]) { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); } }
  const radarName = (t, product = "regular") => {
    const p = ilParts(t), name = `${p.y}${pad(p.m)}${pad(p.d)}${pad(p.H)}${pad(p.M)}`;
    return product === "composite" ? `${COMPOSITE_URL}${name}.gif` : `${RADAR}${name}_0.png`;
  };
  const cache = new Map();   // url -> Promise<boolean> (image exists)
  let slow = 0;              // pictures that were given up on because the connection was too slow
  const preload = url => {
    // a picture that is not there yet (or a request the phone froze in the background) must not be remembered:
    // only a picture that really loaded stays in the cache, and nothing waits longer than 9 seconds
    if (!cache.has(url)) {
      const p = new Promise(res => {
        const im = new Image(); let done = false;
        const fin = v => { if (done) return; done = true; clearTimeout(tm); if (!v && cache.get(url) === p) cache.delete(url); res(v); };
        const tm = setTimeout(() => { slow++; fin(false); }, 12000);
        im.onload = () => fin(im.naturalWidth > 0); im.onerror = () => fin(false); im.src = url;
      });
      cache.set(url, p);
    }
    if (cache.size > 400) cache.delete(cache.keys().next().value);
    return cache.get(url);
  };
  async function radarLoad(quiet, fallback = false) {
    const R = S.radar, tok = ++R.token;
    radarPlay(false);
    const product = fallback ? "regular" : R.product || "composite";
    const interval = product === "composite" ? 600e3 : 300e3;
    const switchProduct = R.active !== product;
    let times = [];
    if (R.mode === "live") {
      const now = Math.floor(Date.now() / interval) * interval;
      for (let t = now; t >= now - 150 * 60e3; t -= interval) times.push(t);
      times.reverse();
    } else {
      const end = ilTime(R.date, R.time), span = R.span, step = span <= 1 ? 5 : span <= 3 ? 10 : span <= 6 ? 15 : span <= 12 ? 20 : 30;
      for (let t = end - span * 3600e3; t <= end; t += step * 60e3) times.push(Math.floor(t / interval) * interval);
      times = [...new Set(times)];
    }
    if (!quiet) radarStatus(h("span", {}, SPIN(), " טוען תמונות מכ״ם…"));
    // load in small batches so the first frames show quickly
    const ok = new Array(times.length).fill(null), slow0 = slow;
    let shown = false;
    // "now" starts from the newest pictures, so the current one is on the map first; a chosen time starts from its beginning
    const starts = []; for (let k = 0; k < times.length; k += 8) starts.push(k);
    if (R.mode === "live") { starts.length = 0; for (let e = times.length; e > 0; e -= 8) starts.push(Math.max(0, e - 8)); }
    for (const k of starts) {
      const part = times.slice(k, Math.min(times.length, k + 8)).filter((t, n) => ok[k + n] === null);
      const res = await Promise.all(part.map(t => preload(radarName(t, product))));
      if (tok !== R.token) return;
      part.forEach((t, n) => ok[times.indexOf(t)] = res[n]);
      if (R.mode !== "live" && !shown && res.some(Boolean)) {
        R.active = product; R.fallback = fallback;
        shown = true; R.frames = times.filter((t, n) => ok[n]); radarUI(); radarShow(0);
      }
      // "now": show the newest picture that has arrived so far instead of waiting for all of them
      if (R.mode === "live" && !quiet && res.some(Boolean)) { R.active = product; R.fallback = fallback; R.frames = times.filter((t, n) => ok[n]); radarUI(); radarShow(R.frames.length - 1); }
    }
    const frames = times.filter((t, n) => ok[n]);
    if (product === "composite" && (!frames.length || (R.mode === "live" && Date.now() - frames.at(-1) > 40 * 60e3))) {
      return radarLoad(quiet, true);
    }
    R.active = product; R.fallback = fallback; R.frames = frames;
    if (switchProduct) R.i = 0;
    if (!R.frames.length) {
      radarImg.style.display = "none"; satHide();
      radarStatus(R.mode === "live" ? "אין כרגע תמונות מכ״ם (השירות המטאורולוגי לא זמין או שאין חיבור)." : "אין תמונות מכ״ם לזמן הזה. נסו שעה או תאריך אחר.");
      return;
    }
    radarUI();
    radarShow(R.mode === "live" ? R.frames.length - 1 : Math.min(R.i, R.frames.length - 1));
    radarStatus(fallback ? "המכ״ם המשולב אינו זמין לטווח הזה. מוצג מכ״ם רגיל." : "");
    // some pictures were too slow to arrive: fetch the missing ones again in a moment, quietly
    if (slow > slow0 && !quiet) setTimeout(() => { if (tok === R.token && S.open && S.tab === "radar" && !R.play) radarLoad(true); }, 6000);
  }
  function radarShow(i) {
    const R = S.radar, t = R.frames[i]; if (t == null) return;
    R.i = i;
    radarImg.src = radarName(t, R.active);
    radarImg.style.display = "block"; placeRadar();
    if (R.active === "composite") satHide(); else satShow(t);
    const title = $("wx-radar-title"); if (title) title.textContent = R.active === "composite" ? "מכ״ם משולב" : R.fallback ? "מכ״ם רגיל · גיבוי" : "מכ״ם רגיל";
    for (const id of ["wx-rpos", "wx-fpos"]) { const pos = $(id); if (pos) { pos.max = String(R.frames.length - 1); pos.value = String(i); } }
    const sub = R.mode === "live" ? (i === R.frames.length - 1 ? "עכשיו (" + agoLbl(t) + ")" : agoLbl(t)) : fullLbl(t).split(" · ")[0];
    const tm = $("wx-rtm"); if (tm) tm.replaceChildren(timeLbl(t), h("small", {}, sub));
    const ft = $("wx-ftm"); if (ft) ft.textContent = `${timeLbl(t)} · ${sub}`;
    const f0 = $("wx-f0"), f1 = $("wx-f1"); if (f0) f0.textContent = timeLbl(R.frames[0]); if (f1) f1.textContent = R.mode === "live" ? "עכשיו" : timeLbl(R.frames[R.frames.length - 1]);
  }
  const PLAY = '<svg viewBox="0 0 12 12" fill="currentColor"><path d="M3 1.5v9l7.5-4.5z"/></svg>', PAUSE = '<svg viewBox="0 0 12 12" fill="currentColor"><path d="M2.5 1.5h2.6v9H2.5zM6.9 1.5h2.6v9H6.9z"/></svg>';
  function radarPlay(on) {
    const R = S.radar; clearInterval(R.play); R.play = null;
    for (const id of ["wx-rplay", "wx-fplay"]) { const b = $(id); if (b) { b.innerHTML = on ? PAUSE : PLAY; b.setAttribute("aria-label", on ? "עצירה" : "הפעלה"); } }
    if (on && R.frames.length > 1) {
      if (R.i >= R.frames.length - 1) radarShow(0);
      R.play = setInterval(() => { const n = R.i + 1; if (n >= R.frames.length) { radarShow(0); } else radarShow(n); }, R.frames.length > 40 ? 280 : 450);
    }
  }
  const radarStatus = msg => { const s = $("wx-rst"); if (s) s.replaceChildren(msg || ""); };
  function radarUI() { for (const id of ["wx-rpos", "wx-fpos"]) { const pos = $(id); if (pos) { pos.max = String(Math.max(0, S.radar.frames.length - 1)); pos.disabled = S.radar.frames.length < 2; } } }
  // "now (2 hours)" / "the last 24 hours": shared by the chips in the sheet and the small switch on the floating bar
  function radarRange(v) {
    const R = S.radar;
    if (v === "day") { const now = Date.now(); R.mode = "past"; R.preset = "day"; R.date = ilDate(now); const p = ilParts(now); R.time = `${pad(p.H)}:${pad(p.M - p.M % 5)}`; R.span = 24; R.i = 0; }
    else if (v === "past") { R.mode = "past"; R.preset = "past"; }
    else { R.mode = "live"; R.preset = ""; }
    render(); radarStart();
  }
  // ---------- share picture: the map as it is now (with the rain layer) and what the window says about it ----------
  function shareBtn() { const b = h("button", { class: "wx-sh", type: "button", "aria-label": "שיתוף כתמונה", title: "שיתוף כתמונה", onclick: e => { e.stopPropagation(); share(b); } }); b.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true" style="width:17px;height:17px"><path d="M10 12.5V3m0 0L6.6 6.4M10 3l3.4 3.4M6 9H5a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 5 17h10a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 15 9h-1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'; return b; }
  async function share(btn) {
    if (btn.disabled) return; btn.disabled = true; btn.style.opacity = ".4";
    try {
      await document.fonts?.ready;
      const shot = await HF.snapMap();
      const W = 1080, MH = 1000, PAD = 64, R = W - PAD, FONT = '"Heebo", system-ui, sans-serif';
      const c = document.createElement("canvas"); c.width = W; c.height = MH + 1500;
      const ctx = c.getContext("2d"), setF = (z, w) => ctx.font = `${w} ${z}px ${FONT}`;
      ctx.fillStyle = "#fbfaf6"; ctx.fillRect(0, 0, W, c.height);
      if (shot) {
        const mc = map.getCanvas(), k0 = shot.width / mc.clientWidth, sc = shot.getContext("2d");
        if (S.tab === "radar" && radarImg.style.display !== "none" && radarImg.src) {   // the radar picture lies over the map as an <img>
          const m = (radarImg.style.transform.match(/-?[\d.]+(?:e-?\d+)?/g) || []).map(Number);
          const im = await new Promise(r => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => r(i); i.onerror = () => r(null); i.src = radarImg.src; });
          if (im && m.length === 6) { sc.save(); sc.setTransform(m[0] * k0, m[1] * k0, m[2] * k0, m[3] * k0, m[4] * k0, m[5] * k0); sc.globalAlpha = 0.72; sc.drawImage(im, 0, 0, 940, 940); sc.restore(); }
        }
        const a = W / MH, pr = panel.getBoundingClientRect(), mr = mc.getBoundingClientRect(), shown = panel.classList.contains("open");
        let vx1 = mc.clientWidth, vy1 = mc.clientHeight;
        if (shown) { if (phone.matches) vy1 = Math.max(vy1 * 0.35, pr.top - mr.top); else vx1 = Math.max(vx1 * 0.4, pr.left - mr.left); }
        let sw = Math.min(Math.max(vx1, vy1 * a) * k0, shot.width, shot.height * a); const sh = sw / a;
        const sx = Math.min(Math.max(0, vx1 / 2 * k0 - sw / 2), shot.width - sw), sy = Math.min(Math.max(0, vy1 / 2 * k0 - sh / 2), shot.height - sh);
        ctx.drawImage(shot, sx, sy, sw, sh, 0, 0, W, MH);
        const gr = ctx.createLinearGradient(0, MH - 60, 0, MH); gr.addColorStop(0, "rgba(251,250,246,0)"); gr.addColorStop(1, "#fbfaf6"); ctx.fillStyle = gr; ctx.fillRect(0, MH - 60, W, 60);
      }
      const kick = S.tab === "radar" ? "מכ״ם גשם" : S.tab === "hist" ? "גשם שירד" : "תחזית גשם";
      const chips = [...(panel.querySelector(".tp-b .chips")?.querySelectorAll("[aria-pressed=true]") || [])].map(x => x.textContent.trim()).filter(Boolean);
      const head = S.tab === "radar" ? ($("wx-ftm")?.textContent || "") : S.tab === "fc" ? [$("wx-bttl")?.textContent.replace("תחזית גשם · ", ""), $("wx-btm")?.textContent].filter(Boolean).join(" · ") : chips.join(" · ");
      const ptBox = S.pt && $("wx-pt"), ptLines = ptBox ? ($("wx-area") ? $("wx-area").lastChild.textContent + "\n" : "") .concat(ptBox.innerText).split("\n").map(x => x.replace(/\s+/g, " ").trim()).filter(x => x && !/^[✕×]$|^\d{1,2}:\d{2}$|^[\d.]+( מ״מ)?$/.test(x)).slice(0, 8) : [];
      const fit = t => { while (ctx.measureText(t).width > W - 2 * PAD && t.length > 10) t = t.slice(0, -2); return t; };
      ctx.direction = "rtl"; ctx.textAlign = "right";
      let y = MH + 50;
      setF(30, 700); ctx.fillStyle = "#0b6bcb"; ctx.fillText(kick, R, y);
      HF.datePill(ctx, HF.hebDate(), PAD, y, FONT);
      if (S.keep?.name) { y += 72; setF(54, 800); ctx.fillStyle = "#1d1d1f"; ctx.fillText(fit(S.keep.name), R, y); }
      if (head) { y += S.keep?.name ? 50 : 66; setF(S.keep?.name ? 32 : 46, S.keep?.name ? 500 : 800); ctx.fillStyle = S.keep?.name ? "#55555c" : "#1d1d1f"; ctx.fillText(fit(head), R, y); }
      // colour scale: the one the window shows (the radar has its own)
      const lg = S.tab === "radar" ? null : panel.querySelector(".tp-b .lg");
      const cols = S.tab === "radar" ? RADAR_SCALE.map(x => x[1]) : lg ? [...lg.children].map(x => x.style.background) : [];
      const nums = S.tab === "radar" ? RADAR_SCALE.map((x, i) => i % 3 === 0 ? [i / RADAR_SCALE.length, String(x[0])] : null).filter(Boolean)
        : lg ? [...(lg.nextElementSibling?.children || [])].map(x => [parseFloat(x.style.left) / 100, x.textContent]) : [];
      if (cols.length) {
        y += 44; const bw = (W - 2 * PAD) / cols.length;
        ctx.save(); ctx.beginPath(); ctx.roundRect(PAD, y, W - 2 * PAD, 20, 10); ctx.clip(); cols.forEach((cl, i) => { ctx.fillStyle = cl; ctx.fillRect(PAD + i * bw, y, bw + 1, 20); }); ctx.restore();
        y += 48; setF(22, 500); ctx.fillStyle = "#6b6b70"; ctx.direction = "ltr"; ctx.textAlign = "center";
        for (const [f, t] of nums) ctx.fillText(t, PAD + f * (W - 2 * PAD), y);
        ctx.textAlign = "left"; ctx.direction = "rtl"; ctx.textAlign = "right"; setF(22, 400); ctx.fillText("מ״מ", R, y + 30); y += 30;
      }
      const D = S.tab === "hist" && S.pt && $("wx-pt")?.classList.contains("pt") && S.share;
      if (D) {
        const x0 = PAD - 24, cw = W - 2 * x0, ch = D.rows.length > 1, ttl = !S.keep?.name && D.title;
        const hgt = (ttl ? 62 : 14) + 110 + D.subs.length * 42 + (ch ? 34 + 220 + 50 : 0) + 34;
        y += 36; ctx.save(); ctx.shadowColor = "rgba(17,24,39,.13)"; ctx.shadowBlur = 34; ctx.shadowOffsetY = 10; ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.roundRect(x0, y, cw, hgt, 38); ctx.fill(); ctx.restore();
        let yy = y + (ttl ? 62 : 14);
        if (ttl) { setF(32, 700); ctx.fillStyle = "#1d1d1f"; ctx.fillText(fit(D.title), R, yy); }
        yy += 110; setF(100, 800); ctx.fillStyle = "#0b6bcb"; ctx.direction = "ltr"; ctx.fillText(D.big, R, yy); const bw = ctx.measureText(D.big).width; ctx.direction = "rtl";
        setF(30, 500); ctx.fillStyle = "#55555c"; ctx.fillText(D.unit, R - bw - 18, yy);
        for (const t of D.subs) { yy += 42; setF(26, 400); ctx.fillStyle = "#55555c"; ctx.fillText(fit(t), R, yy); }
        if (ch) {
          yy += 34; const cx = PAD, cwid = W - 2 * PAD, H0 = 220, n = D.rows.length, b = cwid / n, mx = Math.max(1, ...D.rows.map(r => r.v || 0));
          ctx.strokeStyle = "#ece9e0"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, yy + H0 + 1); ctx.lineTo(cx + cwid, yy + H0 + 1); ctx.stroke();
          D.rows.forEach((r, k) => {
            const v = r.v || 0, hh = Math.max(r.v == null ? 3 : v > 0.05 ? 4 : 0, v / mx * H0), x = cx + cwid - (k + 1) * b + b * 0.15, bwid = Math.max(2, b * 0.7);
            if (hh) { ctx.globalAlpha = r.part ? 0.6 : 1; ctx.fillStyle = r.v == null ? "#e6e3da" : colorOf(v, SCALES[r.month ? "long" : r.hour ? "short" : "mid"]) || "#4aa6e8"; ctx.beginPath(); ctx.roundRect(x, yy + H0 - hh, bwid, hh, Math.min(6, bwid / 2)); ctx.fill(); ctx.globalAlpha = 1; }
            const every = n <= 8 ? 1 : n <= 31 ? (r.hour ? 6 : 7) : n <= 92 ? 14 : 1;
            if (k % every === 0 || k === n - 1) {
              let t; if (r.hour) t = timeLbl(r.d); else { const [yr, m, d] = r.d.split("-").map(Number); t = r.month ? `${m}/${String(yr).slice(2)}` : n <= 8 ? dayLbl(r.d) : `${d}.${m}`; }
              setF(20, 400); ctx.fillStyle = "#8a8a90"; ctx.textAlign = "center"; ctx.fillText(t, x + bwid / 2, yy + H0 + 32); ctx.textAlign = "right";
            }
          });
          setF(20, 500); ctx.fillStyle = "#8a8a90"; ctx.textAlign = "left"; ctx.fillText(`${mm(mx)} מ״מ`, cx, yy + 4); ctx.textAlign = "right";
        }
        y += hgt;
      } else if (ptLines.length) {
        y += 30; ctx.strokeStyle = "#ebe7dc"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(R, y); ctx.stroke(); y += 14;
        ptLines.forEach((t, i) => { y += i ? 44 : 50; setF(i ? 28 : 34, i ? 400 : 700); ctx.fillStyle = i ? "#55555c" : "#1d1d1f"; ctx.fillText(fit(t), R, y); });
      }
      y += 56; setF(22, 400); ctx.fillStyle = "#8a8a90"; ctx.fillText(S.tab === "fc" ? "תחזית מודלים, לא תחזית רשמית. בדקו התרעות לפני יציאה." : "לפי מכ״ם ותחנות השירות המטאורולוגי. הערכה, לא מדידה רשמית.", R, y);
      y += 34; ctx.strokeStyle = "#e6e3da"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(R, y); ctx.stroke();
      y += 44; setF(28, 700); ctx.fillStyle = "#1d1d1f"; ctx.fillText("מפת שטח ואגני ניקוז", R, y);
      setF(26, 400); ctx.fillStyle = "#6b6b70"; ctx.textAlign = "left"; ctx.direction = "ltr"; ctx.fillText("meir9884.github.io/hiking-map", PAD, y);
      const out = document.createElement("canvas"); out.width = W; out.height = y + 40; out.getContext("2d").drawImage(c, 0, 0);
      const blob = await new Promise(r => out.toBlob(r, "image/jpeg", 0.9));
      const title = [kick, S.keep?.name].filter(Boolean).join(" · "), file = new File([blob], kick.replace(/[״ ]/g, "-") + ".jpg", { type: "image/jpeg" });
      const url = location.href.split("?")[0], text = [title, head, ...(D ? [D.title && !S.keep?.name ? D.title : "", `${D.big} ${D.unit}`, ...D.subs] : ptLines.slice(0, 6)), url].filter(Boolean).join("\n");
      
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title, text });
      else if (navigator.share) await navigator.share({ title, text, url });
      else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    } catch (e) { if (e?.name !== "AbortError") console.warn("share", e); }
    btn.disabled = false; btn.style.opacity = "";
  }
  function floatBar() {
    const R = S.radar, day = R.mode === "past" && R.preset === "day";
    const bar = h("div", { class: "wx-fl" },
      h("div", { class: "r1" },
        h("button", { class: "rnd", id: "wx-fplay", type: "button", "aria-label": "הפעלה", onclick: () => radarPlay(!R.play) }),
        h("div", { class: "tt" }, h("b", {id:"wx-radar-title"}, "מכ״ם גשם"), h("small", { id: "wx-ftm" }, "טוען…")),
        shareBtn(),
        h("div", { class: "seg" },
          h("button", { type: "button", "aria-pressed": String(R.mode === "live"), onclick: () => radarRange("live") }, "שעתיים"),
          h("button", { type: "button", "aria-pressed": String(day), onclick: () => radarRange("day") }, "24 שע׳"))),
      h("input", { type: "range", id: "wx-fpos", min: "0", max: "0", value: "0", "aria-label": "זמן", oninput: e => { radarPlay(false); radarShow(+e.target.value); } }),
      h("div", { class: "ends" }, h("span", { id: "wx-f0" }), h("span", { id: "wx-f1" })));
    bar.querySelector(".rnd").innerHTML = R.play ? PAUSE : PLAY;
    return bar;
  }
  // the model forecast rests as the same kind of bar: day or 3-hour step on the time line, the model and the rest in the sheet
  function fcBar() {
    const C = S.fc;
    const bar = h("div", { class: "wx-fl" },
      h("div", { class: "r1" },
        h("button", { class: "rnd", id: "wx-bplay", type: "button", "aria-label": "הפעלה", onclick: () => fcPlay(!C.play) }),
        h("div", { class: "tt" }, h("b", { id: "wx-bttl" }, "תחזית גשם"), h("small", { id: "wx-btm" }, "טוען…")),
        shareBtn(),
        h("div", { class: "seg" }, ...[["3h", "3 שע׳"], ["day", "ימים"]].map(([v, t]) =>
          h("button", { type: "button", "aria-pressed": String(C.mode === v), onclick: () => { C.mode = v; fcPlay(false); render(); } }, t)))),
      h("input", { type: "range", id: "wx-bpos", min: "0", max: "0", value: "0", "aria-label": "זמן", oninput: e => { fcPlay(false); if (C.mode === "day") C.day = +e.target.value; else C.step = +e.target.value; drawFc(); } }),
      h("div", { class: "ends" }, h("span", { id: "wx-b0" }), h("span", { id: "wx-b1" })));
    bar.querySelector(".rnd").innerHTML = C.play ? PAUSE : PLAY;
    return bar;
  }
  function fcBarSync(win) {
    const C = S.fc, p = $("wx-bpos"); if (!p) return;
    const day = C.mode === "day", list = day ? C.W.days : C.W.steps, shortDay = t => fullLbl(t).split(" · ")[0].replace(/\.\d\d$/, "");
    p.max = String(list.length - 1); p.value = String(day ? C.day : C.step); p.disabled = list.length < 2;
    $("wx-bttl").textContent = `תחזית גשם · ${C.model === "mean" ? (C.cosmoUsed ? "ממוצע · COSMO ×2" : "ממוצע") : modelName(C.model)}`;
    $("wx-btm").textContent = day ? (win.d === "all" ? (C.model === COSMO ? "סך הכול לטווח COSMO" : "סך הכול לכל השבוע") : `${win.lbl}${/^יום/.test(win.lbl) ? "" : " · " + shortDay(win.t1 - 3600e3)}`) : `${shortDay(win.t0)} · מ-${timeLbl(win.t0)} עד ${timeLbl(win.t1)}`;
    $("wx-b0").textContent = day ? "היום" : timeLbl(list[0].t0);
    $("wx-b1").textContent = day ? (C.model === COSMO ? "סוף הטווח" : "כל השבוע") : shortDay(list[list.length - 1].t0);
  }
  // tiny rain-rate key next to the floating bar (the full legend is in the sheet)
  const lgf = h("div", { id: "wx-lgf", class: "maplibregl-ctrl" }, h("div", { class: "st" }, ...RADAR_SCALE.map(x => h("span", { style: `background:${x[1]}` }))),
    h("div", { class: "nm" }, ...["0.1", "2", "13", "50", "מ״מ"].map(t => h("span", {}, t))));
  const lgfHome = () => { const c = document.querySelector(".maplibregl-ctrl-bottom-right"); if (c && c.firstChild !== lgf) c.prepend(lgf); else if (!c && !lgf.parentNode) document.body.append(lgf); };
  lgfHome();
  function syncFloat() {
    // radar: mm per hour; rain that fell / forecast: the scale of the field that is on the map now (it changes with the period)
    const sc = S.tab === "radar" ? SCALES.short : S.field && S.tab !== "radar" ? S.field.scale : null;
    const on = S.open && !!sc, shown = panel.classList.contains("open");
    if (sc) { const f = v => v >= 1000 ? (v / 1000) + "k" : String(v); lgf.lastChild.replaceChildren(...[f(sc[0]), f(sc[4]), f(sc[8]), f(sc[13]), "מ״מ"].map(t => h("span", {}, t))); }
    // only while the sheet is folded or put away: once it is raised, its own full colour key is the one to read
    lgfHome(); lgf.style.bottom = ""; lgf.classList.remove("up");
    lgf.classList.toggle("on", on && (!shown || panel.dataset.sheet === "peek"));
    lgf.classList.toggle("low", on && !shown);
  }
  function radarStop() { radarPlay(false); clearInterval(S.radar.refresh); S.radar.refresh = null; S.radar.token++; radarImg.style.display = "none"; satHide(); }
  function radarStart() {
    radarStop();
    radarLoad();
    if (S.radar.mode === "live") S.radar.refresh = setInterval(() => { if (!S.radar.play) radarLoad(true); }, 5 * 60e3);
    if (map.getZoom() > 9.5 && !S.keep) map.easeTo({ zoom: 8.3 });
  }

  document.addEventListener("visibilitychange", () => { if (!document.hidden && S.open && S.tab === "radar" && S.radar.mode === "live" && !S.radar.play) radarLoad(true); });

  function renderRadar(body) {
    const R = S.radar;
    if (!R.date) { const now = Date.now() - 86400e3; R.date = ilDate(now); const p = ilParts(now); R.time = `${pad(p.H)}:00`; }
    const ctl = h("div", { class: "ctl" },
      h("button", { class: "rnd", id: "wx-rplay", type: "button", "aria-label": "הפעלה", onclick: () => radarPlay(!R.play) }),
      h("input", { type: "range", id: "wx-rpos", min: "0", max: "0", value: "0", "aria-label": "זמן", oninput: e => { radarPlay(false); radarShow(+e.target.value); } }),
      h("div", { class: "tm", id: "wx-rtm" }, "—"));
    ctl.firstChild.innerHTML = PLAY;
    const mode = h("div", { class: "chips" },
      ...[["live", "עכשיו (שעתיים)"], ["day", "24 השעות האחרונות"], ["past", "תאריך ושעה אחרים…"]].map(([v, t]) => h("button", { class: "chip", type: "button",
        "aria-pressed": String(v === "day" ? R.mode === "past" && R.preset === "day" : v === "past" ? R.mode === "past" && R.preset !== "day" : R.mode === "live"), onclick: () => radarRange(v) }, t)));
    body.append(h("div", {class:"seg", style:"margin:0 0 8px"}, ...[["composite", "מכ״ם משולב"], ["regular", "מכ״ם רגיל"]].map(([v,t]) =>
      h("button", {type:"button", "aria-pressed":String((R.product || "composite") === v), onclick:() => {
        if ((R.product || "composite") === v) return;
        radarStop(); R.frames = []; R.i = 0; R.product = v; render(); radarStart();
      }}, t))));
    body.append(ctl, h("div", { id: "wx-rst", class: "empty", style: "padding:0 0 4px" }), h("div", { id: "wx-sst", class: "sat-st" }), mode);
    if (R.mode === "past" && R.preset !== "day") {
      const go = () => { R.i = 0; radarStart(); };
      body.append(h("div", { class: "row3" },
        h("label", { class: "f" }, h("h4", {}, "תאריך"), h("input", { type: "date", value: R.date, max: ilDate(Date.now()), onchange: e => { R.date = e.target.value; go(); } })),
        h("label", { class: "f" }, h("h4", {}, "עד השעה"), h("input", { type: "time", step: "300", value: R.time, onchange: e => { R.time = e.target.value; go(); } })),
        h("label", { class: "f" }, h("h4", {}, "כמה זמן"), h("select", { onchange: e => { R.span = +e.target.value; go(); } },
          ...[[1, "שעה"], [3, "3 שעות"], [6, "6 שעות"], [12, "12 שעות"], [24, "יממה"]].map(([v, t]) => h("option", { value: String(v), selected: R.span === v }, t))))),
        h("div", { class: "chips", style: "margin-top:8px" },
          ...[["אתמול", 1], ["לפני 3 ימים", 3], ["לפני שבוע", 7], ["לפני חודש", 30], ["לפני שנה", 365]].map(([t, n]) => h("button", { class: "chip", type: "button", onclick: () => {
            R.date = addDays(ilDate(Date.now()), -n); if (R.span < 12) R.span = 12; render(); go(); } }, t))));
    }
    body.append(legend(RADAR_SCALE.map(x => x[1]), RADAR_SCALE.map(x => x[0]), "עוצמת גשם (מ״מ לשעה)"),
      cosmoLive ? h("button", {class:"lnk", type:"button", onclick:() => { S.fc.model = COSMO; open("fc"); }}, "לתחזית גשם COSMO-IL ↗") : null);
    body.append(h("div", { class: "src" }, "מכ״ם הגשם של ",
      h("a", { href: "https://ims.gov.il/he/RadarSatellite", target: "_blank", rel: "noopener" }, "השירות המטאורולוגי ↗"),
      ". המשולב מקבץ מכ״מים ומדי גשם (עדכון כל 10 דקות); הרגיל מתעדכן כל 5 דקות. אלה תמונות של גשם שנצפה, לא תחזית. העיבוד והתצוגה אינם באחריות השמ״ט."),
      h("div", { class: "src" }, "מדרום לקו המקווקו (הערבה, אילת ודרום הנגב) המכ״ם לא רואה, ושם מוצגת הערכת גשם מ",
        h("a", { href: "https://view.eumetsat.int", target: "_blank", rel: "noopener" }, "לוויין EUMETSAT ↗"),
        ": כל 15 דקות, באיחור של כחצי שעה, פחות מדויקת מהמכ״ם מוצגת באותם צבעים של המכ״ם."));
  }

  // ======================================================================================
  // Grid (history + forecast): about 400 points, every 0.1°, over Israel
  // ======================================================================================
  let gridP = null;
  const loadGrid = () => gridP ??= getJSON("data/wxgrid.json").then(g => {
    g.pts = g.idx.map(k => [+(g.lat0 + Math.floor(k / g.nx) * g.step).toFixed(2), +(g.lon0 + (k % g.nx) * g.step).toFixed(2)]);
    g.pos = new Map(g.idx.map((k, n) => [k, n]));
    return g;
  });
  const latlonQS = g => `latitude=${g.pts.map(p => p[0]).join(",")}&longitude=${g.pts.map(p => p[1]).join(",")}`;
  // value at any point: bilinear between the grid points that exist
  function sample(g, vals, lat, lon) {
    const fj = (lat - g.lat0) / g.step, fi = (lon - g.lon0) / g.step, j = Math.floor(fj), i = Math.floor(fi), dy = fj - j, dx = fi - i;
    let s = 0, w = 0;
    for (const [jj, ii, ww] of [[j, i, (1 - dx) * (1 - dy)], [j, i + 1, dx * (1 - dy)], [j + 1, i, (1 - dx) * dy], [j + 1, i + 1, dx * dy]]) {
      if (ii < 0 || ii >= g.nx || jj < 0 || jj >= g.ny) continue;
      const n = g.pos.get(jj * g.nx + ii); if (n == null || vals[n] == null || isNaN(vals[n])) continue;
      s += vals[n] * ww; w += ww;
    }
    return w > 0.15 ? s / w : null;
  }
  const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const latOf = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  const colorOf = (v, scale) => { if (v == null || v < scale[0]) return null; let k = 0; while (k < scale.length - 1 && v >= scale[k + 1]) k++; return RAIN_COLORS[k]; };
  const hex = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  let RGB = RAIN_COLORS.map(hex);
  function setCvd(on) {
    try { localStorage.setItem("hf_cvd", on ? "1" : "0"); } catch { }
    RAIN_COLORS = on ? CVD_COLORS : RADAR_SCALE.map(x => x[1]); RGB = RAIN_COLORS.map(hex);
    if (S.open && S.tab !== "radar") render();   // the rain that fell / forecast map is drawn again in the new colours
  }
  const textOn = c => { const [r, g, b] = hex(c); return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#111827" : "#fff"; };
  // draw the field into a canvas in Web Mercator (rows), clipped to the outline
  function paint(g, vals, scale, W, opt = {}) {
    const w0 = g.lon0 - g.step / 2, e0 = g.lon0 + (g.nx - 0.5) * g.step, s0 = g.lat0 - g.step / 2, n0 = g.lat0 + (g.ny - 0.5) * g.step;
    const yN = mercY(n0), yS = mercY(s0), H = Math.round(W * (yN - yS) / ((e0 - w0) * Math.PI / 180));
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const cx = cv.getContext("2d"), img = cx.createImageData(W, H), D = img.data;
    for (let r = 0; r < H; r++) {
      const lat = latOf(yN - (r + 0.5) / H * (yN - yS));
      for (let c = 0; c < W; c++) {
        const lon = w0 + (c + 0.5) / W * (e0 - w0), v = sample(g, vals, lat, lon);
        if (v == null || v < scale[0]) continue;
        let k = 0; while (k < scale.length - 1 && v >= scale[k + 1]) k++;
        const o = (r * W + c) * 4, [R, G, B] = RGB[k]; D[o] = R; D[o + 1] = G; D[o + 2] = B; D[o + 3] = 230;
      }
    }
    cx.putImageData(img, 0, 0);
    const path = () => { cx.beginPath(); g.outline.forEach(([lon, lat], k) => { const x = (lon - w0) / (e0 - w0) * W, y = (yN - mercY(lat)) / (yN - yS) * H; k ? cx.lineTo(x, y) : cx.moveTo(x, y); }); cx.closePath(); };
    cx.globalCompositeOperation = "destination-in"; path(); cx.fill();
    if (opt.mini) {   // small comparison map: grey land under the colours, a thin border on top
      cx.globalCompositeOperation = "destination-over"; path(); cx.fillStyle = "#eef0f2"; cx.fill();
      cx.globalCompositeOperation = "source-over"; path(); cx.strokeStyle = "rgba(17,24,39,.35)"; cx.lineWidth = 1; cx.stroke();
      for (const [nm, la, lo] of [["", 32.08, 34.78], ["", 31.78, 35.21], ["", 32.8, 34.99], ["", 31.25, 34.79], ["", 29.56, 34.95]]) {
        cx.beginPath(); cx.arc((lo - w0) / (e0 - w0) * W, (yN - mercY(la)) / (yN - yS) * H, 1.6, 0, 7); cx.fillStyle = "#111827"; cx.fill();
      }
    }
    cv.bounds = [[w0, n0], [e0, n0], [e0, s0], [w0, s0]];
    return cv;
  }
  // a field is either the model grid {kind:"g", g, vals} or the radar raster {kind:"r", w, h, corners, vals}
  function rasterXY(F, lat, lon) {
    const [[w0, n0], [e0], , [, s0]] = [F.corners[0], F.corners[1], F.corners[2], F.corners[3]];
    return [(lon - w0) / (e0 - w0) * F.w, (mercY(n0) - mercY(lat)) / (mercY(n0) - mercY(s0)) * F.h];
  }
  function fSample(F, vals, lat, lon, smooth = true) {
    if (F.kind === "g") return sample(F.g, vals, lat, lon);
    const [x, y] = rasterXY(F, lat, lon).map(Math.floor);
    if (x < 0 || y < 0 || x >= F.w || y >= F.h) return null;
    if (!smooth || x === 0 || y === 0 || x === F.w - 1 || y === F.h - 1) return vals[y * F.w + x];
    let s = 0;   // 3×3 pixels, about 2 km
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += vals[(y + j) * F.w + x + i];
    return s / 9;
  }
  function rasterCanvas(F, vals, scale) {
    const cv = document.createElement("canvas"); cv.width = F.w; cv.height = F.h;
    const cx = cv.getContext("2d"), img = cx.createImageData(F.w, F.h), D = img.data;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i]; if (!(v >= scale[0])) continue;
      let k = 0; while (k < scale.length - 1 && v >= scale[k + 1]) k++;
      const o = i * 4, [R, G, B] = RGB[k]; D[o] = R; D[o + 1] = G; D[o + 2] = B; D[o + 3] = 235;
    }
    cx.putImageData(img, 0, 0);
    cv.bounds = F.corners;
    return cv;
  }
  function showField(F, vals, scale) {
    const cv = F.kind === "g" ? paint(F.g, vals, scale, 240) : rasterCanvas(F, vals, scale);
    const url = cv.toDataURL("image/png");
    const src = map.getSource("wx-grid");
    if (src) src.updateImage({ url, coordinates: cv.bounds });
    else {
      map.addSource("wx-grid", { type: "image", url, coordinates: cv.bounds });
      map.addLayer({ id: "wx-grid", type: "raster", source: "wx-grid", paint: { "raster-opacity": 0.75, "raster-fade-duration": 0, "raster-resampling": F.kind === "g" ? "linear" : "nearest" } }, firstSym());
    }
    S.field = { F, vals, scale };
    areaSync(); syncFloat();
  }
  // a basin was opened from its card: the mean and the peak of the field that is on the map now, inside the basin
  // the points that stand for what is chosen: a grid inside a basin, the vertices along a stream ([lat, lng])
  function keepPts(K) {
    if (K.pts) return K.pts;
    const pts = [];
    if (K.lines?.length) {
      const all = K.lines.flat(), st = Math.max(1, Math.floor(all.length / 400));
      for (let i = 0; i < all.length; i += st) pts.push([all[i][1], all[i][0]]);
    } else if (K.polys?.length) {
      const rings = K.polys.flatMap(g => g.type === "Polygon" ? g.coordinates : g.coordinates.flat());
      let x0 = 180, y0 = 90, x1 = -180, y1 = -90; for (const r of rings) for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const n = 40, dx = (x1 - x0) / n, dy = (y1 - y0) / n;
      for (let j = 0; j < n; j++) { const y = y0 + (j + .5) * dy, xs = [];
        for (const r of rings) for (let i = 0, k = r.length - 1; i < r.length; k = i++) { const a = r[i], b = r[k]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); }
        xs.sort((a, b) => a - b);
        for (let i = 0; i < n; i++) { const x = x0 + (i + .5) * dx; let c = 0; for (const q of xs) if (q < x) c++; if (c & 1) pts.push([y, x]); } }
    }
    return K.pts = pts;
  }
  const agg = (F, vals, pts, smooth = true) => { let sum = 0, cnt = 0, max = 0; for (const [la, lo] of pts) { const v = fSample(F, vals, la, lo, smooth); if (v == null) continue; sum += v; cnt++; if (v > max) max = v; } return cnt ? { mean: sum / cnt, max } : null; };
  const areaWord = K => K.kind === "stream" ? "לאורך הנחל" : "בכל האגן";
  // the forecast window: the mean and the peak of the field that is on the map now, over the chosen basin / stream
  function areaSync() {
    $("wx-area")?.remove();
    const pt = $("wx-pt"), K = S.keep, fd = S.field; if (!pt || !K || !fd || S.tab !== "fc") return;
    const A = keepPts(K).length && agg(fd.F, fd.vals, K.pts); if (!A) return;
    pt.before(h("div", { id: "wx-area", class: "pt", style: "margin-bottom:8px" }, h("b", {}, K.name), h("div", { class: "sub" }, `ממוצע ${areaWord(K)}: ${mm(A.mean)} מ״מ · הנקודה הגשומה ביותר: ${mm(A.max)} מ״מ`)));
  }
  // the heading of the place box: the chosen basin / stream, or for a pin "near X · drains to basin Y"
  function placeTitle(lat, lng, withName) {
    const K = S.keep, el = h("div", { style: "font-size:13px;font-weight:600;opacity:.92" });
    if (K && withName) { el.textContent = K.name; return el; }
    const c = nearCity(lat, lng); el.textContent = c ? "ליד " + c : "נקודה במפה";
    if (S.share) S.share.title = el.textContent;
    HF.basinName?.({ lat, lng }).then(n => { if (!n || S.pt?.lat !== lat) return; el.textContent += ` · מתנקז ל${/^אגן/.test(n) ? "" : "אגן "}${n}`; if (S.share) S.share.title = el.textContent; });
    return el;
  }
  const gridField = g => ({ kind: "g", g });
  function hideField() { if (map.getLayer("wx-grid")) map.removeLayer("wx-grid"); if (map.getSource("wx-grid")) map.removeSource("wx-grid"); S.field = null; syncFloat(); }
  map.on("style.load", () => { if (S.field && S.open) { const { F, vals, scale } = S.field; S.field = null; setTimeout(() => showField(F, vals, scale), 0); } });

  // colour bar with its numbers under the edges between colours, like the IMS legend
  function legend(colors, scale, title) {
    const wrap = h("div", { style: "margin-top:8px" }, h("h4", { style: "margin:0" }, title));
    wrap.append(h("div", { class: "lg" }, ...colors.map(c => h("span", { style: `background:${c}` }))));
    const every = colors.length > 10 ? 3 : 2;
    wrap.append(h("div", { class: "lgt" }, ...scale.map((v, i) => i % every === 0 || i === scale.length - 1 ? h("span", { style: `left:${i / colors.length * 100}%` }, String(v)) : null)));
    return wrap;
  }
  const rainLegend = (scale, title = "גשם (מ״מ)") => legend(RAIN_COLORS, scale, title);

  // ======================================================================================
  // Rain that fell: daily files (data/rain/YYYY-MM.json) + the last 3 days hour by hour, live from Open-Meteo
  // ======================================================================================
  const months = new Map();
  const loadMonth = m => { if (!months.has(m)) months.set(m, fetch(`data/rain/${m}.json`, { cache: "no-cache" }).then(r => r.ok ? r.json() : {}).catch(() => ({}))); return months.get(m); };
  let recentP = null, recentAt = 0;
  function loadRecent(g) {
    if (!recentP || Date.now() - recentAt > 20 * 60e3) {
      recentAt = Date.now();
      recentP = HF.wxEither("recent", 2 * 3600e3, () => cachedJSON(`${OM}?${latlonQS(g)}&hourly=precipitation&past_days=3&forecast_days=1&timeformat=unixtime&timezone=Asia%2FJerusalem`, "recent", 30 * 60e3, 45000)
        .then(j => ({ t: j[0].hourly.time.map(x => x * 1000), v: j.map(l => l.hourly.precipitation) })), s => ({ t: s.t.map(x => x * 1000), v: s.v }))
        .catch(e => { recentP = null; console.warn(e); return null; });
    }
    return recentP;
  }
  const seasonStart = () => { const p = ilParts(Date.now()); return `${p.m >= 10 ? p.y : p.y - 1}-10-01`; };   // the Israeli rain season starts in October
  // daily totals for [from..to] (dates, Israel). today's part comes from the hourly data
  async function dailyRange(g, from, to) {
    const today = ilDate(Date.now()), days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    const ms = [...new Set(days.map(d => d.slice(0, 7)))];
    const files = await Promise.all(ms.map(loadMonth));
    const byM = new Map(ms.map((m, k) => [m, files[k]]));
    const needRecent = days.some(d => d >= addDays(today, -3));
    const rec = needRecent ? await loadRecent(g) : null;
    const out = [];
    let missing = 0;
    for (const d of days) {
      let row = byM.get(d.slice(0, 7))?.[d];
      if (row) { out.push({ d, v: row.map(x => x / 10) }); continue; }
      if (rec) {   // not in the files yet (today, or the Action has not run): sum the hours of that day
        const t0 = ilTime(d), t1 = Math.min(ilTime(addDays(d, 1)), Date.now());
        const ks = rec.t.map((t, k) => t > t0 && t <= t1 ? k : -1).filter(k => k >= 0);
        if (ks.length) { out.push({ d, v: rec.v.map(a => ks.reduce((s, k) => s + (a[k] || 0), 0)), part: d === today }); continue; }
      }
      missing++; out.push({ d, v: null });
    }
    return { days: out, missing };
  }
  function periodRange(H) {
    const today = ilDate(Date.now());
    let from, to = today;
    if (H.period === "7d") from = addDays(today, -6);
    else if (H.period === "30d") from = addDays(today, -29);
    else if (H.period === "365d") from = addDays(today, -364);
    else if (H.period === "season") from = seasonStart();
    else { from = H.from || addDays(today, -6); to = H.to && H.to <= today ? H.to : today; if (from > to) [from, to] = [to, from]; }
    return [from, to];
  }
  const scaleFor = nd => nd <= 3 ? SCALES.short : nd <= 45 ? SCALES.mid : SCALES.long;
  const sumArrays = (rows, n) => { const t = new Float32Array(n); for (const r of rows) if (r.v) for (let i = 0; i < n; i++) t[i] += r.v[i]; return t; };

  // ---------- the model ----------
  async function modelCompute(H) {
    const g = await loadGrid(), now = Date.now(), today = ilDate(now), F = gridField(g);
    if (H.period === "1h" || H.period === "3h" || H.period === "24h" || H.period === "3d") {
      const rec = await loadRecent(g);
      if (!rec) throw new Error("offline");
      const hrs = { "1h": 1, "3h": 3, "24h": 24, "3d": 72 }[H.period], t0 = now - hrs * 3600e3;
      const ks = rec.t.map((t, k) => t > t0 && t <= now ? k : -1).filter(k => k >= 0);
      const rows = hrs <= 24 ? ks.map(k => ({ d: rec.t[k], hour: true, v: rec.v.map(a => a[k] || 0) })) : (await dailyRange(g, addDays(today, -3), today)).days;
      return { F, vals: rec.v.map(a => ks.reduce((s, k) => s + (a[k] || 0), 0)), rows, scale: SCALES.short, info: `${fullLbl(t0).split(" · ")[0]} ${timeLbl(t0)} עד עכשיו` };
    }
    const [from, to] = periodRange(H), r = await dailyRange(g, from, to), nd = r.days.length;
    return { F, vals: g.pts.map((p, n) => r.days.reduce((s, x) => s + (x.v ? x.v[n] : 0), 0)), rows: r.days, scale: scaleFor(nd),
      info: `${dayLbl(from)} עד ${to === today ? "היום" : dayLbl(to)} · ${nd} ימים` + (r.missing ? ` · חסרים נתונים ל-${r.missing} ימים` : "") };
  }

  // ---------- the radar: our own sums of the IMS images (tools/radar.py, branch radar-data) ----------
  const RD = "https://raw.githubusercontent.com/meir9884/hiking-map/radar-data/";
  let rdIdxP = null, rdIdxAt = 0;
  const rdIndex = () => {
    if (!rdIdxP || Date.now() - rdIdxAt > 5 * 60e3) { rdIdxAt = Date.now(); rdIdxP = getJSON(RD + "index.json?t=" + Math.floor(Date.now() / 300e3)).catch(e => { rdIdxP = null; throw e; }); }
    return rdIdxP;
  };
  const rdFiles = new Map();
  // 16-bit grayscale PNG -> numbers (decoded here, so nothing can recolour the values)
  function rdFile(path, unit, stamp) {
    const key = path + "|" + (stamp || "");
    if (!rdFiles.has(key)) {
      rdFiles.set(key, (async () => {
        const res = await fetch(RD + path + (stamp ? "?t=" + stamp : ""));
        if (!res.ok) throw new Error(`Radar file ${path}: HTTP ${res.status}`);
        const buf = new Uint8Array(await res.arrayBuffer());
        return decodeRadarPNG(buf, unit);
      })().catch(e => { rdFiles.delete(key); throw e; }));
      if (rdFiles.size > 120) rdFiles.delete(rdFiles.keys().next().value);
    }
    return rdFiles.get(key);
  }
  async function decodeRadarPNG(buf, unit) {
    const dv = new DataView(buf.buffer); let p = 8, w = 0, h = 0; const parts = [];
    while (p < buf.length) { const ln = dv.getUint32(p), typ = String.fromCharCode(...buf.subarray(p + 4, p + 8)); if (typ === "IHDR") { w = dv.getUint32(p + 8); h = dv.getUint32(p + 12); } if (typ === "IDAT") parts.push(buf.subarray(p + 8, p + 8 + ln)); p += 12 + ln; }
    const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    const out = new Float32Array(w * h), st = 1 + w * 2; let prev = new Uint8Array(w * 2);
    for (let r = 0; r < h; r++) {
      const f = raw[r * st], line = raw.slice(r * st + 1, (r + 1) * st);
      for (let i = 0; i < line.length; i++) {
        const a = i >= 2 ? line[i - 2] : 0, b = prev[i], c = i >= 2 ? prev[i - 2] : 0;
        if (f === 1) line[i] += a; else if (f === 2) line[i] += b; else if (f === 3) line[i] += (a + b) >> 1;
        else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); line[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      }
      for (let i = 0; i < w; i++) out[r * w + i] = ((line[2 * i] << 8) | line[2 * i + 1]) * unit;
      prev = line;
    }
    return out;
  }
  function radarBasis(rows) {
    const modes = new Set(rows.filter(r => r.v).map(r => r.mode));
    if (modes.has("mixed") || (modes.has("gauges") && modes.has("radar"))) return "mixed";
    if (modes.has("gauges")) return "gauges";
    if (modes.has("radar")) return "radar";
    return "unknown";
  }
  const radarLabel = mode => ({
    radar: "אומדן מכ״ם, מתוקן לפי המרחק מהמכ״ם (בלי מדי גשם)",
    gauges: "אומדן מכ״ם משולב מדי גשם",
    mixed: "אומדן מכ״ם · מדי גשם בחלק מהתקופה",
    unknown: "נתוני מכ״ם"
  })[mode] || "נתוני מכ״ם";
  const hourT = name => ilTime(`${name.slice(0, 4)}-${name.slice(4, 6)}-${name.slice(6, 8)}`, `${name.slice(8, 10)}:00`);
  async function radarCompute(H, { allowEmpty = false, index = null } = {}) {
    const ix = index || await rdIndex(), n = ix.w * ix.h, F = { kind: "r", w: ix.w, h: ix.h, corners: ix.corners }, today = ilDate(Date.now());
    const partial = new Set(ix.partial || []), stamp = ix.updated;
    if (ix.calv !== 1) throw new Error("Unknown radar calibration format");
    const read = async (path, unit, mode, tag) => {
      const v = await rdFile(path, unit, tag);
      return v;   // the archive is already calibrated (distance factor, then gauges): tested 12.2026 against 49 stations, see tools/radar.py
    };
    const modeForHour = name => ix.gauged?.[name] > 0 ? "gauges" : "radar";
    const modeForDay = day => ix.dayg?.[day] >= 24 ? "gauges" : ix.dayg?.[day] > 0 ? "mixed" : "radar";
    const hourFile = name => read(`h/${name}.png`, ix.units.h, modeForHour(name), stamp);
    const hourRow = async nm => ({ d: hourT(nm), hour: true, part: partial.has(nm), mode: modeForHour(nm), v: await hourFile(nm) });
    if (["1h", "3h", "24h"].includes(H.period)) {
      const want = { "1h": 1, "3h": 3, "24h": 24 }[H.period];
      const done = ix.hours.filter(x => !partial.has(x)), names = [...done.slice(-want), ...ix.hours.filter(x => partial.has(x) && x > (done[done.length - 1] || ""))];
      if (!names.length) throw new Error("no radar hours");
      const rows = await Promise.all(names.map(hourRow));
      const t0 = hourT(names[0]), last = names[names.length - 1];
      const end = partial.has(last) ? Math.min(Date.now(), hourT(last) + 3600e3) : hourT(last) + 3600e3;
      return { F, vals: sumArrays(rows, n), rows, basis: radarBasis(rows), scale: SCALES.short, info: `${fullLbl(t0).split(" · ")[0]} ${timeLbl(t0)} עד ${timeLbl(end)}` + (Date.now() - end > 40 * 60e3 ? ` (העדכון האחרון לפני ${Math.round((Date.now() - end) / 60e3)} דק׳)` : "") };
    }
    let from, to;
    if (H.period === "3d") { from = addDays(today, -2); to = today; } else [from, to] = periodRange(H);
    const days = new Set(ix.days), hoursBy = new Map();
    for (const nm of ix.hours) { const d = `${nm.slice(0, 4)}-${nm.slice(4, 6)}-${nm.slice(6, 8)}`; if (!hoursBy.has(d)) hoursBy.set(d, []); hoursBy.get(d).push(nm); }
    const list = []; for (let d = from; d <= to; d = addDays(d, 1)) list.push(d);
    // whole months that are complete come from the month file
    const dim = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
    // A monthly total is invertible only if every constituent day used one basis.
    const months = new Map();
    for (const [m, c] of Object.entries(ix.months || {})) {
      if (c !== dim(m) || `${m}-01` < from || `${m}-${dim(m)}` > to) continue;
      const modes = new Set(list.filter(d => d.startsWith(m)).map(modeForDay));
      months.set(m, modes.size === 1 ? [...modes][0] : "mixed");
    }
    const long = list.length > 62;
    const rows = []; let missing = 0;
    const monthRows = await Promise.all([...months].map(async ([m, mode]) =>
      ({ d: m, month: true, mode, v: await read(`m/${m}.png`, ix.units.m, mode, stamp) })));
    rows.push(...monthRows);
    async function readDay(d) {
      const hs = hoursBy.get(d), mode = modeForDay(d);
      if (days.has(d)) {
        return { d, mode, v: await read(`d/${d}.png`, ix.units.d, mode, stamp) };
      }
      if (hs?.length) {
        const hr = await Promise.all(hs.map(hourRow));
        return { d, mode: radarBasis(hr), v: sumArrays(hr, n), part: d === today || hs.length < 24 || hr.some(r => r.part) };
      }
      return { d, v: null };
    }
    const dayRows = await Promise.all(list.filter(d => !months.has(d.slice(0, 7))).map(d => {
      const job = readDay(d);
      return allowEmpty ? job.catch(() => ({ d, v: null })) : job;
    }));
    for (const r of dayRows) { if (!r.v) missing++; rows.push(r); }
    rows.sort((a, b) => a.d < b.d ? -1 : 1);
    if (!allowEmpty && !rows.some(r => r.v)) throw new Error("No usable radar data for period");
    const vals = sumArrays(rows, n);
    const first = ix.days[0];
    return { F, vals, rows: long ? byMonthArr(rows, n) : rows, basis: radarBasis(rows), scale: scaleFor(list.length),
      info: `${dayLbl(from)} עד ${to === today ? "היום" : dayLbl(to)} · ${list.length} ימים` + (missing ? ` · אין עדיין נתוני מכ״ם ל-${missing} ימים${first && first > from ? ` (הארכיון מתחיל ב-${dayLbl(first)} ונבנה אחורה)` : ""}` : "") };
  }
  const byMonthArr = (rows, n) => { const m = new Map(); for (const r of rows) { const k = r.d.slice(0, 7); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m].map(([k, rs]) => ({ d: k, month: true, v: rs.every(r => !r.v) ? null : sumArrays(rs, n) })); };

  const SOURCES = [["radar", "אומדן מכ״ם"], ["model", "לפי מודל"]];
  const PERIODS = [["1h", "שעה"], ["3h", "3 שעות"], ["24h", "24 שעות"], ["3d", "3 ימים"], ["7d", "שבוע"], ["30d", "חודש"], ["season", "מתחילת העונה"], ["365d", "שנה"], ["custom", "תאריכים…"]];
  const landMask = new Map();
  async function inlandIdx(F) {   // which values are inside Israel (for the averages)
    const g = await loadGrid();
    if (F.kind === "g") return g.pts.map((p, n) => insideOutline(g, p[1], p[0]) ? n : -1).filter(n => n >= 0);
    const key = F.w + "x" + F.h;
    if (!landMask.has(key)) {
      const out = [], [[w0, n0], [e0], , [, s0]] = F.corners, yN = mercY(n0), yS = mercY(s0);
      for (let y = 0; y < F.h; y += 2) { const lat = latOf(yN - (y + 0.5) / F.h * (yN - yS)); for (let x = 0; x < F.w; x += 2) if (insideOutline(g, w0 + (x + 0.5) / F.w * (e0 - w0), lat)) out.push(y * F.w + x); }
      landMask.set(key, out);
    }
    return landMask.get(key);
  }
  const pxLatLon = (F, i) => { const [[w0, n0], [e0], , [, s0]] = F.corners, x = i % F.w, y = Math.floor(i / F.w); return [latOf(mercY(n0) - (y + 0.5) / F.h * (mercY(n0) - mercY(s0))), w0 + (x + 0.5) / F.w * (e0 - w0)]; };

  // play the chosen window: the rain hour by hour (day by day / month by month for long windows) moving on the map.
  // The slider runs left to right like every time slider here; its last stop is the total of the window.
  let histTimer = null;
  function histAnim(H, tok) {
    clearInterval(histTimer); histTimer = null;
    const base = (H.rows || []).filter(r => r.v);
    const radarDays = H.src === "radar" && H.F.kind === "r" && base.length && !base[0].hour && !base[0].month && base.length <= 7;
    if (base.length < 2 && !radarDays) return null;
    let frames = radarDays ? null : base, i = -1;
    const live = () => tok === S.tok && S.tab === "hist" && S.open;
    const btn = h("button", { class: "rnd", type: "button", "aria-label": "הפעלה" });
    const lbl = h("small", {}, "סך הכול לחלון שבחרת · הזיזו כדי לראות את הגשם זז");
    const rng = h("input", { type: "range", min: "0", max: "1", value: "1", "aria-label": "זמן בתוך החלון", disabled: radarDays ? "" : null });
    const ends = h("div", { class: "ends" }, h("span", {}), h("span", {}, "סך הכול"));
    const scaleOf = r => r.month ? SCALES.mid : SCALES.short;
    const tLbl = r => r.hour ? `${dayLbl(ilDate(r.d))} ${timeLbl(r.d)}–${timeLbl(r.d + 3600e3)}` : r.month ? r.d.slice(5, 7) + "/" + r.d.slice(0, 4) : dayLbl(r.d);
    const legendTo = sc => { const l = $("wx-hlg"); if (l) l.replaceChildren(rainLegend(sc)); };
    function show(k) {
      if (!frames || !live()) return;
      i = Math.max(0, Math.min(k, frames.length)); rng.value = String(i);
      if (i === frames.length) { showField(H.F, H.vals, H.scale); legendTo(H.scale); lbl.textContent = "סך הכול לחלון שבחרת"; stFrame(null); return; }
      const r = frames[i];
      showField(H.F, r.v, scaleOf(r)); legendTo(scaleOf(r)); stFrame(r);
      lbl.textContent = `${tLbl(r)} · ${r.hour ? "גשם באותה שעה" : r.month ? "גשם באותו חודש" : "גשם באותו יום"}${r.part ? " (חלקי)" : ""}`;
    }
    function setup() {
      rng.max = String(frames.length); rng.value = String(frames.length); rng.disabled = false;
      ends.firstChild.textContent = frames.length ? (frames[0].hour ? tLbl(frames[0]).replace(/–.*/, "") : tLbl(frames[0])) : "";
    }
    function play(on) {
      clearInterval(histTimer); histTimer = null;
      btn.innerHTML = on ? PAUSE : PLAY; btn.setAttribute("aria-label", on ? "עצירה" : "הפעלה");
      if (!on || !frames) return;
      if (i < 0 || i >= frames.length) show(0);
      histTimer = setInterval(() => { if (!live() || !rng.isConnected) return play(false); if (i + 1 > frames.length) return play(false); show(i + 1); if (i === frames.length) play(false); }, frames.length > 48 ? 260 : 600);
    }
    // a week or less from the radar archive: the hours themselves, loaded once, only when asked for
    let loading = null;
    async function hours() {
      if (frames) return;
      loading ||= (async () => {
        lbl.textContent = "טוען את שעות המכ״ם…";
        const ix = await rdIndex(), days = new Set(base.map(r => r.d)), partial = new Set(ix.partial || []);
        const names = ix.hours.filter(n => days.has(`${n.slice(0, 4)}-${n.slice(4, 6)}-${n.slice(6, 8)}`));
        const out = await Promise.all(names.map(async n => { try { return { d: ilTime(`${n.slice(0, 4)}-${n.slice(4, 6)}-${n.slice(6, 8)}`, `${n.slice(8, 10)}:00`), hour: true, part: partial.has(n), v: await rdFile(`h/${n}.png`, ix.units.h, ix.updated) }; } catch { return null; } }));
        const got = out.filter(r => r && r.v && r.v.length === H.F.w * H.F.h);
        // days the hourly archive no longer holds stay as one frame each, in their place in time
        const hourDays = new Set(got.map(r => ilDate(r.d)));
        const mixed = [...base.filter(r => !hourDays.has(r.d)).map(r => ({ ...r, t: ilTime(r.d) })), ...got.map(r => ({ ...r, t: r.d }))].sort((a, b) => a.t - b.t);
        frames = got.length >= 2 ? mixed : base;
        if (!live()) return;
        setup(); lbl.textContent = frames === base ? "לימים האלה אין פירוט שעתי: יום אחרי יום" : "סך הכול לחלון שבחרת";
      })().catch(() => { frames = base; if (live()) { setup(); lbl.textContent = "יום אחרי יום"; } });
      return loading;
    }
    btn.innerHTML = PLAY;
    btn.onclick = async () => { if (histTimer) return play(false); await hours(); play(true); };
    rng.oninput = async e => { play(false); await hours(); show(+e.target.value); };
    if (frames) setup(); else hours();
    // the last hours move better in the live radar's 10-minute pictures
    const fine = H.src === "radar" && ["1h", "3h", "24h"].includes(H.period)
      ? h("button", { class: "hist-back", type: "button", style: "margin-top:4px", onclick: () => { play(false); open("radar"); setTimeout(() => radarRange("day"), 0); } }, "תנועה כל 10 דקות במכ״ם ←") : null;
    return h("div", { class: "hist-anim" }, h("div", { class: "r1" }, btn, h("div", { class: "tt" }, h("b", {}, "הגשם בתוך החלון"), lbl)), rng, ends, fine);
  }
  async function renderHist(body) {
    const H = S.hist; H.src ||= "radar";
    body.append(h("div", { class: "seg", style: "margin:0 0 6px" }, ...SOURCES.map(([v, t]) => h("button", { type: "button", "aria-pressed": String(H.src === v), onclick: () => { radarJumpBack = null; radarJumpDay = null; H.src = v; render(); } }, t))));
    body.append(h("div", { class: "chips" }, ...PERIODS.map(([v, t]) => h("button", { class: "chip", type: "button", "aria-pressed": String(H.period === v), onclick: () => { radarJumpBack = null; radarJumpDay = null; H.period = v; render(); } }, t))));
    if (H.period === "custom") {
      const today = ilDate(Date.now());
      if (!H.from) { H.from = addDays(today, -6); H.to = today; }
      body.append(h("div", { class: "row2 hist-dates" },
        h("label", { class: "f" }, h("h4", {}, "מתאריך"), h("input", { type: "date", value: H.from, max: today, min: "2025-11-25", onchange: e => { radarJumpBack = null; radarJumpDay = null; H.from = e.target.value; render(); } })),
        h("label", { class: "f" }, h("h4", {}, "עד תאריך"), h("input", { type: "date", value: H.to, max: today, min: "2025-11-25", onchange: e => { radarJumpBack = null; radarJumpDay = null; H.to = e.target.value; render(); } }))));
    }
    const box = h("div", {}, h("div", { class: "empty" }, SPIN(), H.src === "radar" ? " מחבר את תמונות המכ״ם…" : " מחשב כמה גשם ירד…"));
    body.append(box);
    const tok = S.tok = (S.tok || 0) + 1;
    const request = { ...H };
    let result;
    try { result = request.src === "model" ? await modelCompute(request) : await radarCompute(request); } catch (e) {
      console.warn(e); if (tok !== S.tok) return;
      box.replaceChildren(h("div", { class: "warn" }, H.src === "radar" ? "נתוני המכ״ם המחוברים עוד לא זמינים (או שאין חיבור). אפשר לעבור ל״לפי מודל״." : "לא הצלחתי להביא נתוני גשם. בדקו את החיבור ונסו שוב."));
      return;
    }
    if (tok !== S.tok || S.tab !== "hist") return;
    Object.assign(H, result);
    showField(H.F, H.vals, H.scale);
    histLocalMode();
    const land = await inlandIdx(H.F);
    if (tok !== S.tok || S.tab !== "hist") return;
    // "the wettest place" only where a rain gauge is within 20 km: farther out (the sea, Gaza, beyond the border) a radar
    // hot spot cannot be checked, and in 12.2026 such spots read 4-9 times the nearest gauges
    let near = null;
    if (H.F.kind === "r") try {
      const st = (await stLoad()).s.map(x => [x.ll[1], x.ll[0]]);
      if (st.length) near = i => { const [la, lo] = pxLatLon(H.F, i); return st.some(([a, b]) => ((a - la) * 111) ** 2 + ((b - lo) * 94) ** 2 < 400); };
    } catch { }
    if (tok !== S.tok || S.tab !== "hist") return;
    let sum = 0, mx = -1, mxI = -1;
    for (const i of land) { const v = H.vals[i]; sum += v; if (v > mx && (!near || near(i))) { mx = v; mxI = i; } }
    const avg = sum / (land.length || 1);
    const mxP = mxI < 0 ? null : H.F.kind === "g" ? H.F.g.pts[mxI] : pxLatLon(H.F, mxI);
    if (H.F.kind === "r" && mxP) mx = fSample(H.F, H.vals, mxP[0], mxP[1]) ?? mx;   // a 2 km average, not one pixel
    const cities = CITIES.map(([n, la, lo]) => [n, la, lo, fSample(H.F, H.vals, la, lo) ?? 0]).sort((a, b) => b[3] - a[3]);
    const cmax = Math.max(1, cities[0][3]);
    box.replaceChildren(
      h("div", { class: "empty", style: "padding:2px 0 0;font-size:12px" }, H.info),
      histAnim(H, tok),
      h("div", { class: "stat hist-national" },
        h("div", {}, h("small", {}, "ממוצע בכל הארץ"), h("b", {}, mm(avg), h("small", {}, " מ״מ"))),
        h("div", { style: "cursor:pointer", onclick: () => mxP && pick({ lat: mxP[0], lng: mxP[1] }, true) }, h("small", {}, "הכי גשום"), h("b", {}, mm(mx), h("small", {}, " מ״מ")), h("small", {}, mxP ? "ליד " + nearCity(mxP[0], mxP[1]) : ""))),
      S.pt ? h("div", { id: "wx-pt" }) : h("div", { class: "an", id: "wx-pt" }, "לחצו על נקודה במפה כדי לראות כמה גשם ירד בה, יום אחרי יום."),
      h("div", { id: "wx-hlg" }, rainLegend(H.scale)),
      h("div", { class: "hist-national", id: "wx-stn" }),
      h("div", { class: "hist-national", id: "wx-fell" }),
      h("h4", { class: "hist-national" }, "ביישובים"),
      h("ul", { class: "cities hist-national" }, ...cities.map(([n, la, lo, v]) => h("li", {}, h("button", { type: "button", onclick: () => pick({ lat: la, lng: lo }, true) },
        h("span", {}, n), h("span", { class: "bar", style: `width:${Math.max(1, v / cmax * 100)}%;background:${colorOf(v, H.scale) || "#d1d5db"}` }), h("span", { class: "v" }, mm(v)))))),
      H.src === "radar"
        ? h("div", { class: "src" }, "מחובר מתמונות ", h("a", { href: "https://ims.gov.il/he/RadarSatellite", target: "_blank", rel: "noopener" }, "מכ״ם השירות המטאורולוגי"),
            `, ${H.basis === "radar" ? "מתוקן לפי המרחק מהמכ״ם" : "מתוקן לפי המרחק מהמכ״ם ולפי מדי הגשם בתחנות"}. אומדן, לא מדידה בשטח. העיבוד אינו באחריות השירות המטאורולוגי.`)
        : h("div", { class: "src" }, "הערכה מניתוח מודלים של מזג האוויר (", h("a", { href: "https://open-meteo.com", target: "_blank", rel: "noopener" }, "Open-Meteo"),
            ", כל 10 ק״מ), לא מדידה. בגשם מקומי הטעות יכולה להיות גדולה."));
    if (S.pt) histPoint();
    stSync(); histStations(tok); histFell(tok);
  }
  // what the gauges measured in this period: the numbers on the map, and the wettest stations here
  async function histStations(tok) {
    const H = S.hist;
    try {
      const { j, out } = await stRain(H); const sec = $("wx-stn"); if (tok !== S.tok || !sec) return;
      const rows = j.s.filter(s => out.has(s.id)).map(s => [s, out.get(s.id)]).sort((a, b) => b[1] - a[1]);
      if (!rows.length) { sec.replaceChildren(h("div", { class: "an" }, "מדי הגשם נאספים מ-7.12.2026, כל 10 דקות. לתקופה הזו אין עדיין מדידה מלאה באף תחנה.")); return; }
      const top = Math.max(1, rows[0][1]);
      sec.replaceChildren(h("h4", {}, `נמדד בתחנות (${rows.length})`),
        h("ul", { class: "cities" }, ...rows.slice(0, 8).map(([s, v]) => h("li", {}, h("button", { type: "button", onclick: () => pick({ lat: s.ll[1], lng: s.ll[0] }, true) },
          h("span", {}, s.n), h("span", { class: "bar", style: `width:${Math.max(1, v / top * 100)}%;background:${colorOf(v, H.scale) || "#d1d5db"}` }), h("span", { class: "v" }, mm(v)))))),
        h("div", { class: "src" }, "מדי גשם של השירות המטאורולוגי. המספרים על המפה הם המדידות עצמן."));
    } catch (e) { console.warn(e); }
  }
  // Estimated runoff potential, not an observed flood.
  const FELL = { p: null, at: 0, day: null, shown: false };
  async function histFell(tok) {
    const sec = $("wx-fell"); if (!sec || !window.HFFlood?.fell) return;
    if (S.keep) { sec.replaceChildren(); return; }   // a basin / stream is chosen: the country-wide list is beside the point
    try {
      if (!FELL.p || Date.now() - FELL.at > 10 * 60e3) { FELL.at = Date.now(); FELL.p = window.HFFlood.fell().catch(e => { FELL.p = null; throw e; }); }
      const r = await FELL.p; if (tok !== S.tok || S.keep || S.pt || !$("wx-fell")) return;
      const today = ilDate(Date.now()), days = r.days.slice().reverse();
      if (!days.some(x => x.d === FELL.day)) FELL.day = (days.find(x => x.available) || days[0])?.d;
      const cur = days.find(x => x.d === FELL.day); if (!cur) return;
      const LV = window.HFFlood.LV, name = d => d === today ? "היום" : d === addDays(today, -1) ? "אתמול" : dayLbl(d);
      sec.replaceChildren(h("h4", {}, "פוטנציאל זרימה לפי אומדן הגשם"),
        h("div", { class: "chips" }, ...days.map(x => h("button", { class: "chip", type: "button", "aria-pressed": String(x.d === FELL.day), onclick: () => { FELL.day = x.d; const c = days.find(y => y.d === x.d); if (FELL.shown) window.HFFlood.showList(c.xs); histFell(S.tok); } }, `${name(x.d)}${x.streams.length ? " · " + x.streams.length : ""}`))),
        cur.streams.length
          ? h("ul", { class: "fell" }, ...cur.streams.slice(0, FELL.all ? 400 : 12).map(s => h("li", {}, h("button", { type: "button", onclick: () => { FELL.shown = true; window.HFFlood.showList(cur.xs); const c = s.xs.flatMap(x => x.r.line), b = c.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [99, 99, 0, 0]); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: HF.fitPad ? HF.fitPad() : 60, maxZoom: 12.5, duration: 600 }); histFell(S.tok); } },
              h("i", { style: `background:${LV[s.lvl - 1].c}` }), h("span", {}, s.name), h("span", { class: "v" }, LV[s.lvl - 1].t)))))
          : h("div", { class: "an" }, !cur.available || cur.part || cur.limited
              ? "הנתונים חסרים או חלקיים; אין די מידע לקבוע פוטנציאל זרימה."
              : "באזורים שנבדקו לא זוהה פוטנציאל זרימה לפי החישוב. זה לא אישור שהנחלים בטוחים."),
        cur.streams.length > 12 && !FELL.all ? h("button", { class: "lnk", type: "button", onclick: () => { FELL.all = true; histFell(S.tok); } }, `עוד ${cur.streams.length - 12} נחלים`) : null,
        cur.streams.length ? h("button", { class: "lnk", type: "button", onclick: () => { FELL.shown = !FELL.shown; if (FELL.shown) window.HFFlood.showList(cur.xs); else window.HFFlood.hideList(); histFell(S.tok); } }, FELL.shown ? "הסרה מהמפה" : "הצגת כולם על המפה") : null,
        cur.streams.length && (cur.part || cur.limited) ? h("div", {class:"an"}, "הכיסוי חלקי; הרשימה לא כוללת מקומות שאין להם מספיק נתונים.") : null,
        h("div", { class: "src" }, "אומדן לפי מכ״ם וספיגת הקרקע, לא דיווח על זרימה בפועל. ", h("a", {href:"https://ims.gov.il/he/warning", target:"_blank", rel:"noopener"}, "לאזהרות הרשמיות")));
    } catch (e) {
      if (tok === S.tok && sec.isConnected && !S.keep && !S.pt) {
        FELL.shown = false; window.HFFlood.hideList();
        sec.replaceChildren(h("h4", {}, "פוטנציאל זרימה לפי אומדן הגשם"),
          h("div", {class:"an"}, "אין כרגע אומדן מעודכן. אי אפשר להסיק מכך שאין זרימה."));
      }
    }
  }
  const insideOutline = (g, x, y) => { let c = false; const P = g.outline; for (let k = 0; k < P.length - 1; k++) { const [x1, y1] = P[k], [x2, y2] = P[k + 1]; if ((y1 > y) !== (y2 > y) && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) c = !c; } return c; };
  const nearCity = (la, lo) => CITIES.reduce((b, c) => { const d = Math.hypot((c[2] - lo) * 0.85, c[1] - la); return d < b[1] ? [c[0], d] : b; }, ["", 9])[0];

  function histLocalMode() { panel.classList.toggle("hist-local", S.tab === "hist" && Boolean(S.pt || S.keep)); }
  const rainValue = v => v > 0 && v < 0.05 ? "פחות מ־0.1" : mm(v);
  // This is an observed-radar lookup, independent of the displayed period/model.
  const LAST_RADAR_MIN = 0.1;
  async function findLatestRadarDay(aggregate, stillCurrent) {
    const ix = await rdIndex();
    if (ix.calv !== 1) throw new Error("Unknown radar calibration format");
    const today = ilDate(Date.now()), asDay = hour => `${hour.slice(0,4)}-${hour.slice(4,6)}-${hour.slice(6,8)}`;
    const archive = [...(ix.days || []), ...(ix.hours || []).map(asDay)].filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today).sort();
    if (!archive.length) return { known: 0 };
    const since = archive[0], through = archive.at(-1);
    let gaps = through < today, known = 0, partial = false;
    for (let to = through; to >= since;) {
      if (!stillCurrent()) return null;
      const from = [since, addDays(to, -5)].sort().at(-1);
      const {F, rows} = await radarCompute({period:"custom", from, to}, {allowEmpty:true, index:ix});
      if (!stillCurrent()) return null;
      for (const row of [...rows].reverse()) {
        const v = row.v ? aggregate(F, row.v)?.mean : null;
        if (!Number.isFinite(v)) { gaps = true; continue; }
        known++;
        if (v >= LAST_RADAR_MIN - 1e-6) return {day:row.d, v, part:row.part, since, through, known, gaps, partial};
        if (row.part) partial = true;
      }
      to = addDays(from, -1);
    }
    return {since, through, known, gaps, partial};
  }
  function lastRadarCard(aggregate, jump) {
    const box = h("div", {class:"sub", "aria-live":"polite"}, "בודק מתי זוהה כאן גשם במכ״ם…");
    // Start after the attached card is in the document, not during its construction.
    queueMicrotask(() => findLatestRadarDay(aggregate, () => box.isConnected).then(result => {
      if (!box.isConnected || !result) return;
      const date = d => d.split("-").reverse().map(Number).join(".");
      const note = result.gaps || result.partial ? "יש ימים חסרים או חלקיים." : "";
      if (result.day) {
        box.replaceChildren(
          h("div", {}, "גשם אחרון שזוהה במכ״ם", " · ", h("strong", {}, date(result.day)),
            ` · ${mm(result.v)} מ״מ${result.part ? " (יום חלקי)" : ""}`),
          h("button", {class:"hist-back", type:"button", onclick:() => jump(result.day)}, "ליום הזה ←"));
      } else {
        box.replaceChildren(h("small", {}, result.known
          ? `לא זוהה כאן גשם של 0.1 מ״מ ומעלה בנתונים הזמינים (${date(result.since)} עד ${date(result.through)}). ${note}`
          : "אין כאן מספיק נתוני מכ״ם כדי לקבוע מתי זוהה לאחרונה גשם."));
      }
    }).catch(() => { if (box.isConnected) box.replaceChildren(h("small", {}, "לא הצלחתי לבדוק את הגשם האחרון. אפשר לנסות שוב בפתיחת הכרטיס.")); }));
    return box;
  }
  let radarJumpDay = null, radarJumpBack = null;
  function jumpToLastRadar(day) {
    const H = S.hist;
    if (!radarJumpBack) radarJumpBack = {src:H.src, period:H.period, from:H.from, to:H.to};
    radarJumpDay = day;
    Object.assign(H, {src:"radar", period:"custom", from:day, to:day});
    render();
  }
  async function histPoint() {
    histLocalMode(); areaSync();
    const H = S.hist, box = $("wx-pt"); if (!box || !H.vals || !S.pt) return;
    const { lat, lng } = S.pt, F = H.F;
    const K = S.keep, P = K && keepPts(K).length ? K.pts : null;
    const val = (f, vals) => P ? agg(f, vals, P, K.kind !== "basin") : (x => x == null ? null : { mean: x, max: x })(fSample(f, vals, lat, lng));
    const A = val(F, H.vals), v = A?.mean;
    if (v == null) { box.className = "warn"; box.replaceChildren(P ? "המקום מחוץ לאזור שיש לו נתוני גשם." : "הנקודה מחוץ לאזור שיש לו נתוני גשם."); return; }
    const rows = (H.rows || []).map(x => ({ d: x.d, hour: x.hour, month: x.month, part: x.part, v: x.v ? val(F, x.v)?.mean ?? null : null }));
    const daysOnly = rows.filter(x => !x.hour && !x.month);
    const unit = `מ״מ ${P ? "בממוצע " + areaWord(K) + " · " : ""}${H.src === "radar" ? "לפי המכ״ם" : "לפי המודל"}`;   // how it was calibrated: in the source line below
    const available = rows.filter(r => r.v != null);
    const incomplete = rows.some(r => r.v == null);   // a partial row is just the hour / day still going on: not missing
    const reading = !available.length ? "אין מספיק נתונים לתקופה הזו."
      : v === 0 && H.src === "radar" ? "לא זוהה גשם במכ״ם בנתונים הזמינים."
      : "";
    const subs = [reading, incomplete ? "חסרים נתונים לחלק מהתקופה." : ""].filter(Boolean);
    S.share = { title: K ? K.name : "", big: available.length ? rainValue(v) : "—", unit, subs, rows };
    box.className = "pt";
    box.replaceChildren(
      h("button", { class: "x", type: "button", "aria-label": "ביטול בחירת המקום", onclick: () => { unkeep(true); clearPoint(); render(); } }, "✕"),
      placeTitle(lat, lng, true),
      h("div", { class: "big" }, available.length ? rainValue(v) : "—", h("span", { style: "font-size:15px;font-weight:500" }, " " + unit)),
      ...subs.map(t => h("div", { class: "sub" }, t)),
      // rain that fell is not flow: a friend read 50 mm on Arugot and asked why it did not run (12.2026)
      K && K.kind === "basin" && available.length && v > 0 ? h("div", { class: "flow-note" },
        ((wet) => wet != null && wet > v * 1.5 ? h("div", {}, `בחלק הגשום ביותר של האגן (עשירית השטח): כ־${mm(wet)} מ״מ. בשאר האגן ירד פחות.`) : null)(
          // the wettest tenth of the basin, not its single wettest pixel (one pixel can be a radar artefact)
          (() => { const xs = P.map(([la, lo]) => fSample(F, H.vals, la, lo, false)).filter(x => x != null).sort((a, b) => a - b); return xs.length > 9 ? xs[Math.floor(xs.length * 0.9)] : null; })()),
        h("div", {}, h("strong", {}, "כמה גשם ירד ≠ האם הנחל זרם. "),
          "זרימה תלויה בעוצמת הגשם (כמה מ״מ בשעה), באיזה חלק של האגן הוא ירד ובכמה הקרקע כבר רטובה. גשם מפוזר על ההר נספג לרוב לפני שהוא מגיע לחלק המדברי. להערכת זרימה: שכבת ",
          h("strong", {}, "שיטפונות"), ".")) : null,
      radarJumpBack ? h("button", {class:"hist-back", type:"button", onclick:() => {
        Object.assign(S.hist, radarJumpBack); radarJumpBack = null; radarJumpDay = null; render();
      }}, "חזרה לטווח הקודם ←") : lastRadarCard(val, jumpToLastRadar),
      daysOnly.length ? historyDayDrill(rows, H.src, val, radarJumpDay) : rows.length > 1 ? barChart(rows, H.scale) : null,
      historyCompare({ ...H }, val, v, incomplete));
    radarJumpDay = null;
  }
  function historyCompare(request, aggregate, primary, primaryPartial) {
    const result = h("div", {class:"sub", role:"status", "aria-live":"polite"});
    let ready = false, busy = false;
    const details = h("details", {class:"sub", ontoggle:async () => {
      if (!details.open || busy || ready) return;
      busy = true; result.textContent = "טוען את המקור הנוסף…";
      try {
        const data = request.src === "radar" ? await modelCompute(request) : await radarCompute(request);
        if (!details.isConnected) return;
        const v = aggregate(data.F, data.vals)?.mean;
        const names = request.src === "radar" ? ["אומדן מכ״ם", "אומדן המודל"] : ["אומדן המודל", radarLabel(data.basis)];
        if (!Number.isFinite(v) || !data.rows?.some(row => row.v)) {
          result.textContent = "אין מספיק נתונים להשוואה לתקופה הזו."; return;
        }
        if (["1h","3h","24h","3d"].includes(request.period) && request.src === "model") {
          result.textContent = "לטווח הזה מקורות הנתונים אינם מכסים בהכרח אותן שעות. להשוואה מדויקת יותר בחרו תאריכים.";
          ready = true; return;
        }
        const comparisonPartial = data.rows.some(row => !row.v || row.part);
        const note = primaryPartial || comparisonPartial || ["1h","3h","24h","3d"].includes(request.period)
          ? "הכיסוי בין המקורות עשוי להיות שונה."
          : "שני המספרים הם אומדנים, לא מדידה בשטח.";
        result.replaceChildren(
          h("div", {}, `${names[0]}: ${rainValue(primary)} מ״מ`),
          h("div", {}, `${names[1]}: ${rainValue(v)} מ״מ`),
          h("div", {class:"hist-day-note"}, note));
        ready = true;
      } catch { if (details.isConnected) result.textContent = "המקור הנוסף לא זמין כרגע."; }
      finally { busy = false; }
    }}, h("summary", {class:"hist-back", style:"width:fit-content"}, "השוואת מקורות"), result);
    return details;
  }
  // Archived observed hours are never substituted with modeled hours.
  const archiveDayFiles = { "2026-12-02": "radar-hours-2026-12-02.json" };
  const archiveDays = new Map();
  async function getHistoryHours(day, source, aggregate) {
    const first = ilTime(day), last = ilTime(addDays(day, 1)), step = 3600e3;
    const cutoff = Math.min(last, Date.now());
    const slots = [];
    for (let t = first; t < cutoff; t += step) slots.push({ d: t, hour: true, v: null, part: false });
    if (source === "radar") {
      // This separately verified replay is radar-only, even when recent hours are gauge-adjusted.
      const path = archiveDayFiles[day];
      if (path) {
        if (!archiveDays.has(day)) {
          const job = getJSON(path).catch(e => { archiveDays.delete(day); throw e; });
          archiveDays.set(day, job);
        }
        const data = await archiveDays.get(day);
        if (data.d !== day || data.hours.length !== slots.length || data.framesPerHour !== 12) throw new Error("Invalid radar archive");
        const F = { kind: "r", w: data.w, h: data.h, corners: data.corners };
        await Promise.all(slots.map(async (r, i) => {
          const bytes = data.hours[i]; if (!bytes) return;
          try {
            const v = await decodeRadarPNG(Uint8Array.from(atob(bytes), c => c.charCodeAt(0)), data.unit);
            if (v.length === F.w * F.h) r.v = aggregate(F, v)?.mean ?? null;
          } catch { /* leave this hour explicitly unavailable */ }
        }));
        return { slots, basis: "radar" };
      }
      const ix = await rdIndex();
      if (ix.calv !== 1) throw new Error("Unknown radar calibration format");
      const F = { kind: "r", w: ix.w, h: ix.h, corners: ix.corners };
      const names = new Set(ix.hours), partial = new Set(ix.partial || []);
      const hourNames = slots.map(r => day.replace(/-/g, "") + timeLbl(r.d).slice(0, 2));
      const repetitions = new Map();
      hourNames.forEach(n => repetitions.set(n, (repetitions.get(n) || 0) + 1));
      await Promise.all(slots.map(async (r, i) => {
        const name = hourNames[i];
        // During a repeated daylight-saving hour the archive name is ambiguous.
        if (!names.has(name) || repetitions.get(name) > 1) return;
        const gauged = ix.gauged?.[name] > 0;
        try {
          let v = await rdFile(`h/${name}.png`, ix.units.h, ix.updated);
          r.v = aggregate(F, v)?.mean ?? null;
          r.mode = gauged ? "gauges" : "radar";
          r.part = partial.has(name);
        } catch { /* a file can expire between the index and download */ }
      }));
      return { slots, basis: radarBasis(slots) };
    }
    if (day < addDays(ilDate(Date.now()), -3)) return { slots };
    const g = await loadGrid(), rec = await loadRecent(g);
    if (rec) {
      const f = gridField(g), times = new Map(rec.t.map((t, k) => [t, k]));
      for (const r of slots) {
        const k = times.get(r.d + step);
        if (k == null || r.d + step > cutoff || rec.v.some(a => a[k] == null)) continue;
        r.v = aggregate(f, rec.v.map(a => a[k]))?.mean ?? null;
      }
    }
    return { slots };
  }

  function historyDayDrill(rows, source, aggregate, initialDay = null) {
    const days = rows.filter(r => !r.hour && !r.month);
    const box = h("div", { class: "hist-drill", dir: "rtl" });
    const overview = h("div", { class: "hist-slide hist-overview", "aria-hidden": "false" });
    const detail = h("div", { class: "hist-slide hist-detail", id: "wx-history-day", "aria-hidden": "true", inert: true });
    const slides = h("div", { class: "hist-slides" }, overview, detail);
    let chosen = null, rev = 0;
    const buttons = new Map();
    const sumText = x => x.v == null ? "אין אומדן יומי" : `${rainValue(x.v)} מ״מ ביום${x.part ? " · חלקי" : ""}`;
    function setDay(row, returnFocus = false) {
      const next = row && chosen?.d !== row.d ? row : null;
      const old = chosen; chosen = next; const token = ++rev;
      for (const [day, btn] of buttons) btn.setAttribute("aria-pressed", String(next?.d === day));
      const on = Boolean(next);
      slides.classList.toggle("is-day", on);
      overview.inert = on; detail.inert = !on;
      overview.setAttribute("aria-hidden", String(on)); detail.setAttribute("aria-hidden", String(!on));
      if (!on) { if (returnFocus && old) buttons.get(old.d)?.focus({ preventScroll: true }); return; }
      const out = h("div", { role: "status", "aria-live": "polite" }, h("div", { class: "hist-day-note" }, SPIN(), " טוען פירוט לפי שעות…"));
      detail.replaceChildren(h("div", { class: "hist-day-head" }, h("b", {}, `${dayLbl(next.d)} · ${sumText(next)}`),
        h("button", { class: "hist-back", type: "button", onclick: () => setDay(null, true) }, "חזרה לימים ←")), out);
      if (returnFocus) detail.querySelector("button")?.focus({ preventScroll: true });
      getHistoryHours(next.d, source, aggregate).then(({ slots, basis }) => {
        if (token !== rev || !box.isConnected) return;
        const known = slots.filter(r => r.v != null), wet = known.filter(r => r.v > 0);
        if (!known.length) {
          out.replaceChildren(h("div", { class: "hist-day-note" }, source === "radar"
            ? "יש בארכיון סכומים יומיים גם בלי פירוט שעתי. ליום הזה אין כרגע שעות מכ״ם זמינות."
            : "ליום הזה אין כרגע פירוט שעתי זמין ממקור המודל."));
          return;
        }
        const best = wet.reduce((a, b) => !a || b.v > a.v ? b : a, null);
        const span = r => `${timeLbl(r.d)}–${timeLbl(r.d + 3600e3)}`;
        out.replaceChildren(barChart(slots, SCALES.short, { hourDetail: true }),
          h("div", { class: "hist-day-note" }, best
            ? h("span", {}, "השעה הגשומה ביותר: ", h("bdi", { dir: "ltr" }, span(best)), ` · ${rainValue(best.v)} מ״מ${best.part ? " (שעה חלקית)" : ""}`)
            : source === "radar" ? "לא זוהה גשם במכ״ם בשעות הזמינות." : "לא הוערך גשם בשעות הזמינות."),
          wet.length ? h("div", { class: "hist-day-strip", "aria-label": "כמויות גשם לפי שעת התחלה" }, ...wet.map(r =>
            h("span", { class: "hist-day-chip", style: "cursor:default", title: span(r) },
              h("bdi", { dir: "ltr" }, timeLbl(r.d)), r.part ? "*" : "", h("b", {}, `${rainValue(r.v)} מ״מ`)))) : null,
          h("div", { class: "hist-day-note" }, `${source === "radar" ? radarLabel(basis) : "לפי המודל"} · שעון ישראל.`),
          slots.some(r => r.v == null || r.part) ? h("div", { class: "hist-day-note" }, "קו אפור: אין נתונים. כוכבית או עמודה בהירה: שעה חלקית.") : null);
      }).catch(() => { if (token === rev && box.isConnected) out.textContent = "לא הצלחתי לטעון את הפירוט לפי שעות."; });
    }
    const strip = h("div", { class: "hist-day-strip", "aria-label": "בחירת יום לפירוט שעתי" });
    days.forEach(row => {
      const btn = h("button", { class: "hist-day-chip", type: "button", "aria-controls": "wx-history-day",
        "aria-pressed": "false", "aria-label": `${dayLbl(row.d)}, ${sumText(row)}, פירוט שעות`, onclick: () => setDay(row) },
        dayLbl(row.d), h("b", {}, row.v == null ? "—" : `${rainValue(row.v)} מ״מ`));
      buttons.set(row.d, btn); strip.append(btn);
    });
    if (rows.length > 1) {
      const chart = barChart(rows, SCALES.mid);
      const hit = h("div", { class: "hist-chart-hit" }, ...rows.map(row => row.hour || row.month
        ? h("span")
        : h("button", { type: "button", tabindex: "-1", title: dayLbl(row.d), "aria-label": `פתיחת ${dayLbl(row.d)}`, onclick: () => setDay(row, true) })));
      overview.append(h("div", { style: "position:relative" }, chart, hit));
    }
    box.append(h("div", { class: "hist-drill-top" }, h("b", {}, "גשם לפי ימים"), h("small", {}, "לחיצה על יום פותחת וסוגרת פירוט")), strip, slides);
    if (initialDay) {
      const row = days.find(row => row.d === initialDay);
      if (row) queueMicrotask(() => { if (box.isConnected) { setDay(row, true); scrollHistoryTo(box); } });
    }
    return box;
  }

  function barChart(rows, scale, opts = {}) {
    const W = 300, Ht = 70, n = rows.length, bw = W / n, mx = Math.max(opts.hourDetail ? 0.1 : 1, ...rows.map(r => r.v || 0));
    const s = svgEl("svg", { class: "ch", viewBox: `0 0 ${W} ${Ht + 14}`, style: "margin-top:10px" });
    rows.forEach((r, k) => {
      const v = r.v || 0, hh = v / mx * Ht;
      if (r.v == null) s.append(svgEl("rect", { x: W - (k + 1) * bw + bw * 0.15, y: Ht - 2, width: bw * 0.7, height: 2, fill: "rgba(255,255,255,.25)" }));
      else s.append(svgEl("rect", { x: W - (k + 1) * bw + bw * 0.15, y: Ht - hh, width: Math.max(1, bw * 0.7), height: Math.max(v > 0 ? 1 : 0, hh), rx: 1.5, fill: colorOf(v, SCALES[r.month ? "long" : r.hour ? "short" : "mid"]) || "#4aa6e8", opacity: r.part ? 0.6 : 1 }));
      const lblEvery = opts.hourDetail ? 6 : n <= 8 ? 1 : n <= 31 ? (r.hour ? 6 : 7) : n <= 92 ? 14 : 1;
      if (k % lblEvery === 0 || (k === n - 1 && n <= 10)) {
        const t = svgEl("text", { x: W - (k + 0.5) * bw, y: Ht + 11, "text-anchor": "middle" });
        if (r.hour) t.textContent = timeLbl(r.d);
        else { const [y, m, d] = r.d.split("-").map(Number); t.textContent = r.month ? `${m}/${String(y).slice(2)}` : n <= 8 ? dayLbl(r.d) : `${d}.${m}`; }
        s.append(t);
      }
    });
    const t = svgEl("text", { x: 2, y: 8, "text-anchor": "start" }); t.textContent = `${mm(mx)} מ״מ`; s.append(t);
    s.querySelectorAll("text").forEach(x => x.style.fill = "rgba(255,255,255,.7)");
    return s;
  }

  // ======================================================================================
  // Forecast: 7 models for the whole grid in one request (Open-Meteo counts it as ~400 calls)
  // ======================================================================================
  let fcP = null, fcAt = 0;
  function loadFc(g) {
    if (!fcP || Date.now() - fcAt > 60 * 60e3) {
      fcAt = Date.now();
      // the files on wx-data first (see index.html): no quota, the same for everyone; the service itself when they are old
      fcP = HF.wxEither("fc", 6 * 3600e3, () => cachedJSON(`${OM}?${latlonQS(g)}&hourly=precipitation&models=${MODELS.map(m => m[0]).join(",")}&forecast_days=7&timeformat=unixtime&timezone=Asia%2FJerusalem`, "fc", 2 * 3600e3, 60000)
        .then(j => {
          const t = j[0].hourly.time.map(x => x * 1000);
          const by = {};
          for (const [m] of MODELS) by[m] = j.map(l => l.hourly["precipitation_" + m]);
          return { t, by, at: Date.now() };
          // (a model the saved file below does not have yet comes out empty until the runner adds it)
        }), s => ({ t: s.t.map(x => x * 1000), by: Object.fromEntries(MODELS.map(([m]) => [m, s.by[m] || s.by[m + "025"] || s.by[m.replace("025", "")] || Object.values(s.by)[0].map(a => a.map(() => null))])), at: s.at })).catch(e => { fcP = null; throw e; });
    }
    return fcP;
  }
  // forecast windows: whole days (Israel) or 3-hour steps, from now on
  function fcWindows(t) {
    const now = Date.now(), today = ilDate(now), out = { days: [], steps: [] };
    for (let k = 0; k < 7; k++) { const d = addDays(today, k), t0 = Math.max(ilTime(d), now - 3600e3), t1 = ilTime(addDays(d, 1)); if (t1 <= t[t.length - 1] + 3600e3) out.days.push({ d, t0, t1, lbl: k === 0 ? "היום" : k === 1 ? "מחר" : dayLbl(d) }); }
    out.days.push({ d: "all", t0: now - 3600e3, t1: t[t.length - 1] + 1, lbl: "כל השבוע" });
    let s = Math.ceil(now / (3 * 3600e3)) * 3 * 3600e3;
    for (; s + 3 * 3600e3 <= t[t.length - 1] + 1; s += 3 * 3600e3) out.steps.push({ t0: s, t1: s + 3 * 3600e3 });
    return out;
  }
  // sum of the hours whose period ends within (t0, t1]: precipitation at time t is the hour before t
  const sumWin = (t, arr, t0, t1) => { let s = 0, any = false; for (let k = 0; k < t.length; k++) if (t[k] > t0 && t[k] <= t1) { if (arr[k] != null) { s += arr[k]; any = true; } } return any ? s : null; };
  function fcField(F, model, win, cosmo = null, grid = null) {
    const pick = m => F.by[m].map(a => sumWin(F.t, a, win.t0, win.t1));
    if (model !== "mean") return pick(model);
    const all = MODELS.map(([m]) => pick(m));
    return all[0].map((_, n) => {
      const vs = all.map(a => a[n]).filter(v => v != null);
      const cm = cosmo && grid ? sample(cosmo.g, cosmo.vals, ...grid.pts[n]) : null;
      return vs.length || cm != null ? (vs.reduce((s, v) => s + v, 0) + 2 * (cm ?? 0)) / (vs.length + (cm == null ? 0 : 2)) : null;
    });
  }
  const modelName = m => m === COSMO ? "COSMO-IL" : m === "mean" ? "ממוצע המודלים" : MODELS.find(x => x[0] === m)[1];
  // COSMO is a separate native-grid forecast, not part of the Open-Meteo average.
  const COSMO = "cosmo-il";
  let cosmoP = null, cosmoLoadedAt = 0;
  function loadCosmo() {
    if (!cosmoP || Date.now() - cosmoLoadedAt > 5 * 60e3) {
      cosmoLoadedAt = Date.now();
      // the runner keeps the newest IMS run on wx-data (tools/cosmo_fetch.py); the copy beside the page is the fallback
      const tk = Math.floor(cosmoLoadedAt / 300e3);
      cosmoP = getJSON("https://raw.githubusercontent.com/meir9884/hiking-map/wx-data/cosmo.json?t=" + tk)
        .catch(() => getJSON("cosmo.json?t=" + tk)).then(m => {
        const run = m.run * 1000, slots = m.windows, n = m.nx * m.ny;
        if (m.schema !== 1 || m.model !== "COSMO-IL" || m.stepHours !== 3 || m.unit !== .1 ||
            !Number.isFinite(run) || !Number.isInteger(slots) || slots < 1 || slots > 32 ||
            !Number.isInteger(n) || n < 1 || n > 20000 || ![m.lat0, m.lon0, m.step].every(Number.isFinite) || m.step <= 0) throw Error("Invalid COSMO data");
        const bytes = Uint8Array.from(atob(m.rain), c => c.charCodeAt(0));
        if (bytes.length !== slots * n * 2) throw Error("Incomplete COSMO data");
        const g = { lat0: m.lat0, lon0: m.lon0, step: m.step, nx: m.nx, ny: m.ny,
          outline: [[m.lon0, m.lat0], [m.lon0 + (m.nx - 1) * m.step, m.lat0],
            [m.lon0 + (m.nx - 1) * m.step, m.lat0 + (m.ny - 1) * m.step], [m.lon0, m.lat0 + (m.ny - 1) * m.step]],
          pos: new Map(Array.from({length: n}, (_, k) => [k, k])),
          pts: Array.from({length:n}, (_, k) => [m.lat0 + Math.floor(k / m.nx) * m.step, m.lon0 + k % m.nx * m.step]) };
        return { run, slots, n, g, data: new DataView(bytes.buffer) };
      }).catch(e => { cosmoP = null; throw e; });
    }
    return cosmoP;
  }
  const COSMO_STEP = 3 * 3600e3;
  let cosmoLive = null, cosmoChecked = 0;
  function validCosmo(F, now = Date.now()) {
    return Boolean(F && F.run <= now && now - F.run <= 18 * 3600e3 && F.run + F.slots * COSMO_STEP > now);
  }
  function cosmoWindows(F, now = Date.now()) {
    const out = {days:[], steps:[]};
    if (!validCosmo(F, now)) return out;
    const start = Math.max(F.run, Math.floor(now / 3600e3) * 3600e3), end = F.run + F.slots * COSMO_STEP;
    const today = ilDate(now);
    for (let d = today; ilTime(d) < end; d = addDays(d, 1)) {
      const t0 = Math.max(start, ilTime(d)), midnight = ilTime(addDays(d, 1)), t1 = Math.min(end, midnight);
      if (t1 > t0) {
        const lbl = d === today ? "היום" : d === addDays(today, 1) ? "מחר" : dayLbl(d);
        out.days.push({d, t0, t1, lbl: t1 < midnight ? lbl + " (חלקי)" : lbl});
      }
    }
    out.days.push({d:"all", t0:start, t1:end, lbl:"כל הטווח"});
    for (let t0 = F.run + Math.floor((now - F.run) / COSMO_STEP) * COSMO_STEP; t0 < end; t0 += COSMO_STEP) out.steps.push({t0,t1:t0+COSMO_STEP});
    return out;
  }
  // COSMO's three-hour bins are apportioned across local midnight when needed.
  function cosmoWindow(C, win) {
    const F = C.cosmo, step = COSMO_STEP;
    if (!validCosmo(F) || win.t0 < F.run || win.t1 > F.run + F.slots * step || win.t1 <= win.t0) return null;
    const vals = new Float32Array(F.n);
    const first = Math.floor((win.t0 - F.run) / step), last = Math.ceil((win.t1 - F.run) / step);
    for (let k = first; k < last; k++) {
      const a = F.run + k * step, weight = (Math.min(win.t1, a + step) - Math.max(win.t0, a)) / step;
      for (let i = 0; i < F.n; i++) vals[i] += F.data.getUint16((k * F.n + i) * 2, true) / 10 * weight;
    }
    return { vals, g: F.g };
  }
  function cosmoPoint() {
    areaSync();
    const box = $("wx-pt"), fd = S.field; if (!box || !fd || !S.pt) return;
    const value = fSample(fd.F, fd.vals, S.pt.lat, S.pt.lng);
    box.replaceChildren(value == null ? "הנקודה מחוץ לכיסוי COSMO." :
      `תחזית בנקודה: ${mm(value)} מ״מ בחלון שנבחר. זו תחזית, לא מדידה.`);
  }
  async function renderFc(body) {
    const C = S.fc;
    // COSMO-IL (cosmo.json) comes from a file that is not refreshed automatically yet: its chip shows only while the run is fresh
    if (cosmoLive == null || Date.now() - cosmoChecked > 5 * 60e3) { cosmoChecked = Date.now(); loadCosmo().then(F => validCosmo(F), () => false).then(ok => { if (ok !== cosmoLive) { cosmoLive = ok; if (S.open && S.tab === "fc") render(); } }); }
    if (C.model === COSMO && cosmoLive === false) C.model = "mean";
    body.append(h("div", { class: "chips" },
      ...[...MODELS.map(([m, n, , , c]) => [m, n, c]), ...(cosmoLive ? [[COSMO, "COSMO-IL", "#047e87"]] : []), ["mean", "ממוצע", "#111827"]].map(([m, n, c]) => h("button", { class: "chip", type: "button", "aria-pressed": String(C.model === m), onclick: () => { fcPlay(false); C.model = m; render(); } },
        h("i", { style: `background:${c}` }), n))));
    const seg = h("div", { class: "seg", style: "margin:2px 0 8px" },
      ...[["3h", "כל 3 שעות"], ["day", "לפי יום"]].map(([v, t]) => h("button", { type: "button", "aria-pressed": String(C.mode === v), onclick: () => { C.mode = v; fcPlay(false); render(); } }, t)));
    body.append(seg);
    const box = h("div", {}, h("div", { class: "empty" }, SPIN(), ` טוען ${MODELS.length} מודלים…`));
    body.append(box);
    const tok = S.tok = (S.tok || 0) + 1;
    const native = C.model === COSMO;
    C.W = null;
    if (native) hideField();
    let g, F, W;
    try {
      g = await loadGrid();
      if (native) {
        F = await loadCosmo();
        if (!validCosmo(F)) throw Error("Stale COSMO run");
        F.g.outline = g.outline;
        W = cosmoWindows(F);
      } else { F = await loadFc(g); W = fcWindows(F.t); }
    } catch (e) {
      if (tok !== S.tok) return;
      const bt = $("wx-btm"); if (bt) bt.textContent = "אין תחזית כרגע";
      const slider = $("wx-bpos"); if (slider) slider.disabled = true;
      box.replaceChildren(h("div", { class: "warn" }, native ? "אין כרגע ריצת COSMO עדכנית במפה. " : "לא הצלחתי להביא את התחזיות. בדקו את החיבור ונסו שוב.",
        native ? h("a", {href:"https://ims.gov.il/he/ModelMaps", target:"_blank", rel:"noopener"}, "מפות השמ״ט ↗") : null)); return;
    }
    if (tok !== S.tok || S.tab !== "fc") return;
    C.g = g; C.F = native ? null : F; C.cosmo = native ? F : null;
    if (!native) loadCosmo().then(m => {
      if (tok === S.tok && S.tab === "fc" && C.model !== COSMO) { m.g.outline = g.outline; C.cosmo = m; if (C.model === "mean" || C.compare) drawFc(); }
    }).catch(() => {});
    if (native) loadFc(g).then(m => { if (tok === S.tok && S.tab === "fc" && C.model === COSMO) { C.F = m; if (C.compare) drawFc(); } }).catch(() => {});
    C.W = W;
    box.replaceChildren();
    if (C.mode === "day") {
      if (C.day >= W.days.length) C.day = 0;
      box.append(h("div", { class: "chips", id: "wx-days" }, ...W.days.map((w, k) => h("button", { class: "chip", type: "button", "aria-pressed": String(C.day === k), onclick: () => { C.day = k; drawFc(); box.querySelectorAll(".chips .chip").forEach((b, i) => b.setAttribute("aria-pressed", String(i === k))); } }, w.lbl))));
    } else {
      if (C.step >= W.steps.length) C.step = 0;
      const ctl = h("div", { class: "ctl" },
        h("button", { class: "rnd", id: "wx-fplay", type: "button", "aria-label": "הפעלה", onclick: () => fcPlay(!C.play) }),
        h("input", { type: "range", id: "wx-fpos", min: "0", max: String(W.steps.length - 1), value: String(C.step), "aria-label": "זמן", oninput: e => { fcPlay(false); C.step = +e.target.value; drawFc(); } }),
        h("div", { class: "tm", id: "wx-ftm" }, "—"));
      ctl.firstChild.innerHTML = PLAY;
      box.append(ctl);
    }
    box.append(h("div", { id: "wx-fleg" }),
      h("button", { class: "ghost", type: "button", style: "width:100%;margin-top:8px", onclick: e => { C.compare = !C.compare; e.currentTarget.textContent = C.compare ? "הסתרת ההשוואה" : "השוואה: כל המודלים זה לצד זה"; drawFc(); } }, C.compare ? "הסתרת ההשוואה" : "השוואה: כל המודלים זה לצד זה"),
      h("div", { id: "wx-minis" }),
      S.pt ? h("div", { id: "wx-pt" }) : h("div", { class: "an", id: "wx-pt" }, "לחצו על נקודה במפה כדי להשוות בה את כל המודלים, יום אחרי יום."),
      h("div", { class: "lnks" },
        h("a", { href: "https://ims.gov.il/he/RiskMaps", target: "_blank", rel: "noopener" }, "מפות מודלים של השירות המטאורולוגי ↗"),
        h("a", { href: "https://ims.gov.il/he/Forecasts", target: "_blank", rel: "noopener" }, "תחזית רשמית ↗")),
      native ? h("div", {class:"src"}, `COSMO-IL · השירות המטאורולוגי הישראלי · ריצה: ${fullLbl(F.run)} ${timeLbl(F.run)} · רשת כ־2.8 ק״מ. הטווח קצר יותר משל המודלים האחרים. תחזית בלבד ולא הודעת בטיחות; השמ״ט אינו צד לפרסום.`) :
      h("div", { class: "src" }, `המודלים: ${MODELS.map(m => `${m[1]} (${m[3]})`).join(", ")}. דרך `,
        h("a", { href: "https://open-meteo.com", target: "_blank", rel: "noopener" }, "Open-Meteo"),
        `, עודכן ${timeLbl(F.at)}. כשהמודלים חלוקים, התחזית לא בטוחה. הממוצע היומי נותן ל־COSMO משקל כפול כשיש ריצה עדכנית המכסה את כל החלון. בקצה היום חלון COSMO מחולק יחסית לזמן. בשאר הזמנים מוצג ממוצע של שלושת המודלים האחרים.`));
    drawFc();
    if (S.pt && !native) fcPoint();
  }
  function fcWin() { const C = S.fc; return C.mode === "day" ? C.W?.days[C.day] : C.W?.steps[C.step]; }
  function drawFc() {
    const C = S.fc, native = C.model === COSMO; if ((!C.F && !native) || S.tab !== "fc") return;
    const win = fcWin(); if (!win) return;
    const cosmo = cosmoWindow(C, win);
    if (native && !cosmo) { hideField(); fcPlay(false); render(); return; }
    const weighted = C.mode === "day" ? cosmo : null;
    C.cosmoUsed = Boolean(weighted && C.model === "mean");
    const g = native ? cosmo.g : C.g;
    const vals = native ? cosmo.vals : fcField(C.F, C.model, win, weighted, C.g);
    const long = C.mode === "day" && win.d === "all";
    const scale = C.mode === "3h" ? SCALES.short : long ? SCALES.mid : SCALES.short;
    showField(gridField(g), vals, scale);
    const leg = $("wx-fleg");
    if (leg) leg.replaceChildren(rainLegend(scale, `${C.cosmoUsed ? "ממוצע משוקלל · COSMO ×2" : modelName(C.model)} · ${C.mode === "day" ? win.lbl : "3 שעות"} (מ״מ)`));
    const tm = $("wx-ftm");
    if (tm && C.mode === "3h") { tm.replaceChildren(`${timeLbl(win.t0)}–${timeLbl(win.t1)}`, h("small", {}, fullLbl(win.t0).split(" · ")[0])); const p = $("wx-fpos"); if (p) p.value = String(C.step); }
    fcBarSync(win);
    if (C.mode === "day") document.querySelectorAll("#wx-days .chip").forEach((b, i) => b.setAttribute("aria-pressed", String(i === C.day)));
    const mb = $("wx-minis");
    if (mb) {
      mb.replaceChildren();
      if (C.compare) {
        const grid = h("div", { class: "minis" });
        const models = [...MODELS.map(x => [x[0], x[1]]), [COSMO, "COSMO-IL"], ["mean", "ממוצע"]];
        for (const [m, n] of models) {
          const mg = m === COSMO ? cosmo?.g : C.g;
          const v = m === COSMO ? cosmo?.vals : C.F ? fcField(C.F, m, win, weighted, mg) : null;
          if (!v) continue;
          const inland = Array.from(v).filter((x, k) => x != null && insideOutline(mg, mg.pts[k][1], mg.pts[k][0]));
          const avg = inland.reduce((s, x) => s + x, 0) / (inland.length || 1), mx = Math.max(0, ...inland);
          grid.append(h("button", { type: "button", "aria-pressed": String(C.model === m), onclick: () => { fcPlay(false); C.model = m; render(); } },
            paint(mg, v, scale, 76, { mini: true }), n, h("small", {}, `${mm(avg)} · עד ${mm(mx)}`)));
        }
        mb.append(grid, h("div", { class: "empty", style: "font-size:11px;padding:0" }, "מתחת לכל מפה: ממוצע בכל הארץ · המקסימום, במ״מ. לחיצה על מפה מציגה אותה על המפה הגדולה."));
      }
    }
    if (S.pt) { if (native) cosmoPoint(); else fcPointRefresh(); }
  }
  function fcPlay(on) {
    const C = S.fc; clearInterval(C.play); C.play = null;
    for (const id of S.tab === "fc" ? ["wx-fplay", "wx-bplay"] : []) { const b = $(id); if (b) { b.innerHTML = on ? PAUSE : PLAY; b.setAttribute("aria-label", on ? "עצירה" : "הפעלה"); } }
    if (on && (C.mode === "day" ? C.W?.days.length : C.W?.steps.length)) C.play = setInterval(() => { if (C.mode === "day") C.day = (C.day + 1) % C.W.days.length; else C.step = (C.step + 1) % C.W.steps.length; drawFc(); }, C.mode === "day" ? 1100 : 700);
  }

  // ---------- point: all models side by side, plus the ensembles (ENS_SETS) ----------
  const ptCache = new Map();
  async function fcPoint() {
    areaSync();
    const box = $("wx-pt"); if (!box || !S.pt) return;
    const { lat, lng } = S.pt, key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    box.className = ""; box.replaceChildren(h("div", { class: "empty" }, SPIN(), " משווה מודלים בנקודה…"));
    try {
      let P = ptCache.get(key);
      if (!P || Date.now() - P.at > 30 * 60e3) {
        const q = `latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}&forecast_days=7&timeformat=unixtime&timezone=Asia%2FJerusalem`;
        const [a, e] = await Promise.all([
          getJSON(`${OM}?${q}&hourly=precipitation,temperature_2m&models=${PT_MODELS.map(m => m[0]).join(",")}`),
          getJSON(`${ENS}?${q}&hourly=precipitation&models=${ENS_SETS.map(m => m[0]).join(",")}`).catch(() => getJSON(`${ENS}?${q}&hourly=precipitation&models=ecmwf_ifs025`)).catch(() => null)]);
        P = { a, e, at: Date.now() };
        ptCache.set(key, P);
      }
      if (S.tab !== "fc" || S.fc.model === COSMO || !S.pt || `${S.pt.lat.toFixed(2)},${S.pt.lng.toFixed(2)}` !== key) return;
      S.fc.P = P;
      fcPointRefresh();
    } catch { if (box.isConnected && S.fc.model !== COSMO) { box.className = "warn"; box.replaceChildren("לא הצלחתי להביא את התחזית לנקודה."); } }
  }
  function fcPointRefresh() {
    areaSync();
    const box = $("wx-pt"), C = S.fc, P = C.P; if (!box || !P || !C.W || !S.pt) return;
    const { lat, lng } = S.pt, t = P.a.hourly.time.map(x => x * 1000);
    const days = C.W.days.filter(w => w.d !== "all");
    const tab = PT_MODELS.map(([m]) => days.map(w => sumWin(t, P.a.hourly["precipitation_" + m] || [], w.t0, w.t1)));
    const tot = tab.map(r => r.some(v => v != null) ? r.reduce((s, v) => s + (v || 0), 0) : null);
    // ensembles: for each day, the share of runs with at least 1 mm. Every system counts the same, however many runs it has
    let ensP = null, ensMed = null, ensTxt = "";
    if (P.e?.hourly) {
      const te = P.e.hourly.time.map(x => x * 1000), sets = new Map();
      for (const k of Object.keys(P.e.hourly)) { const m = /^precipitation(?:_member\d+)?(?:_(.+))?$/.exec(k); if (!m) continue; const id = m[1] || "ecmwf_ifs025"; if (!sets.has(id)) sets.set(id, []); sets.get(id).push(k); }
      const live = [...sets].filter(([, ks]) => ks.some(k => P.e.hourly[k].some(v => v != null)));
      const mem = live.flatMap(([, ks]) => ks);
      ensP = days.map(w => {
        const shares = live.map(([, ks]) => { const v = ks.map(k => sumWin(te, P.e.hourly[k], w.t0, w.t1)).filter(x => x != null); return v.length ? v.filter(x => x >= 1).length / v.length : null; }).filter(x => x != null);
        return shares.length ? Math.round(100 * shares.reduce((a, b) => a + b, 0) / shares.length) : null; });
      const totals = mem.map(k => sumWin(te, P.e.hourly[k], days[0].t0, days[days.length - 1].t1)).filter(x => x != null).sort((a, b) => a - b);
      if (totals.length) ensMed = { p10: totals[Math.floor(totals.length * 0.1)], p50: totals[Math.floor(totals.length * 0.5)], p90: totals[Math.floor(totals.length * 0.9)] };
      const names = live.map(([id]) => (ENS_SETS.find(x => id.startsWith(x[0])) || [0, id])[1]);
      ensTxt = live.length > 1 ? `${mem.length} תרחישים מ-${live.length} אנסמבלים (\u2066${names.join(", ")}\u2069)` : `${mem.length} תרחישים של ${names[0] || "ECMWF"}`;
    }
    // analysis in words
    const ok = tot.map((v, k) => [PT_MODELS[k], v]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);
    const wetModels = ok.filter(x => x[1] >= 2);
    const lines = [];
    if (ok.length) {
      const hi = ok[0], lo = ok[ok.length - 1];
      if (hi[1] < 1) lines.push(h("span", {}, h("b", {}, "יבש: "), "כל המודלים צופים כמעט בלי גשם בשבוע הקרוב."));
      else {
        lines.push(h("span", {}, h("b", {}, `${wetModels.length} מתוך ${ok.length} מודלים`), " צופים גשם של 2 מ״מ ומעלה השבוע."));
        lines.push(h("span", {}, " הכי רטוב: ", h("b", {}, `${hi[0][1]} ${mm(hi[1])} מ״מ`), ", הכי יבש: ", h("b", {}, `${lo[0][1]} ${mm(lo[1])} מ״מ`), ". "));
        const ratio = (hi[1] + 1) / (lo[1] + 1);
        lines.push(ratio > 4 ? "הפער גדול: התחזית עדיין לא בטוחה, כדאי לבדוק שוב קרוב יותר למועד." : ratio > 2 ? "יש הסכמה שיירד גשם, אבל לא על הכמות." : "המודלים די מסכימים.");
        const dayWet = days.map((w, k) => [w, tab.filter(r => (r[k] || 0) >= 1).length]).filter(x => x[1] >= Math.ceil(ok.length / 2));
        if (dayWet.length) lines.push(h("div", { style: "margin-top:4px" }, "רוב המודלים צופים גשם: ", h("b", {}, dayWet.map(x => x[0].lbl).join(", ")), "."));
      }
      if (ensMed && hi[1] >= 1) lines.push(h("div", { style: "margin-top:4px" }, `לפי ${ensTxt}: בדרך כלל ${mm(ensMed.p10)}–${mm(ensMed.p90)} מ״מ השבוע, באמצע ${mm(ensMed.p50)} מ״מ.`));
    }
    // the table: days × models
    const cell = v => { const c = colorOf(v, SCALES.short); return h("td", { style: c ? `background:${c};color:${textOn(c)}` : "color:#9ca3af" }, v == null ? "—" : v < 0.1 ? "0" : mm(v)); };
    const table = h("table", { class: "mt" },
      h("tr", {}, h("th", {}, ""), ...PT_MODELS.map(m => h("th", { style: `color:${m[4]}` }, m[2]))),
      ...days.map((w, k) => h("tr", {}, h("td", {}, w.lbl), ...tab.map(r => cell(r[k])))),
      h("tr", { class: "tot" }, h("td", {}, "סה״כ"), ...tot.map(v => h("td", {}, v == null ? "—" : mm(v)))));
    if (ensP) table.append(h("tr", {}, h("td", { colspan: "8", style: "text-align:right;padding-top:8px;font-size:11px;color:var(--muted)" }, `סיכוי ל-1 מ״מ ומעלה לפי ${ensTxt}:`)),
      h("tr", {}, h("td", { colspan: "8", style: "padding:0" }, h("div", { style: "display:flex;gap:4px" }, ...days.map((w, k) => h("div", { style: `flex:1;text-align:center;font-size:11px;border-radius:6px;padding:3px 0;background:rgba(42,120,214,${(ensP[k] || 0) / 100 * 0.85 + 0.04});color:${(ensP[k] || 0) > 55 ? "#fff" : "#1e3a8a"}` }, `${ensP[k] ?? "—"}%`, h("div", { style: "font-size:9px;opacity:.8" }, w.lbl)))))));
    // cumulative lines: how much rain each model adds up over the week
    const chart = cumChart(t, P.a.hourly, days[0].t0, days[days.length - 1].t1);
    const tempTxt = (() => {
      const mx = PT_MODELS.map(([m]) => { const a = P.a.hourly["temperature_2m_" + m] || []; return days.map(w => { let x = -99; t.forEach((tt, k) => { if (tt > w.t0 && tt <= w.t1 && a[k] != null) x = Math.max(x, a[k]); }); return x > -99 ? x : null; }); });
      return days.slice(0, 3).map((w, k) => { const v = mx.map(r => r[k]).filter(x => x != null); return v.length ? `${w.lbl} ${Math.round(Math.min(...v))}°–${Math.round(Math.max(...v))}°` : ""; }).filter(Boolean).join(" · ");
    })();
    box.className = "";
    box.replaceChildren(
      h("div", { class: "pt", style: "margin-bottom:8px" },
        h("button", { class: "x", type: "button", onclick: () => { unkeep(true); clearPoint(); render(); } }, "✕"),
        (S.share = null, placeTitle(lat, lng, !(S.keep && keepPts(S.keep).length))),
        h("div", { class: "big" }, ok.length ? `${mm(ok[ok.length - 1][1])}–${mm(ok[0][1])}` : "—", h("span", { style: "font-size:15px;font-weight:500" }, " מ״מ השבוע")),
        h("div", { class: "sub" }, tempTxt ? "מקסימום חום לפי המודלים: " + tempTxt : "")),
      h("div", { class: "an" }, ...lines),
      table, chart,
      h("div", { class: "lnks" },
        h("a", { href: `https://www.meteoblue.com/he/weather/forecast/multimodel/${lat.toFixed(3)}N${lng.toFixed(3)}E`, target: "_blank", rel: "noopener" }, "Meteoblue מודלים ↗"),
        h("a", { href: `https://www.windy.com/?rain,${lat.toFixed(3)},${lng.toFixed(3)},10`, target: "_blank", rel: "noopener" }, "Windy ↗")));
  }
  function cumChart(t, H, t0, t1) {
    const W = 300, Ht = 90, x = tt => W - (tt - t0) / (t1 - t0) * W;
    const series = PT_MODELS.map(([m, n, , , c]) => { let s = 0; const pts = [[x(t0), 0]]; t.forEach((tt, k) => { if (tt > t0 && tt <= t1) { s += H["precipitation_" + m]?.[k] || 0; pts.push([x(tt), s]); } }); return { n, c, pts, s }; });
    const mx = Math.max(2, ...series.map(s => s.s));
    const svg = svgEl("svg", { class: "ch", viewBox: `0 -6 ${W} ${Ht + 22}`, style: "margin-top:12px" });
    for (let d = Math.ceil(t0 / 86400e3) * 86400e3; d < t1; d += 86400e3) { const xx = x(ilTime(ilDate(d))); if (xx > 0 && xx < W) svg.append(svgEl("line", { x1: xx, x2: xx, y1: 0, y2: Ht, stroke: "rgba(17,24,39,.07)" })); }
    for (const s of series) svg.append(svgEl("polyline", { points: s.pts.map(([a, b]) => `${a.toFixed(1)},${(Ht - b / mx * Ht).toFixed(1)}`).join(" "), fill: "none", stroke: s.c, "stroke-width": "1.8", "stroke-linejoin": "round" }));
    const t1t = svgEl("text", { x: W - 2, y: Ht + 12, "text-anchor": "end" }); t1t.textContent = "עכשיו"; svg.append(t1t);
    const t2t = svgEl("text", { x: 2, y: Ht + 12, "text-anchor": "start" }); t2t.textContent = "בעוד שבוע"; svg.append(t2t);
    const t3t = svgEl("text", { x: 2, y: 2, "text-anchor": "start" }); t3t.textContent = `${mm(mx)} מ״מ`; svg.append(t3t);
    return h("div", {}, h("h4", { style: "margin:12px 0 0" }, "גשם מצטבר לפי כל מודל"), svg,
      h("div", { class: "legend", style: "gap:8px;margin-top:4px" }, ...series.map(s => h("span", { style: "font-size:11px" }, h("i", { style: `background:${s.c};width:12px;height:3px;display:inline-block;margin-inline-end:4px;vertical-align:middle` }), s.n))));
  }

  // ======================================================================================
  // Panel
  // ======================================================================================
  const btn = h("button", { class: "icon-btn glass", id: "wx-btn", type: "button", title: "מזג אוויר: מכ״ם, גשם ותחזית", "aria-label": "מזג אוויר", "aria-expanded": "false" });
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 15.5a4.5 4.5 0 1 1 1.1-8.86A5.5 5.5 0 0 1 18.5 9a3.5 3.5 0 0 1-.5 6.97"/><path d="M8 18.5l-1 2M12 18.5l-1 2M16 18.5l-1 2"/></svg>';
  const tripBtn = $("trip-btn"); tripBtn ? tripBtn.before(btn) : document.querySelector(".top")?.append(btn);
  const panel = h("div", { class: "tp wxp glass", id: "wxp", role: "dialog", "aria-label": "מזג אוויר" });
  document.body.append(panel);
  const ORDER = ["peek", "half", "full"];
  const phone = matchMedia("(max-width: 640px)");
  const sheet = s => { panel.dataset.sheet = s; syncFloat(); };
  const floats = () => S.tab === "radar" || S.tab === "fc";   // these two rest as a small floating bar on a phone
  // a new visitor first meets the radar / forecast half open (and is shown that it folds down); once they know, it rests as the bar
  const knows = () => HF.store.get("hf_sheet_ok") || HF.store.get("hf_sheet_dn") || (HF.store.get("hf_sheet_dn_n") || 0) >= 3;
  const restSheet = () => phone.matches ? (floats() && knows() ? "peek" : "half") : "full";   // the radar rests as the floating bar
  // phones: the sheet follows the finger and settles on the nearest stop; pulled below the lowest stop it hides (the layer stays)
  HF.sheetDrag(panel, { get: () => panel.dataset.sheet || "half", set: sheet, scroller: () => panel.querySelector(".tp-b"),
    dismiss: () => { minimize(); HF.syncQuick(); },
    stops: () => { const i = HF.safeInset(); return { peek: floats() ? 84 : 178 + i.bottom, half: innerHeight * .46, full: innerHeight - 70 - i.top - i.bottom }; } });

  // scrollIntoView can also shift the RTL panel horizontally on WebKit.
  function scrollHistoryTo(target) {
    const scroller = target?.closest(".wx-hist-body");
    if (!scroller) return;
    const outer = scroller.getBoundingClientRect(), inner = target.getBoundingClientRect();
    const top = outer.top + scroller.clientTop, bottom = top + scroller.clientHeight;
    scroller.scrollLeft = 0;
    if (inner.top < top || inner.height > scroller.clientHeight) scroller.scrollTop += inner.top - top;
    else if (inner.bottom > bottom) scroller.scrollTop += inner.bottom - bottom;
  }

  function render() {
    histLocalMode();
    const scrollY = panel.querySelector(".tp-b")?.scrollTop || 0;
    const head = h("div", { class: "tp-h" },
      h("div", { style: "flex:1;font-size:19px;font-weight:700" }, S.tab === "fc" ? "תחזית" : "מכ״ם"),
      shareBtn(),
      h("button", { class: "off-btn", type: "button", "aria-label": "כיבוי (הורדה מהמפה)", title: "כיבוי – הורדה מהמפה", onclick: () => { close(); window.HF?.syncQuick?.(); } }),
      h("button", { class: "close", type: "button", "aria-label": "הסתרת החלון (השכבה נשארת)", style: "position:static", onclick: () => { minimize(); window.HF?.syncQuick?.(); } }));
    head.children[2].innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 3.5v8"/><path d="M6.6 7.2a7.5 7.5 0 1 0 10.8 0"/></svg>';
    head.lastChild.innerHTML = '<svg viewBox="0 0 14 14" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="width:14px;height:14px"><path d="M2 2l10 10M12 2 2 12"/></svg>';
    // v47: the "מכ״ם" chip = radar + past rain; the "תחזית" chip = model forecast + floods (floods live in flood.js)
    const TABS = S.tab === "fc" ? [["fc", "תחזית מודלים"], ["flood", "שיטפונות"]] : [["radar", "מכ״ם"], ["hist", "גשם שירד"]];
    const tabs = h("div", { class: "seg tabs" }, ...TABS.map(([v, t]) =>
      h("button", { type: "button", "aria-pressed": String(S.tab === v), onclick: () => v === "flood" ? toFlood() : setTab(v) }, t)));
    const body = h("div", { class: S.tab === "hist" ? "tp-b wx-hist-body" : "tp-b" });
    panel.classList.toggle("rdr", floats()); panel.classList.toggle("t-fc", S.tab === "fc");
    panel.replaceChildren(h("button", { class: "grab", type: "button", "aria-label": "הגדלה / הקטנה", onclick: () => { const i = ORDER.indexOf(panel.dataset.sheet || "half"); sheet(ORDER[(i + 1) % 3]); } }),
      ...(S.tab === "radar" ? [floatBar()] : S.tab === "fc" ? [fcBar()] : []), head, tabs, body);
    syncFloat();
    if (S.tab === "radar") renderRadar(body); else if (S.tab === "hist") renderHist(body); else renderFc(body);
    if (S.tab === "radar" && S.radar.frames.length) { radarUI(); radarShow(S.radar.i); }
    body.scrollTop = scrollY;
  }
  function setTab(v) {
    if (v === S.tab) return;
    S.tab = v; S.tok = (S.tok || 0) + 1;
    fcPlay(false);
    S.hid = false;
    if (phone.matches) { if (v === "radar" || v === "fc") panel.dataset.sheet = "peek"; else if (panel.dataset.sheet === "peek") panel.dataset.sheet = "half"; }
    if (v === "radar") { hideField(); render(); radarStart(); }
    else { radarStop(); render(); }
    if (v !== "hist") { fellOff(); stSync(); }
    store.set("hf_wx_tab", v);
  }
  // only one forecast layer on the map at a time: the floods tab takes the model colours off, and back
  function floodOff() { const f = document.getElementById("flood"); if (f?.checked) { f.checked = false; f.dispatchEvent(new Event("change")); } }
  function toFlood() { HF.inheritSheet = panel.dataset.sheet === "full" ? "full" : "half"; close(); const f = document.getElementById("flood"); f.checked = true; f.dispatchEvent(new Event("change")); window.HF?.syncQuick?.(); }
  function open(tab) {
    if (tab === "fc") floodOff();
    if (S.open && tab && tab !== S.tab) { setTab(tab); if (S.min) restore(); return; }   // other chip: switch the window
    if (S.keep) HF.hideCard(); else HF.closeCard();
    HF.toggleLayers(false); window.HFPlanner?.close?.();
    window.HFFlood?.minimize?.();   // one window at a time (the flood lines stay on the map)
    S.open = true; S.min = false; S.hid = false; panel.classList.add("open"); btn.setAttribute("aria-expanded", "true");
    if (tab) S.tab = tab; else S.tab = store.get("hf_wx_tab") || "radar";
    sheet(phone.matches ? (HF.inheritSheet || restSheet()) : "full"); HF.inheritSheet = null;   // a tab switch keeps the height
    render();
    if (S.tab === "radar") radarStart();
  }
  // X = hide the window only; the radar / forecast stays on the map until its quick-bar chip is tapped
  function unkeep(clear) { if (S.keep) { S.keep = null; $("wx-area")?.remove(); if (clear) HF.clearSel(); if (S.open && S.tab === "hist") histFell(S.tok); } }
  // from a stream / basin card: the radar, the rain that fell or the forecast, on that place (its outline stays on the map)
  function showAt(tab, ll, name, polys, lines) {
    S.keep = { kind: lines?.length ? "stream" : "basin", name, polys, lines };
    HF.hideCard(); HF.toggleLayers(false);
    if (!S.open) open(tab); else { window.HFFlood?.minimize?.(); if (tab === "fc") floodOff(); if (S.tab !== tab) setTab(tab); }
    S.min = false; panel.classList.add("open");
    fellOff(); $("wx-fell")?.replaceChildren();
    // rain that fell on a basin / along a stream is read over all of it: no pin. The forecast models are for one point
    if (tab === "radar") sheet(restSheet()); else if (ll) pick(ll, false, tab === "hist" && keepPts(S.keep).length > 0);
    areaSync(); syncFloat(); HF.syncQuick?.();
  }
  function minimize() { if (!S.open) return; unkeep(true); S.min = true; S.hid = false; panel.classList.remove("open"); clearPoint(); syncFloat(); }
  function restore() { if (!S.open) return; window.HFFlood?.minimize?.(); HF.closeCard(); S.min = false; S.hid = false; panel.classList.add("open"); sheet(restSheet()); }
  function close() {
    unkeep(true);
    S.open = false; S.min = false; S.hid = false; S.tok = (S.tok || 0) + 1;
    panel.classList.remove("open"); btn.setAttribute("aria-expanded", "false");
    radarStop(); fcPlay(false); hideField(); clearPoint(); syncFloat();
    fellOff(); stSync();
  }
  function fellOff() { if (FELL.shown) { FELL.shown = false; window.HFFlood?.hideList?.(); } }
  function clearPoint() { S.pt = null; S.marker?.remove(); S.marker = null; histLocalMode(); }
  function pick(ll, fly, noPin) {
    S.pt = { lat: ll.lat, lng: ll.lng };
    S.marker?.remove(); S.marker = null;
    if (!noPin) S.marker = new maplibregl.Marker({ color: "#111827", scale: 0.7 }).setLngLat([ll.lng, ll.lat]).addTo(map);
    if (fly) map.easeTo({ center: [ll.lng, ll.lat], zoom: Math.max(map.getZoom(), 8.5) });
    if (panel.dataset.sheet === "peek") sheet("half");
    if (S.tab === "hist") { if ($("wx-pt")) histPoint(); else render(); scrollHistoryTo($("wx-pt")); }
    else if (S.tab === "fc") { if ($("wx-pt")) { if (S.fc.model === COSMO) cosmoPoint(); else fcPoint(); } else render(); $("wx-pt")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
  }
  btn.addEventListener("click", () => S.open && !S.min ? close() : S.open ? restore() : open());

  // is it raining in the country now? for the dot on the "מכ״ם" chip. Our own radar sums when they are fresh,
  // otherwise what the models say about this hour (the forecast file): a hint to look, not a measurement.
  async function rainNow() {
    try {
      const ix = await rdIndex();
      if (Date.now() / 1000 - ix.updated < 50 * 60) {
        const hr = ix.hours[ix.hours.length - 1], v = await rdFile(`h/${hr}.png`, ix.units.h, ix.updated);
        let n = 0; for (let i = 0; i < v.length; i += 3) if (v[i] >= 0.5) n++;
        return n / (v.length / 3) > 0.005;
      }
    } catch { }
    const s = await HF.wxStatic("fc"); if (!s || Date.now() - s.at > 12 * 3600e3) return false;
    const now = Date.now() / 1000, k = s.t.findIndex(t => t > now); if (k < 0) return false;
    const ms = Object.values(s.by); let wet = 0;
    for (let n = 0; n < ms[0].length; n++) { let a = 0, c = 0; for (const m of ms) { const x = m[n][k]; if (x != null) { a += x; c++; } } if (c && a / c >= 0.3) wet++; }
    return wet / ms[0].length > 0.03;
  }
  // ---------- IMS stations: what is measured on the ground (tools/gauges.py, branch radar-data) ----------
  let stP = null, stAt = 0, stDays = null, stTimer = null;
  const stLoad = () => { if (!stP || Date.now() - stAt > 5 * 60e3) { stAt = Date.now(); stP = getJSON(RD + "stations.json?t=" + Math.floor(Date.now() / 300e3)).catch(e => { stP = null; throw e; }); } return stP; };
  // rain of every station for a period of "גשם שירד": mm, only when its readings cover (almost) the whole period
  async function stRain(H) {
    const j = await stLoad(), out = new Map();
    if (Date.now() / 1000 - j.at > 2 * 3600) return { j, out };
    const k = { "1h": "1", "3h": "3", "24h": "24" }[H.period];
    if (k) { for (const s of j.s) { const r = s.r?.[k]; if (r && r[1] >= 0.9) out.set(s.id, r[0]); } return { j, out }; }
    const today = ilDate(Date.now()), [from, to] = H.period === "3d" ? [addDays(today, -2), today] : periodRange(H);
    stDays ??= getJSON(RD + "g/days.json?t=" + Math.floor(Date.now() / 600e3)).catch(() => { stDays = null; return {}; });
    const D = await stDays; let need = 0; const sum = new Map(), cnt = new Map();
    for (let d = from; d <= to; d = addDays(d, 1)) {
      need += d === today ? Math.max(1, Math.floor((Date.now() - ilTime(d)) / 600e3) - 4) : 144;
      for (const [id, [v, n]] of Object.entries(D[d] || {})) { sum.set(id, (sum.get(id) || 0) + v); cnt.set(id, (cnt.get(id) || 0) + n); }
    }
    for (const [id, n] of cnt) if (n >= need * 0.9) out.set(id, sum.get(id));
    return { j, out };
  }
  function stDraw(j, lbl) {
    const feats = j.s.map(s => { const l = lbl(s); return l && { type: "Feature", geometry: { type: "Point", coordinates: s.ll }, properties: { lbl: l[0], c: l[1], k: l[2], s: JSON.stringify(s) } }; }).filter(Boolean);
    const fc = { type: "FeatureCollection", features: feats };
    if (map.getSource("wx-st")) return map.getSource("wx-st").setData(fc);
    map.addSource("wx-st", { type: "geojson", data: fc });
    map.addLayer({ id: "wx-st", type: "symbol", source: "wx-st",
      layout: { "text-field": ["get", "lbl"], "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 7, 11, 11, 13.5], "text-padding": 4, "symbol-sort-key": ["get", "k"] },
      paint: { "text-color": ["get", "c"], "text-halo-color": "rgba(255,255,255,.95)", "text-halo-width": 2.4 } });
  }
  // the stations' rain in one frame of the slider in "גשם שירד": an hour (10-minute files g/DAY.json), a day or a month
  // (g/days.json). A station shows only when its readings cover the frame; r = null puts the window's total back.
  const stDayFiles = new Map();
  let stFrameRev = 0;
  async function stFrame(r) {
    const rev = ++stFrameRev;
    if (!r) return stSync();
    try {
      const j = await stLoad(), out = new Map();
      if (r.hour) {
        const day = ilDate(r.d), k0 = Math.round((r.d - ilTime(day)) / 600e3);
        if (!stDayFiles.has(day)) stDayFiles.set(day, getJSON(RD + `g/${day}.json?t=` + Math.floor(Date.now() / 600e3)).catch(() => { stDayFiles.delete(day); return {}; }));
        const G = await stDayFiles.get(day);
        for (const [id, a] of Object.entries(G)) { const xs = (a || []).slice(k0, k0 + 6).filter(x => x != null); if (xs.length >= 5) out.set(id, xs.reduce((p, x) => p + x, 0)); }
      } else {
        stDays ??= getJSON(RD + "g/days.json?t=" + Math.floor(Date.now() / 600e3)).catch(() => { stDays = null; return {}; });
        const D = await stDays, days = r.month ? Object.keys(D).filter(d => d.startsWith(r.d.slice(0, 7))) : [r.d];
        const want = r.month ? new Date(Date.UTC(+r.d.slice(0, 4), +r.d.slice(5, 7), 0)).getUTCDate() * 144 : 144;
        const sum = new Map(), cnt = new Map();
        for (const d of days) for (const [id, [v, n]] of Object.entries(D[d] || {})) { sum.set(id, (sum.get(id) || 0) + v); cnt.set(id, (cnt.get(id) || 0) + n); }
        for (const [id, n] of cnt) if (n >= want * (r.part ? 0.3 : 0.9)) out.set(id, sum.get(id));
      }
      if (rev !== stFrameRev || !(S.open && S.tab === "hist")) return;
      stDraw(j, s => out.get(s.id) >= 0.1 ? [mm(out.get(s.id)) + " מ״מ", "#0b3d91", -out.get(s.id)] : null);
    } catch (e) { console.warn(e); }
  }
  const stGone = () => { if (map.getLayer("wx-st")) map.removeLayer("wx-st"); if (map.getSource("wx-st")) map.removeSource("wx-st"); };
  // the stations on the map: the measured rain of the period while "גשם שירד" is up, otherwise (the layer switch) what they read now
  async function stSync() {
    const hist = S.open && S.tab === "hist", sw = document.getElementById("stations")?.checked;
    clearInterval(stTimer); stTimer = null;
    if (!hist && !sw) return stGone();
    try {
      if (hist) { const { j, out } = await stRain(S.hist); if (!(S.open && S.tab === "hist")) return; stDraw(j, s => out.get(s.id) >= 0.1 ? [mm(out.get(s.id)) + " מ״מ", "#0b3d91", -out.get(s.id)] : null); }
      else {
        const j = await stLoad(), old = Date.now() / 1000 - j.at > 2 * 3600;
        stDraw(j, s => s.t == null || old ? null : (r => [`${Math.round(s.t)}°${r >= 0.1 ? " · " + mm(r) + " מ״מ" : ""}`, r >= 0.1 ? "#0b5cad" : "#1f2937", -r])(s.r?.["1"]?.[0] || 0));
        stTimer = setInterval(stSync, 10 * 60e3);
      }
    } catch (e) { console.warn(e); stGone(); }
  }
  document.getElementById("stations")?.addEventListener("change", stSync);
  if (document.getElementById("stations")?.checked) map.once("idle", stSync);
  window.HFWeather = {
    stations: stSync,
    rainNow, open, close, minimize, restore, showAt, unkeep, setCvd, cvdOn,
    isOpen: () => S.open,
    get min() { return !!S.min; },
    get tab() { return S.tab; },
    // a tap on the map while the panel is open: with the sheet raised it picks the point (rain history / model comparison there),
    // or folds the radar back to its bar. With the sheet resting low (radar bar, forecast strip) the tap is an ordinary map tap:
    // it shows what is there (stream, basin, place), and closing that card brings the bar back
    // a long press with the rain / forecast window up: that exact point (a tap means the basin when basins are on the map)
    longPress(ll) { if (!S.open || S.min || S.tab === "radar" || !panel.classList.contains("open")) return false; unkeep(true); pick(ll); return true; },
    mapClick(ll, pt) {
      if (!S.open || S.min) return false;
      const low = phone.matches && panel.dataset.sheet === "peek";
      if (S.tab === "radar") { if (phone.matches && !low) { sheet("peek"); syncFloat(); return true; } return false; }
      if (low && S.tab === "fc") return false;
      const hit = pt && HF.hitAt?.(pt), K = S.keep, tab = S.tab, live = () => S.open && S.tab === tab;
      if (hit) {
        // 1st tap: the basin. 2nd tap, zoomed in on a stream: that stream. another tap on what is chosen: let go
        if (K && hit.stream && !(K.kind === "stream" && K.name === hit.stream)) { HF.pickStream(hit.stream).then(r => { if (r && live()) showAt(tab, ll, r.name, null, r.lines); }); return true; }
        if (K && (K.kind === "stream" || HF.selId?.() === hit.basin)) { unkeep(true); clearPoint(); render(); return true; }
        HF.basinAt(pt, ll)?.then(r => { if (live()) showAt(tab, ll, "אגן " + r.name, r.polys); }); return true;
      }
      unkeep(true); pick(ll); return true;
    },
    // fetch the live radar pictures ahead of the first time the radar is opened
    async warm() { const now = Math.floor(Date.now() / 300e3) * 300e3, ts = []; for (let t = now; t >= now - 150 * 60e3; t -= 300e3) ts.push(t); for (let k = 0; k < ts.length; k += 6) await Promise.all(ts.slice(k, k + 6).map(t => preload(radarName(t)))); },
    // a search result while the rain window is up: its numbers go straight into the window
    take(ll, get) {
      if (!S.open || S.min || S.tab === "radar") return false;
      const tab = S.tab; get().then(r => { if (r && S.open && S.tab === tab) showAt(tab, ll, r.name, r.polys, r.lines); });
      return true;
    },
  };
})();
