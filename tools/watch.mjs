// Stream watch: a Telegram bot that tells the owner when something changes on the streams they follow.
//   node tools/watch.mjs            (GitHub Action, every 30 minutes)
// - the list lives in data/watch.json (the site reads it too); the owner edits it by writing to the bot:
//     "הוסף נחל צין" · "הסר נחל צין" · "רשימה" · "מצב"
// - every ~3 hours: the same 3-day flood estimate the site shows (flood.js), only for the watched streams.
//   A message goes out only when a day's level changed, the rain window moved, or the risk is gone.
// - every run: the IMS radar sums (branch radar-data). Rain falling now on a watched catchment = a message.
// Secrets: TG_TOKEN (from @BotFather), TG_CHAT (the owner's chat id; the bot tells it to whoever writes to it first).
// Test switches: WATCH_DRY=1 prints instead of sending · WATCH_FC=file.json forecast answer · WATCH_NOW=ISO time
//                WATCH_UPDATES=file.json Telegram updates · WATCH_RADAR=0 skips the radar
import fs from "node:fs";
import zlib from "node:zlib";

const DIR = new URL("../data/", import.meta.url);
const readJ = (n, d) => { try { return JSON.parse(fs.readFileSync(new URL(n, DIR), "utf8")); } catch { return d; } };
const E = process.env, DRY = !!E.WATCH_DRY, TOKEN = E.TG_TOKEN || "", CHAT = String(E.TG_CHAT || "").trim();
const NOW = E.WATCH_NOW ? new Date(E.WATCH_NOW) : new Date();
const SITE = "https://meir9884.github.io/hiking-map/";

// ---------- data ----------
const D = (() => { const s = fs.readFileSync(new URL("flood.js", DIR), "utf8"); return JSON.parse(s.slice(s.indexOf("]=") + 2).trim().replace(/;$/, "")); })();
const G = readJ("wxgrid.json");
G.pts = G.idx.map(k => [+(G.lat0 + Math.floor(k / G.nx) * G.step).toFixed(2), +(G.lon0 + (k % G.nx) * G.step).toFixed(2)]);
const watch = readJ("watch.json", { bot: "", streams: [] });
const state = readJ("watch_state.json", { offset: 0, fcAt: 0, s: {} });
const before = JSON.stringify(watch.streams);

// ---------- the flood estimate: same rules as flood.js ----------
const MODELS = ["ecmwf_ifs025", "icon_seamless", "gfs_seamless"], M = MODELS.length, DAYS_N = 3;
const LV = [15, 80, 400], DEP = [0.2, 1, 4], LVT = ["אין סיכון", "זרימה אפשרית", "שיטפון סביר", "שיטפון חזק"];
const lvlOf = (q, dep) => Math.min(q >= LV[2] ? 3 : q >= LV[1] ? 2 : q >= LV[0] ? 1 : 0, dep >= DEP[2] ? 3 : dep >= DEP[1] ? 2 : dep >= DEP[0] ? 1 : 0);
const abroad = line => { const [lo, la] = line[line.length >> 1]; return (la > 31 && la < 32.7 && lo > 35.58) || lo > 35.9 || la > 33.12 + (lo - 35.1) * 0.4; };
const SKIP = r => !/[א-ת]/.test(r.n) || /^נהר (הירדן|הירמוך)/.test(r.n) || abroad(r.line) || r.up > 5000;
const soak = (lat, lon) => lat < 31.15 || (lon > 35.22 && lat < 31.95) || (lon > 35.45 && lat < 32.5) ? 6 : lat < 31.6 ? 14 : 28;
const T = G.pts.map(([la, lo]) => soak(la, lo));
const PART = ["", "החלק העליון", "החלק האמצעי", "החלק התחתון"];
const conf = a => a >= 3 ? "כל 3 המודלים" : a === 2 ? "2 מתוך 3 מודלים" : "מודל אחד מתוך 3";

const byName = new Map();
for (const r of D.reaches) if (!SKIP(r)) { if (!byName.has(r.n)) byName.set(r.n, []); byName.get(r.n).push(r); }
// every forecast point above a section, with the km² it stands for
const wMemo = new Map();
const unitW = L => {
  if (wMemo.has(L)) return wMemo.get(L);
  const m = new Map(); wMemo.set(L, m);
  const u = D.units[L]; if (!u) return m;
  for (const [n, a] of u[1]) m.set(n, (m.get(n) || 0) + a);
  for (const ch of u[0]) for (const [n, a] of unitW(ch)) m.set(n, (m.get(n) || 0) + a);
  return m;
};
const reachW = r => { const m = new Map(r.w); for (const ch of r.ch) for (const [n, a] of unitW(ch)) m.set(n, (m.get(n) || 0) + a); return m; };

