// Forecast files for the site, so a phone never depends on Open-Meteo's daily quota for its own network.
//   node tools/wx_cache.mjs OUT_DIR        (GitHub Action; the files go to the branch "wx-data")
// The site asks Open-Meteo itself only when these files are old, and falls back to them when it is refused.
//   fc.json     hourly rain, 3 models, 7 days, the whole grid      { at, t: [unix s], by: { model: [[mm…] per point] } }
//   recent.json hourly rain of the last 3 days + today             { at, t, v: [[mm…] per point] }
//   flood.json  daily rain, 3 models, 3 days (the flood estimate)  { at, time: [dates], rain: [model][day][point] }
//   card.json   daily weather per point for a place's card         { at, pts: [open-meteo "daily" objects] }
//   hours.json  hourly weather per point for a day's detail        { at, time: [...], pts: [[codes], [temps], [rain], [is_day]] }
// A file that could not be fetched is left as it was (the old copy stays on the branch).
import fs from "node:fs";
const OUT = process.argv[2] || "wx";
const G = JSON.parse(fs.readFileSync(new URL("../data/wxgrid.json", import.meta.url), "utf8"));
const P = G.idx.map(k => [+(G.lat0 + Math.floor(k / G.nx) * G.step).toFixed(2), +(G.lon0 + (k % G.nx) * G.step).toFixed(2)]);
const MODELS = ["ecmwf_ifs025", "icon_seamless", "gfs_seamless", "ecmwf_aifs025_single"], OM = "https://api.open-meteo.com/v1/forecast", TZ = "&timezone=Asia%2FJerusalem";
const FC_MODELS = ["ecmwf_ifs", "icon_seamless", "gfs_seamless", "ecmwf_aifs025_single"];   // the ids weather.js asks for
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r1 = v => v == null ? null : Math.round(v * 10) / 10;
async function grid(query, chunk = 100) {   // the whole grid, in parts; the service limits calls per minute
  const out = [];
  for (let c = 0; c < P.length; c += chunk) {
    const part = P.slice(c, c + chunk), url = `${OM}?latitude=${part.map(p => p[0]).join(",")}&longitude=${part.map(p => p[1]).join(",")}&${query}${TZ}`;
    for (let tries = 0; ; tries++) {
      const r = await fetch(url);
      if (r.ok) { const j = await r.json(); out.push(...(Array.isArray(j) ? j : [j])); break; }
      if (tries >= 3) throw new Error(`open-meteo ${r.status}: ${(await r.text()).slice(0, 100)}`);
      await sleep(r.status === 429 ? 65000 : 5000);
    }
    await sleep(1500);
  }
  if (out.length !== P.length) throw new Error("points " + out.length);
  return out;
}
const save = (name, obj) => { fs.mkdirSync(OUT, { recursive: true }); const s = JSON.stringify({ at: Date.now(), ...obj }); fs.writeFileSync(`${OUT}/${name}.json`, s); console.log(name, (s.length / 1024).toFixed(0), "KB"); };
const jobs = {
  async fc() { const j = await grid(`hourly=precipitation&models=${FC_MODELS.join(",")}&forecast_days=7&timeformat=unixtime`);
    save("fc", { t: j[0].hourly.time, by: Object.fromEntries(FC_MODELS.map(m => [m, j.map(l => (l.hourly["precipitation_" + m] || []).map(r1))])) }); },
  async flood() { const j = await grid(`daily=precipitation_sum&models=${MODELS.join(",")}&forecast_days=3`);
    save("flood", { time: j[0].daily.time, rain: MODELS.map(m => [0, 1, 2].map(d => j.map(l => r1(l.daily["precipitation_sum_" + m]?.[d])))) }); },
  async recent() { const j = await grid(`hourly=precipitation&past_days=3&forecast_days=1&timeformat=unixtime`);
    save("recent", { t: j[0].hourly.time, v: j.map(l => l.hourly.precipitation.map(r1)) }); },
  async card() { const j = await grid(`daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset&models=${MODELS.join(",")}&forecast_days=7`);
    save("card", { pts: j.map(l => l.daily) }); },
  async hours() { const j = await grid(`hourly=weather_code,temperature_2m,precipitation,is_day&forecast_days=7`);
    save("hours", { time: j[0].hourly.time, pts: j.map(l => [l.hourly.weather_code, l.hourly.temperature_2m.map(r1), l.hourly.precipitation.map(r1), l.hourly.is_day]) }); },
};
let failed = 0;
for (const [name, job] of Object.entries(jobs)) { try { await job(); } catch (e) { failed++; console.log(name, "failed:", e.message); } await sleep(20000); }
if (failed === Object.keys(jobs).length) process.exit(1);
