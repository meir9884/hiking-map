#!/usr/bin/env python3
"""Rain gauges and weather stations of the Israel Meteorological Service, from its public "last hour" file
(imslasthour.xml: every station, a reading every 10 minutes, no key). The file holds one hour only, so it is read
every 10 minutes and the readings are kept:
  g/YYYY-MM-DD.json   { id: [144 x rain in the 10 minutes that end at 00:10, 00:20 ... 24:00, mm, null = no reading] }
  g/days.json         { date: { id: [mm that day, readings] } }   the last 400 days
  stations.json       the stations now: place, temperature, wind, humidity, and the rain of the last 1/3/6/12/24/48/72 hours
Station places come from tools/ims_stations.json (data.gov.il "ims_stat", through github.com/zomer-g/topo-il, MIT).
Times in the file are Israel standard time (UTC+2) all year.

  python3 tools/gauges.py OUT
"""
import sys, os, json, time, datetime as dt, urllib.request, xml.etree.ElementTree as ET

URL = "https://ims.gov.il/sites/default/files/ims_data/xml_files/imslasthour.xml"
HERE = os.path.dirname(os.path.abspath(__file__))
PLACES = json.load(open(os.path.join(HERE, "ims_stations.json"), encoding="utf-8"))
KEEP_DAYS = 45


def fetch():
    for a in range(3):
        try:
            req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (rain map; github.com/meir9884/hiking-map)"})
            with urllib.request.urlopen(req, timeout=40) as r: return r.read()
        except Exception as e:
            print("  gauges: fetch failed", repr(e)[:120]); time.sleep(4 + 6 * a)
    return None


def num(o, k):
    v = (o.findtext(k) or "").strip()
    try: return float(v)
    except ValueError: return None


def load_day(out, day):
    p = os.path.join(out, "g", day + ".json")
    return json.load(open(p)) if os.path.exists(p) else {}


def slot_of(t):
    """(day, slot) of a reading: the 10 minutes that end at t. 00:00 closes the day before."""
    m = t.hour * 60 + t.minute
    if m == 0: return (t - dt.timedelta(days=1)).strftime("%Y-%m-%d"), 143
    return t.strftime("%Y-%m-%d"), (m + 9) // 10 - 1


def rain_between(out, sid, t0, t1, cache):
    """(mm, readings, slots) of a station between two times (Israel standard time)"""
    mm = 0.0; n = 0; tot = 0
    t = t0 + dt.timedelta(minutes=10)
    while t <= t1:
        day, s = slot_of(t)
        if day not in cache: cache[day] = load_day(out, day)
        v = (cache[day].get(sid) or [None] * 144)[s]
        tot += 1
        if v is not None: mm += v; n += 1
        t += dt.timedelta(minutes=10)
    return mm, n, tot


def update(out):
    os.makedirs(os.path.join(out, "g"), exist_ok=True)
    data = fetch()
    if not data: return False
    days, latest = {}, {}
    for o in ET.fromstring(data).iter("Observation"):
        name = (o.findtext("stn_name") or "").strip(); sid = (o.findtext("stn_num") or "").strip()
        if name not in PLACES or not sid: continue
        try: t = dt.datetime.fromisoformat(o.findtext("time_obs"))
        except Exception: continue
        rain = num(o, "Rain")
        if rain is not None and 0 <= rain < 60:
            day, s = slot_of(t)
            if day not in days: days[day] = load_day(out, day)
            days[day].setdefault(sid, [None] * 144)[s] = round(rain, 1)
        if sid not in latest or latest[sid][0] < t: latest[sid] = (t, name, o)
    for day, d in days.items():
        with open(os.path.join(out, "g", day + ".json"), "w") as f: json.dump(d, f, separators=(",", ":"))
    if not latest: return False
    now = max(v[0] for v in latest.values())
    cache = dict(days); st = []
    for sid, (t, name, o) in sorted(latest.items(), key=lambda kv: int(kv[0])):
        lng, lat, alt, heb = PLACES[name]
        row = {"id": sid, "n": heb, "ll": [lng, lat], "alt": alt, "at": int((t - dt.timedelta(hours=2)).replace(tzinfo=dt.timezone.utc).timestamp()),
               "t": num(o, "TD"), "rh": num(o, "RH"), "ws": num(o, "WS"), "wd": num(o, "WD"), "gust": num(o, "WSmax")}
        if sid in cache.get(slot_of(t)[0], {}) or any(sid in d for d in cache.values()):
            r = {}
            for hrs in (1, 3, 6, 12, 24, 48, 72):
                mm, n, tot = rain_between(out, sid, now - dt.timedelta(hours=hrs), now, cache)
                r[str(hrs)] = [round(mm, 1), round(n / tot, 2)]      # mm, and which part of the time has readings
            row["r"] = r
        st.append({k: v for k, v in row.items() if v is not None})
    with open(os.path.join(out, "stations.json"), "w") as f:
        json.dump({"at": int(time.time()), "obs": now.strftime("%Y-%m-%dT%H:%M"), "s": st, "src": "IMS stations (ims.gov.il), 10-minute readings"}, f, ensure_ascii=False, separators=(",", ":"))
    # day totals, and drop old day files
    p = os.path.join(out, "g", "days.json"); D = json.load(open(p)) if os.path.exists(p) else {}
    files = sorted(f[:-5] for f in os.listdir(os.path.join(out, "g")) if f[:2] == "20" and f.endswith(".json"))
    for day in files[-3:]:
        d = cache.get(day) or load_day(out, day)
        D[day] = {sid: [round(sum(x for x in v if x is not None), 1), sum(1 for x in v if x is not None)] for sid, v in d.items()}
    for day in files[:-KEEP_DAYS]: os.remove(os.path.join(out, "g", day + ".json"))
    D = {k: D[k] for k in sorted(D)[-400:]}
    with open(p, "w") as f: json.dump(D, f, separators=(",", ":"))
    print("gauges:", len(st), "stations, readings up to", now.strftime("%H:%M"), "raining at", sum(1 for s in st if s.get("r", {}).get("1", [0])[0] > 0))
    return True


if __name__ == "__main__":
    update(sys.argv[1])