// ---------- time (Israel) ----------
const ilParts = d => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map(p => [p.type, p.value]));
const il = ilParts(NOW), today = `${il.year}-${il.month}-${il.day}`, hourNow = +il.hour, night = hourNow >= 23 || hourNow < 6;
const dayName = date => {
  const diff = Math.round((Date.parse(date) - Date.parse(today)) / 864e5), [, mo, da] = date.split("-");
  const wd = "אבגדהוש"[new Date(date + "T12:00:00Z").getUTCDay()];
  return `${["היום", "מחר", "מחרתיים"][diff] ?? ""} (יום ${wd}׳ ${+da}.${+mo})`.trim();
};
const hh = h => String(h).padStart(2, "0") + ":00";

// ---------- Telegram ----------
const out = [];   // what was sent, for the log
async function tg(method, body) {
  if (!TOKEN) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const j = await r.json(); if (!j.ok) console.log("telegram", method, "failed:", j.description); return j.ok ? j.result : null;
  } catch (e) { console.log("telegram", method, "error:", e.message); return null; }
}
async function send(text, { chat = CHAT, quiet = false } = {}) {
  out.push(text);
  if (DRY || !TOKEN || !chat) { console.log(`--- message${quiet ? " (silent)" : ""} ---\n${text}\n`); return; }
  await tg("sendMessage", { chat_id: chat, text, disable_notification: quiet, link_preview_options: { is_disabled: true } });
}

// ---------- commands ----------
const norm = s => s.replace(/["״'׳`]/g, "").replace(/\s+/g, " ").trim();
function find(q) {
  q = norm(q); if (!q) return { none: true };
  const names = [...byName.keys()], n2 = new Map(names.map(n => [norm(n), n]));
  for (const c of [q, "נחל " + q]) if (n2.has(c)) return { name: n2.get(c) };
  const hits = names.filter(n => norm(n).includes(q));
  if (hits.length === 1) return { name: hits[0] };
  return hits.length ? { many: hits.sort((a, b) => a.length - b.length).slice(0, 8) } : { none: true };
}
const HELP = `אני עוקב בשבילך אחרי נחלים ומודיע כשמשהו משתנה.

הוסף נחל צין
הסר נחל צין
רשימה - הנחלים שבמעקב
מצב - התחזית של כולם עכשיו

אני בודק הודעות, תחזית ומכ״ם בכל הרצה של הבדיקה האוטומטית, ועונה בהרצה הבאה.`;
let wantStatus = false; const added = [];
async function commands() {
  if (!TOKEN && !E.WATCH_UPDATES) return;
  if (TOKEN && !watch.bot) { const me = await tg("getMe"); if (me?.username) watch.bot = me.username; }
  const ups = E.WATCH_UPDATES ? JSON.parse(fs.readFileSync(E.WATCH_UPDATES, "utf8")) : await tg("getUpdates", { offset: state.offset || 0, timeout: 0, allowed_updates: ["message"] }) || [];
  for (const u of ups) {
    state.offset = Math.max(state.offset || 0, u.update_id + 1);
    const m = u.message, text = (m?.text || "").trim(); if (!m || !text) continue;
    const from = String(m.chat.id);
    if (!CHAT || from !== CHAT) {   // not the owner (or the owner is not set yet): only say the chat number
      if (m.chat.type === "private") await send(`מספר הצ׳אט שלך: ${from}\nכדי שהבוט יקשיב לך, שומרים את המספר הזה ב-GitHub כסוד בשם TG_CHAT.`, { chat: from });
      continue;
    }
    const add = text.match(/^(?:\/add|הוסף|הוסיפי|תוסיף|\+)\s+(.+)/), del = text.match(/^(?:\/remove|\/del|הסר|תסיר|מחק|-)\s+(.+)/);
    if (add || del) {
      const f = find((add || del)[1]);
      if (f.many) await send(`יש כמה נחלים כאלה. איזה מהם?\n${f.many.join("\n")}`);
      else if (f.none) await send(`לא מצאתי נחל בשם "${(add || del)[1]}" עם תחזית שיטפונות. נחלים קטנים מאוד (אגן של פחות מ-5 קמ״ר) לא נכללים.`);
      else if (add) { if (watch.streams.includes(f.name)) await send(`${f.name} כבר במעקב.`); else { watch.streams.push(f.name); added.push(f.name); } }
      else { const k = watch.streams.indexOf(f.name); if (k < 0) await send(`${f.name} לא היה במעקב.`); else { watch.streams.splice(k, 1); delete state.s[f.name]; await send(`הסרתי את ${f.name} מהמעקב.`); } }
    } else if (/^(\/list|רשימה)/.test(text)) await send(watch.streams.length ? `במעקב (${watch.streams.length}):\n${watch.streams.join("\n")}` : "אין עדיין נחלים במעקב. כתוב לי למשל: הוסף נחל צין");
    else if (/^(\/status|מצב)/.test(text)) wantStatus = true;
    else await send(HELP);
  }
}

// ---------- forecast for the watched streams ----------
async function forecast(points) {
  if (E.WATCH_FC) {   // test: {"mm": [day0, day1, day2], "from": hour, "len": hours} = the same rain on every point, in every model
    const t = JSON.parse(fs.readFileSync(E.WATCH_FC, "utf8")), days = [0, 1, 2].map(d => new Date(Date.parse(today) + d * 864e5).toISOString().slice(0, 10));
    const one = { daily: { time: days }, hourly: { time: days.flatMap(d => Array.from({ length: 24 }, (_, h) => `${d}T${hh(h)}`)) } };
    for (const m of MODELS) { one.daily[`precipitation_sum_${m}`] = t.mm; one.hourly[`precipitation_${m}`] = t.mm.flatMap(x => Array.from({ length: 24 }, (_, h) => h >= t.from && h < t.from + t.len ? x / t.len : 0)); }
    return points.map(() => one);
  }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${points.map(n => G.pts[n][0]).join(",")}&longitude=${points.map(n => G.pts[n][1]).join(",")}` +
    `&daily=precipitation_sum&hourly=precipitation&models=${MODELS.join(",")}&timezone=Asia%2FJerusalem&forecast_days=${DAYS_N}`;
  const r = await fetch(url); if (!r.ok) throw new Error("open-meteo " + r.status);
  const j = await r.json(); return Array.isArray(j) ? j : [j];
}
async function estimate() {
  const reaches = watch.streams.flatMap(n => byName.get(n) || []); if (!reaches.length) return null;
  const ws = new Map(reaches.map(r => [r, reachW(r)]));
  const points = [...new Set([...ws.values()].flatMap(m => [...m.keys()]))].sort((a, b) => a - b), at = new Map(points.map((n, k) => [n, k]));
  const fc = await forecast(points), dates = fc[0].daily.time.slice(0, DAYS_N), hours = fc[0].hourly.time;
  const res = {};
  for (const name of watch.streams) {
    const rs = byName.get(name) || []; if (!rs.length) continue;
    const per = rs.map(r => {
      const w = ws.get(r), q = [], lv = [];
      for (let m = 0; m < M; m++) { q.push([]); lv.push([]); for (let d = 0; d < DAYS_N; d++) {
        let Q = 0, A = 0;
        for (const [n, a] of w) { const x = fc[at.get(n)].daily[`precipitation_sum_${MODELS[m]}`]?.[d]; if (x != null) { A += a; if (x > T[n]) Q += a * (x - T[n]); } }
        q[m].push(Q); lv[m].push(lvlOf(Q, A > 0 ? Q / A : 0));
      } }
      return { r, w, q, lv };
    });
    const mid = a => [...a].sort((x, y) => x - y)[Math.floor(M / 2)];
    res[name] = dates.map((date, d) => {
      let lvl = 0, any = 0, top = null, topQ = -1;
      for (const p of per) {
        const l = mid(p.lv.map(x => x[d])), a = Math.max(...p.lv.map(x => x[d])), Q = mid(p.q.map(x => x[d]));
        any = Math.max(any, a);
        if (l > lvl || (l === lvl && Q > topQ)) { lvl = l; topQ = Q; top = p; }
      }
      const o = { date, lvl: lvl || (any >= 1 ? 0.5 : 0) };
      if (o.lvl > 0) {
        const tops = per.filter(p => mid(p.lv.map(x => x[d])) === lvl), parts = [...new Set(tops.map(p => p.r.pos))].sort();
        o.where = tops.length >= per.length * 0.8 ? "לכל האורך" : parts.length === 1 ? PART[parts[0]] : `${PART[parts[0]].replace("החלק ", "מהחלק ")} עד ${PART[parts[parts.length - 1]].replace("החלק ", "")}`;
        o.agree = top.lv.filter(x => x[d] >= 1).length;
        // when the rain falls on that catchment: hours of the day with a real rate, mean of the models
        let h0 = -1, h1 = -1, tot = 0; for (const a of top.w.values()) tot += a;
        for (let h = 0; h < hours.length; h++) {
          if (!hours[h].startsWith(date)) continue;
          let s = 0; for (const [n, a] of top.w) { let v = 0, c = 0; for (const mo of MODELS) { const x = fc[at.get(n)].hourly[`precipitation_${mo}`]?.[h]; if (x != null) { v += x; c++; } } if (c) s += a * v / c; }
          if (tot > 0 && s / tot >= 0.3) { const hr = +hours[h].slice(11, 13); if (h0 < 0) h0 = hr; h1 = hr + 1; }
        }
        if (h0 >= 0) o.win = [h0, Math.min(24, h1)];
      }
      return o;
    });
  }
  return res;
}
const lvText = l => l === 0.5 ? "זרימה אפשרית לפי מודל אחד בלבד" : LVT[l];
const dayLine = (o, was) => {
  let t = `${dayName(o.date)}: ${lvText(o.lvl)}`;
  if (was != null && was !== o.lvl) t += ` (קודם: ${lvText(was)})`;
  if (o.lvl >= 1) t += `\n   ${o.where} · ${conf(o.agree)}`;
  if (o.lvl > 0 && o.win) t += `\n   גשם באגן מ-${hh(o.win[0])} עד ${hh(o.win[1])}`;
  return t;
};
const fullStatus = (name, days) => days.some(o => o.lvl > 0) ? `${name}\n${days.filter(o => o.lvl > 0).map(o => dayLine(o)).join("\n")}` : `${name}: אין סיכון לשיטפון ב-3 הימים הקרובים.`;

async function forecastStep() {
  const due = NOW - (state.fcAt || 0) >= 2.5 * 3600e3;
  if (!watch.streams.length || !(due || added.length || wantStatus)) return;
  let res; try { res = await estimate(); } catch (e) { console.log("forecast failed:", e.message); if (added.length) await send(`הוספתי למעקב: ${added.join(", ")}.\nהתחזית לא זמינה כרגע, אעדכן בבדיקה הבאה.`); else if (wantStatus) await send("התחזית לא זמינה כרגע. נסה שוב בעוד שעה."); return; }
  if (!res) return;
  state.fcAt = +NOW;
  const alerts = [];
  for (const [name, days] of Object.entries(res)) {
    const old = state.s[name], isNew = !old?.days;
    if (!isNew) {
      const lines = [];
      for (const o of days) {
        const was = old.days[o.date]?.l ?? 0, ow = old.days[o.date]?.w;
        const moved = o.lvl >= 1 && was === o.lvl && o.win && ow && Math.abs(o.win[0] - ow[0]) >= 3;
        if (was !== o.lvl) lines.push(dayLine(o, was)); else if (moved) lines.push(dayLine(o) + `\n   (קודם: מ-${hh(ow[0])})`);
      }
      const hadRisk = Object.entries(old.days).some(([d, v]) => d >= today && v.l > 0), hasRisk = days.some(o => o.lvl > 0);
      if (hadRisk && !hasRisk) alerts.push(`${name}: אין יותר סיכון לשיטפון ב-3 הימים הקרובים.`);
      else if (lines.length) alerts.push(`${name}\n${lines.join("\n")}`);
    }
    state.s[name] = { ...(old || {}), days: Object.fromEntries(days.map(o => [o.date, { l: o.lvl, ...(o.win ? { w: o.win } : {}) }])) };
  }
  if (added.length) await send(`הוספתי למעקב: ${added.join(", ")}.\n\n${added.filter(n => res[n]).map(n => fullStatus(n, res[n])).join("\n\n")}`);
  if (wantStatus) await send(`המצב עכשיו:\n\n${Object.entries(res).map(([n, d]) => fullStatus(n, d)).join("\n\n")}\n\n${SITE}`);
  else if (alerts.length) await send(`שינוי בתחזית השיטפונות:\n\n${alerts.join("\n\n")}\n\n${SITE}`, { quiet: night });
}

// ---------- rain falling now: the IMS radar sums ----------
const RD = "https://raw.githubusercontent.com/meir9884/hiking-map/radar-data/";
function png16(buf) {   // 16-bit grayscale, rows without a filter (as tools/radar.py writes them)
  let pos = 8; const idat = []; let w = 0, h = 0;
  while (pos < buf.length) { const ln = buf.readUInt32BE(pos), typ = buf.toString("latin1", pos + 4, pos + 8), body = buf.subarray(pos + 8, pos + 8 + ln); pos += 12 + ln; if (typ === "IHDR") { w = body.readUInt32BE(0); h = body.readUInt32BE(4); } if (typ === "IDAT") idat.push(body); }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = 1 + w * 2;
  return { w, h, at: (x, y) => raw.readUInt16BE(y * stride + 1 + x * 2) };
}
async function radarStep() {
  if (E.WATCH_RADAR === "0" || !watch.streams.length) return;
  let ix, img;
  try {
    ix = await (await fetch(RD + "index.json")).json();
    if (NOW / 1000 - ix.updated > 3600 && E.WATCH_RADAR !== "debug") { console.log("radar sums are", Math.round((NOW / 1000 - ix.updated) / 60), "minutes old: skipped"); return; }
    const hrs = ix.hours.slice(-2), ims = [];
    for (const h of hrs) { const r = await fetch(`${RD}h/${h}.png`); if (r.ok) ims.push(png16(Buffer.from(await r.arrayBuffer()))); }
    if (!ims.length) return; img = ims;
  } catch (e) { console.log("radar failed:", e.message); return; }
  const [lon0, latN] = ix.corners[0], [lon1, latS] = ix.corners[2], my = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360));
  const px = lo => (lo - lon0) / (lon1 - lon0) * ix.w, py = la => (my(latN) - my(la)) / (my(latN) - my(latS)) * ix.h;
  const memo = new Map();
  const ptRain = n => {   // mm in the last two radar hours (the current one is partial), mean over the forecast point's box
    if (memo.has(n)) return memo.get(n);
    const [la, lo] = G.pts[n], x0 = Math.max(0, Math.floor(px(lo - 0.05))), x1 = Math.min(ix.w, Math.ceil(px(lo + 0.05))), y0 = Math.max(0, Math.floor(py(la + 0.05))), y1 = Math.min(ix.h, Math.ceil(py(la - 0.05)));
    let s = 0, c = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { let v = 0; for (const im of img) v += im.at(x, y); s += v * ix.units.h; c++; }
    const v = c ? s / c : null; memo.set(n, v); return v;
  };
  const hits = [];
  for (const name of watch.streams) {
    const rs = byName.get(name); if (!rs?.length) continue;
    const st = state.s[name] ||= {}; if (st.rainAt && NOW - st.rainAt < 6 * 3600e3) continue;
    const w = reachW(rs.reduce((a, b) => (b.up > a.up ? b : a)));
    let s = 0, tot = 0, peak = 0; for (const [n, a] of w) { const v = ptRain(n); if (v == null) continue; s += a * v; tot += a; if (a >= 1) peak = Math.max(peak, v); }
    const mean = tot > 0 ? s / tot : 0;
    if (E.WATCH_RADAR === "debug") console.log("radar", name, "mean", mean.toFixed(2), "peak", peak.toFixed(2), "km2", tot.toFixed(0));
    if (mean >= 1 || peak >= 4) { st.rainAt = +NOW; hits.push(`${name}: כ-${mean < 10 ? mean.toFixed(1) : Math.round(mean)} מ״מ בממוצע על האגן, עד ${Math.round(peak)} מ״מ במוקד`); }
  }
  if (hits.length) await send(`יורד גשם עכשיו (מכ״ם, השעה-שעתיים האחרונות):\n\n${hits.join("\n")}\n\n${SITE}`);
}

await commands();
await forecastStep();
await radarStep();
for (const n of Object.keys(state.s)) if (!watch.streams.includes(n)) delete state.s[n];
if (!DRY || E.WATCH_SAVE) {
  fs.writeFileSync(new URL("watch.json", DIR), JSON.stringify(watch, null, 1) + "\n");
  fs.writeFileSync(new URL("watch_state.json", DIR), JSON.stringify(state) + "\n");
}
console.log(`watched: ${watch.streams.length} · messages: ${out.length}${before !== JSON.stringify(watch.streams) ? " · list changed" : ""}`);
