#!/usr/bin/env python3
"""Rain that fell, from the Israel Meteorological Service radar (5-minute images, ims.gov.il).

Each radar image is a colour per pixel (about 600 m). The colour is turned back into rain intensity (mm/hour) along the
IMS colour bar, every image counts for 5 minutes, and the minutes are added up:
  h/YYYYMMDDHH.png   rain in that hour (Israel time), last 3 days            units 0.01 mm
  hb/YYYYMMDDHH.png  the same hour before the rain gauges corrected it (kept so a later, fuller gauge reading can redo it)
  d/YYYY-MM-DD.png   rain in that day                                        units 0.1 mm
  m/YYYY-MM.png      rain in that month (sum of the days we have)            units 0.1 mm
  index.json         what exists, the crop box and its map corners
Every file is a 16-bit grayscale PNG of the crop box (Israel and around it). Pure Python, no packages.

Calibration (index "calv"). The colours alone give about a third of the rain that gauges measure, and less far from
the radar (measured against 16 IMS stations, 2-6 Dec 2026). So:
  1. every sum is multiplied by PRIOR, a factor that grows with the distance from the radar (Bet Dagan);
  2. an hour is then corrected by the IMS rain gauges (tools/gauges.py, g/*.json): the ratio gauge / radar over the last
     6 hours at each station, spread between the stations, and what is still missing at a station (where the radar saw
     nothing) is added around it.

  python3 tools/radar.py OUT update          # new hours, finished days, months
  python3 tools/radar.py OUT backfill N      # N more past days straight from the IMS archive (newest missing first)
"""
import sys, os, io, json, math, zlib, struct, time, datetime as dt, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor

IMS = "https://ims.gov.il/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_{}_0.png"
N, E, S, W = 34.5318966003582659, 37.864813247553009, 29.4468656950938161, 31.7662931774178858   # corners of the IMS image (Web Mercator)
SIZE = 940
BAR = [(0.1, "#0165ef"), (0.2, "#00c3c9"), (0.7, "#00a09b"), (1.2, "#008c4d"), (2, "#00b02c"), (4, "#01d31c"), (6, "#12f218"), (9, "#7cff21"),
       (13, "#fefd19"), (18, "#ffcf00"), (24, "#ffa800"), (30, "#ff7d01"), (40, "#fb3f00"), (50, "#e10a12"), (100, "#d00078"), (200, "#ff00fe")]
BAR = [(v, tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))) for v, c in BAR]
KEEP_HOURS = 72
FIRST_DAY = "2025-11-25"
TZ_GUESS = dt.timezone(dt.timedelta(hours=2))

my = lambda la: math.log(math.tan(math.pi / 4 + la * math.pi / 360))
def px_x(lon): return int(round((lon - W) / (E - W) * SIZE))
def px_y(lat): return int(round((my(N) - my(lat)) / (my(N) - my(S)) * SIZE))
# crop: Israel and a margin around it (sea included, rain comes from there)
X0, X1, Y0, Y1 = px_x(33.9), px_x(36.2), px_y(33.6), min(SIZE, px_y(29.35))
CW, CH = X1 - X0, Y1 - Y0
def lon_of(x): return W + x / SIZE * (E - W)
def lat_of(y): return (2 * math.atan(math.exp(my(N) - y / SIZE * (my(N) - my(S)))) - math.pi / 2) * 180 / math.pi
CORNERS = [[round(lon_of(X0), 5), round(lat_of(Y0), 5)], [round(lon_of(X1), 5), round(lat_of(Y0), 5)],
           [round(lon_of(X1), 5), round(lat_of(Y1), 5)], [round(lon_of(X0), 5), round(lat_of(Y1), 5)]]


# ---------------- calibration ----------------
RADAR = (32.007, 34.815)          # Bet Dagan
CALV = 1
def km(la1, lo1, la2, lo2): return math.hypot((la1 - la2) * 111.2, (lo1 - lo2) * 111.2 * math.cos(math.radians((la1 + la2) / 2)))
def prior_at(lat, lon): return 3.0 * (1 + max(0.0, km(lat, lon, *RADAR) - 70) / 80)
_prior = None
def prior():
    global _prior
    if _prior is None:
        lats = [lat_of(Y0 + r + 0.5) for r in range(CH)]; lons = [lon_of(X0 + c + 0.5) for c in range(CW)]
        _prior = [min(7.0, prior_at(la, lo)) for la in lats for lo in lons]
    return _prior
def cell(lat, lon):
    """pixel of a place inside the crop box, or None"""
    x = int((lon - W) / (E - W) * SIZE) - X0; y = int((my(N) - my(lat)) / (my(N) - my(S)) * SIZE) - Y0
    return (x, y) if 1 <= x < CW - 1 and 1 <= y < CH - 1 else None
def around(v, x, y):
    return sum(v[(y + dy) * CW + x + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9

STEP = 6                          # the correction is worked out on every 6th pixel and stretched
def spread(points, fn):
    """a field over the crop box from values at stations: fn(list of (km, value)) at coarse nodes, then bilinear"""
    gw, gh = CW // STEP + 2, CH // STEP + 2
    nodes = []
    for j in range(gh):
        la = lat_of(Y0 + min(CH, j * STEP))
        for i in range(gw):
            lo = lon_of(X0 + min(CW, i * STEP))
            nodes.append(fn([(km(la, lo, p[0], p[1]), p[2]) for p in points]))
    out = [0.0] * (CW * CH)
    for r in range(CH):
        j = r // STEP; fy = (r % STEP) / STEP; a = j * gw; b = a + gw
        for c in range(CW):
            i = c // STEP; fx = (c % STEP) / STEP
            out[r * CW + c] = (nodes[a + i] * (1 - fx) + nodes[a + i + 1] * fx) * (1 - fy) + (nodes[b + i] * (1 - fx) + nodes[b + i + 1] * fx) * fy
    return out

def ratio_fn(ds):
    """gauge / radar between stations: nearer stations count more, and far from every station it goes back to 1"""
    sw = 0.35; s = 0.35 * 0.0        # the pull to "no correction", in log
    for d, v in ds:
        w = 1 / (1 + (d / 12) ** 2) ** 1.5
        sw += w; s += w * v
    return math.exp(s / sw)
def add_fn(ds):
    """what is still missing at the stations, fading within about 20 km"""
    sw = 0.0; s = 0.0; top = 0.0
    for d, v in ds:
        if d > 30: continue
        w = math.exp(-(d / 9) ** 2 / 2)
        sw += w; s += w * v; top = max(top, w)
    return s / sw * top if sw > 0 else 0.0

def correct(base, obs, window=None):
    """base: radar rain (already times PRIOR). obs: [(lat, lon, gauge mm of this period, gauge mm of the window,
    radar mm of the window)]. Returns the corrected field and how many stations were used."""
    if not obs: return base, 0
    rat = []
    for la, lo, g, gw, rw in obs:
        if max(gw, rw) < 0.5: continue                      # dry on both: says nothing about the ratio
        rat.append((la, lo, math.log(max(0.25, min(4.0, (gw + 0.3) / (rw + 0.3))))))
    out = base
    if rat:
        f = spread(rat, ratio_fn); out = [b * f[i] if b else 0.0 for i, b in enumerate(base)]
    res = []
    for la, lo, g, gw, rw in obs:
        c = cell(la, lo)
        if c: res.append((la, lo, g - around(out, *c)))
    if any(abs(r[2]) >= 0.2 for r in res):
        a = spread(res, add_fn); out = [max(0.0, o + a[i]) for i, o in enumerate(out)]
    return out, len(obs)

_gcache = {}
def gauge_day(out, day):
    if day not in _gcache:
        p = os.path.join(out, "g", day + ".json")
        try: _gcache[day] = json.load(open(p)) if os.path.exists(p) else {}
        except Exception: _gcache[day] = {}
    return _gcache[day]
_places = None
def places():
    """station id -> (lat, lon), from the stations file that tools/gauges.py writes next to the gauges"""
    return _places or {}
def load_places(out):
    global _places
    try: _places = {s["id"]: (s["ll"][1], s["ll"][0]) for s in json.load(open(os.path.join(out, "stations.json")))["s"]}
    except Exception: _places = {}
def gauge_hour(out, t):
    """{id: mm} of the stations that have all six readings of the hour that starts at t (Israel standard time)"""
    res = {}
    for sid in places():
        mm = 0.0; ok = True
        for k in range(1, 7):
            x = t + dt.timedelta(minutes=10 * k)
            day = (x - dt.timedelta(minutes=1)).strftime("%Y-%m-%d"); m = x.hour * 60 + x.minute
            v = (gauge_day(out, day).get(sid) or [None] * 144)[143 if m == 0 else m // 10 - 1]
            if v is None: ok = False; break
            mm += v
        if ok: res[sid] = mm
    return res


# ---------------- colour -> mm/hour, along the colour bar ----------------
_rate_cache = {}
def rate(rgb):
    """position of a colour on the IMS colour bar (the images blend between the bar colours), as mm/hour"""
    if rgb in _rate_cache: return _rate_cache[rgb]
    best = (1e9, 0.0)
    for (a, ca), (b, cb) in zip(BAR, BAR[1:]):
        d = [cb[i] - ca[i] for i in range(3)]; L = sum(x * x for x in d) or 1
        t = max(0.0, min(1.0, sum((rgb[i] - ca[i]) * d[i] for i in range(3)) / L))
        dist = sum((rgb[i] - ca[i] - t * d[i]) ** 2 for i in range(3))
        if dist < best[0]: best = (dist, math.exp(math.log(a) + t * (math.log(b) - math.log(a))))
    v = best[1] if best[0] <= 60 ** 2 else 0.0          # far from every bar colour: map text, borders, noise -> no rain
    _rate_cache[rgb] = v
    return v


# ---------------- PNG in and out (no packages) ----------------
def read_frame(data):
    """IMS radar PNG (palette, or RGB/RGBA in a few frames) -> list of mm/hour for the crop box"""
    pos, idat, pal, trns, w, h, bd, ct = 8, [], None, b"", 0, 0, 0, 0
    while pos < len(data):
        ln, typ = struct.unpack(">I4s", data[pos:pos + 8]); body = data[pos + 8:pos + 8 + ln]; pos += 12 + ln
        if typ == b"IHDR": w, h, bd, ct, _, _, il = struct.unpack(">IIBBBBB", body[:13])
        elif typ == b"PLTE": pal = [tuple(body[i:i + 3]) for i in range(0, len(body), 3)]
        elif typ == b"tRNS": trns = body
        elif typ == b"IDAT": idat.append(body)
    if w == SIZE and h == SIZE and ct in (0, 4): return [0.0] * (CW * CH)   # grey images: IMS writes these when there is no rain echo
    if w != SIZE or h != SIZE or bd != 8 or ct not in (2, 3, 6) or il: raise ValueError(f"unexpected image {w}x{h} depth {bd} type {ct}")
    bpp = {2: 3, 3: 1, 6: 4}[ct]
    if ct == 3:
        alpha = list(trns) + [255] * (len(pal) - len(trns))
        lut = [rate(pal[k]) if alpha[k] > 0 else 0.0 for k in range(len(pal))]
        if not any(lut): return [0.0] * (CW * CH)
    raw = zlib.decompress(b"".join(idat))
    out, stride, prev, p = [], w * bpp, bytearray(w * bpp), 0
    for r in range(Y1):
        f = raw[p]; line = bytearray(raw[p + 1:p + 1 + stride]); p += 1 + stride
        if f == 1:
            for i in range(bpp, stride): line[i] = (line[i] + line[i - bpp]) & 255
        elif f == 2:
            for i in range(stride): line[i] = (line[i] + prev[i]) & 255
        elif f == 3:
            for i in range(stride): line[i] = (line[i] + ((line[i - bpp] if i >= bpp else 0) + prev[i]) // 2) & 255
        elif f == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0; b = prev[i]; c = prev[i - bpp] if i >= bpp else 0
                pp = a + b - c; pa, pb, pc = abs(pp - a), abs(pp - b), abs(pp - c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        if r >= Y0:
            if ct == 3: out.extend(lut[k] for k in line[X0:X1])
            else:
                for x in range(X0, X1):
                    o = x * bpp
                    out.append(0.0 if ct == 6 and line[o + 3] == 0 else rate(tuple(line[o:o + 3])))
        prev = line
    return out


def write_png(path, vals, unit):
    raw = bytearray()
    for r in range(CH):
        raw.append(0)
        for v in vals[r * CW:(r + 1) * CW]:
            q = min(65535, int(round(v / unit)))
            raw += bytes((q >> 8, q & 255))
    def chunk(t, b): return struct.pack(">I", len(b)) + t + b + struct.pack(">I", zlib.crc32(t + b) & 0xffffffff)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", CW, CH, 16, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f: f.write(png)


def read_png16(path, unit):
    with open(path, "rb") as f:
        data = f.read()
    pos, idat = 8, []
    while pos < len(data):
        ln, typ = struct.unpack(">I4s", data[pos:pos + 8]); body = data[pos + 8:pos + 8 + ln]; pos += 12 + ln
        if typ == b"IDAT": idat.append(body)
    raw = zlib.decompress(b"".join(idat)); out = []; stride = 1 + CW * 2
    for r in range(CH):
        row = raw[r * stride + 1:(r + 1) * stride]
        out.extend(((row[2 * i] << 8) | row[2 * i + 1]) * unit for i in range(CW))
    return out


def despeckle(v):
    """a pixel may not be wetter than its wettest neighbour (kills single-pixel spikes and lone specks)"""
    out = v[:]
    for r in range(1, CH - 1):
        o = r * CW
        for c in range(1, CW - 1):
            x = v[o + c]
            if x <= 0: continue
            m = max(v[o + c - 1], v[o + c + 1], v[o - CW + c - 1], v[o - CW + c], v[o - CW + c + 1], v[o + CW + c - 1], v[o + CW + c], v[o + CW + c + 1])
            if x > m: out[o + c] = m
    return out


# ---------------- frames ----------------
def fetch(stamp, tries=3):
    for a in range(tries):
        try:
            req = urllib.request.Request(IMS.format(stamp), headers={"User-Agent": "Mozilla/5.0 (rain map; github.com/meir9884/hiking-map)"})
            with urllib.request.urlopen(req, timeout=40) as r: return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            time.sleep(3 + 5 * a)
        except Exception:
            time.sleep(3 + 5 * a)
    return None

POOL = ThreadPoolExecutor(6)
def frames(stamps):
    """stamp -> mm/hour list (or None when the image is missing)"""
    datas = list(POOL.map(fetch, stamps))
    out = []
    for s, d in zip(stamps, datas):
        try: out.append(read_frame(d) if d and d[:4] == b"\x89PNG" else None)
        except Exception as e: print("  skip image", s, e); out.append(None)
    return out


def accumulate(stamps):
    """rain (mm) over the 5-minute frames; missing frames are filled by scaling, None if too many are missing"""
    fr = frames(stamps)
    have = [f for f in fr if f is not None]
    if len(have) < max(1, int(len(stamps) * 0.6)): return None, len(have)
    k = 5 / 60 * len(stamps) / len(have)
    tot = [0.0] * (CW * CH)
    for f in have:
        for i, x in enumerate(f):
            if x: tot[i] += x
    return [x * k for x in tot], len(have)


def stamps_of_hour(day, hour):  # Israel wall-clock, as IMS names its files
    return [f"{day.replace('-', '')}{hour:02d}{m:02d}" for m in range(0, 60, 5)]


# ---------------- index ----------------
def load_index(out):
    p = os.path.join(out, "index.json")
    j = json.load(open(p)) if os.path.exists(p) else {}
    j.update({"w": CW, "h": CH, "corners": CORNERS, "units": {"h": 0.01, "d": 0.1, "m": 0.1}, "calv": CALV, "src": "IMS radar (ims.gov.il), summed every 5 minutes, corrected by the IMS rain gauges"})
    return j

def save_index(out, j):
    j["hours"] = sorted(f[:-4] for f in os.listdir(os.path.join(out, "h")) if f.endswith(".png")) if os.path.isdir(os.path.join(out, "h")) else []
    j["days"] = sorted(f[:-4] for f in os.listdir(os.path.join(out, "d")) if f.endswith(".png")) if os.path.isdir(os.path.join(out, "d")) else []
    j["updated"] = int(time.time())
    with open(os.path.join(out, "index.json"), "w") as f: json.dump(j, f, separators=(",", ":"))


def now_il():
    # Israel time without tz database: IST (+2) or IDT (+3, from the Friday before the last Sunday of March to the last Sunday of October)
    u = dt.datetime.now(dt.timezone.utc); y = u.year
    def last_sun(m): d = dt.date(y, m, 31 if m in (3, 10) else 30); return d - dt.timedelta(days=(d.weekday() + 1) % 7)
    start = dt.datetime.combine(last_sun(3) - dt.timedelta(days=2), dt.time(0), dt.timezone.utc)
    end = dt.datetime.combine(last_sun(10), dt.time(0), dt.timezone.utc) - dt.timedelta(hours=1)
    now_il.std = not (start <= u < end)
    return (u + dt.timedelta(hours=2 if now_il.std else 3)).replace(tzinfo=None)
now_il.std = True


def build_month(out, month, j):
    days = sorted(d for d in j.get("days", []) if d.startswith(month))
    if not days: return
    tot = [0.0] * (CW * CH)
    for d in days:
        for i, x in enumerate(read_png16(os.path.join(out, "d", d + ".png"), 0.1)):
            if x: tot[i] += x
    write_png(os.path.join(out, "m", month + ".png"), tot, 0.1)
    j.setdefault("months", {})[month] = len(days)
    print("month", month, len(days), "days")


def update(out):
    j = load_index(out)
    now = now_il()
    cur = now.replace(minute=0, second=0, microsecond=0)
    lag = dt.timedelta(minutes=12)                                   # IMS posts an image about 10 minutes after its time
    touched_days = set()
    for k in range(KEEP_HOURS, -1, -1):
        t = cur - dt.timedelta(hours=k)
        name = t.strftime("%Y%m%d%H"); p = os.path.join(out, "h", name + ".png")
        complete = t + dt.timedelta(hours=1) + lag <= now
        if os.path.exists(p) and complete and name not in j.get("partial", []): continue
        if t + lag > now: continue
        st = [s for s in stamps_of_hour(t.strftime("%Y-%m-%d"), t.hour) if dt.datetime.strptime(s, "%Y%m%d%H%M") + lag <= now]
        acc, n = accumulate(st)
        if acc is None: print("hour", name, "too few images", n); continue
        # an unfinished hour is scaled to the minutes that passed, not to the whole hour
        P = prior(); base = [x * P[i] if x else 0.0 for i, x in enumerate(despeckle(acc))]
        write_png(os.path.join(out, "hb", name + ".png"), base, 0.01)
        write_png(p, base, 0.01)
        j["partial"] = [x for x in j.get("partial", []) if x != name] + ([] if complete else [name])
        j.setdefault("gauged", {}).pop(name, None)
        print("hour", name, n, "images", "" if complete else "(so far)")
        touched_days.add(t.strftime("%Y-%m-%d"))
    # the rain gauges correct each finished hour; an hour is redone when more stations have reported it
    load_places(out); G = j.setdefault("gauged", {}); t_std = now if now_il.std else now - dt.timedelta(hours=1)
    for k in range(KEEP_HOURS, 0, -1):
        t = cur - dt.timedelta(hours=k); name = t.strftime("%Y%m%d%H")
        pb = os.path.join(out, "hb", name + ".png")
        if not os.path.exists(pb) or name in j.get("partial", []): continue
        ts = t if now_il.std else t - dt.timedelta(hours=1)                   # the gauges are kept in standard time
        gh = gauge_hour(out, ts)
        if len(gh) < 10 or len(gh) <= G.get(name, 0): continue
        base = read_png16(pb, 0.01)
        gw = {s: 0.0 for s in gh}; rw = {s: 0.0 for s in gh}; cells = {s: cell(*places()[s]) for s in gh}
        for b in range(6):                                                  # the window: this hour and the five before it
            tb = t - dt.timedelta(hours=b); pbb = os.path.join(out, "hb", tb.strftime("%Y%m%d%H") + ".png")
            ghb = gh if b == 0 else gauge_hour(out, ts - dt.timedelta(hours=b))
            if not os.path.exists(pbb): continue
            vb = base if b == 0 else read_png16(pbb, 0.01)
            for s in gh:
                if s in ghb and cells[s]: gw[s] += ghb[s]; rw[s] += around(vb, *cells[s])
        obs = [(places()[s][0], places()[s][1], gh[s], gw[s], rw[s]) for s in gh if cells[s]]
        fixed, n = correct(base, obs)
        write_png(os.path.join(out, "h", name + ".png"), fixed, 0.01)
        G[name] = len(gh); touched_days.add(t.strftime("%Y-%m-%d"))
        print("hour", name, "corrected by", n, "gauges")
    # drop old hours
    old = (cur - dt.timedelta(hours=KEEP_HOURS)).strftime("%Y%m%d%H")
    for sub in ("h", "hb"):
        for f in os.listdir(os.path.join(out, sub)):
            if f.endswith(".png") and f[:-4] < old: os.remove(os.path.join(out, sub, f))
    j["gauged"] = {k: v for k, v in j.get("gauged", {}).items() if k >= old}
    # finished days from their 24 hours
    today = now.strftime("%Y-%m-%d")
    for day in sorted({f[:4] + "-" + f[4:6] + "-" + f[6:8] for f in os.listdir(os.path.join(out, "h"))}):
        if day >= today or (os.path.exists(os.path.join(out, "d", day + ".png")) and day not in touched_days): continue
        hs = [os.path.join(out, "h", day.replace("-", "") + f"{H:02d}.png") for H in range(24)]
        if not all(os.path.exists(x) for x in hs): continue
        tot = [0.0] * (CW * CH)
        for x in hs:
            for i, v in enumerate(read_png16(x, 0.01)):
                if v: tot[i] += v
        write_png(os.path.join(out, "d", day + ".png"), tot, 0.1)
        j.setdefault("dayg", {})[day] = sum(1 for H in range(24) if day.replace("-", "") + f"{H:02d}" in j.get("gauged", {}))
        print("day", day, "from hours"); touched_days.add(day)
    save_index(out, j)
    for m in sorted({d[:7] for d in touched_days if os.path.exists(os.path.join(out, "d", d + ".png"))}):
        build_month(out, m, j)
    save_index(out, j)


def backfill(out, n, budget=1e9):
    t_start = time.time()
    j = load_index(out); save_index(out, j)
    have = set(j.get("days", [])); missing = j.get("missing", [])
    today = now_il().date()
    todo, d = [], today - dt.timedelta(days=1)
    while len(todo) < n and d.isoformat() >= FIRST_DAY:
        if d.isoformat() not in have and d.isoformat() not in missing: todo.append(d.isoformat())
        d -= dt.timedelta(days=1)
    months = set()
    for day in todo:
        if time.time() - t_start > budget: print("time budget used, stopping"); break
        t0 = time.time()
        st = [s for H in range(24) for s in stamps_of_hour(day, H)]
        acc, cnt = accumulate(st)
        if acc is None:
            print("day", day, "only", cnt, "images: skipped"); missing.append(day); continue
        P = prior()
        write_png(os.path.join(out, "d", day + ".png"), [x * P[i] if x else 0.0 for i, x in enumerate(despeckle(acc))], 0.1)
        months.add(day[:7])
        print("day", day, cnt, "images", f"{time.time() - t0:.0f}s")
    j["missing"] = missing
    save_index(out, j)
    for m in sorted(months): build_month(out, m, j)
    save_index(out, j)


FELL_VERSION = 2


def fell_day(out, day, today, index):
    """Read one day on the same basis as the rainfall viewer, or return unavailable."""
    gauged = index.get("gauged", {})
    dayg = index.get("dayg", {})
    partial = set(index.get("partial", ()))
    def read(path, unit, corrected):
        try:
            v = read_png16(path, unit)
        except (OSError, ValueError, IndexError, struct.error, zlib.error):
            return None
        # calibrated already (distance factor, then gauges); checked 12.2026 against the gauges, see fell() note
        return v

    name = day.replace("-", "")
    daily = os.path.join(out, "d", day + ".png")
    ng = dayg.get(day, 0)
    has_daily = day < today and os.path.isfile(daily)
    mixed = False   # every daily file is on one calibrated basis, whether or not gauges were in it
    partial_files = any(n.startswith(name) for n in partial)
    if has_daily and not mixed:
        v = read(daily, 0.1, ng >= 24)
        if v is not None:
            # Backfilled totals have no retained frame count; do not claim complete coverage.
            return v, 24, day not in dayg or partial_files, "gauges" if ng >= 24 else "radar"

    # A mixed daily file cannot be inverted: reconstruct it only if every hour still
    # exists AND the retained correction metadata agrees with the archived composition.
    vals, finished, modes, used = None, 0, set(), 0
    for hour in range(24):
        n = f"{name}{hour:02d}"
        corrected = gauged.get(n, 0) > 0
        v = read(os.path.join(out, "h", n + ".png"), 0.01, corrected)
        if v is None:
            continue
        if vals is None:
            vals = v
        else:
            for i, q in enumerate(v):
                if q:
                    vals[i] += q
        used += 1
        finished += n not in partial
        modes.add("gauges" if corrected else "radar")
    if vals is None or (mixed and (used != 24 or ng != sum(gauged.get(f"{name}{h:02d}", 0) > 0 for h in range(24)))):
        return None, 0, True, None
    return vals, finished, day == today or finished != 24, "mixed" if len(modes) == 2 else next(iter(modes))


def fell(out):
    """Publish estimated radar rain on the flood grid; not observations of streamflow.
    Calibration check (9-12.12.2026, 49 stations with 2 mm or more, each left out of its own correction):
    raw colours 0.33 of the gauges (median error 65%), with the distance factor 1.03 (33%), with the gauges as well 1.06 (34%,
    hourly 44% against 58%; north of 32.7 0.90 against 0.63). So the distance factor stays wherever no gauge reached."""
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "wxgrid.json")) as f:
        g = json.load(f)
    with open(os.path.join(out, "index.json")) as f:
        index = json.load(f)
    if index.get("calv") != 1:
        raise ValueError("unsupported archived radar calibration")
    pts = [(g["lat0"] + (k // g["nx"]) * g["step"], g["lon0"] + (k % g["nx"]) * g["step"]) for k in g["idx"]]
    half = g["step"] / 2; boxes = []
    for la, lo in pts:
        x0 = max(0, px_x(lo - half) - X0); x1 = min(CW, px_x(lo + half) - X0); y0 = max(0, px_y(la + half) - Y0); y1 = min(CH, px_y(la - half) - Y0)
        boxes.append([r * CW + c for r in range(y0, y1, 2) for c in range(x0, x1, 2)])
    def at(v): return [round(sum(v[i] for i in b) / len(b), 1) if b else None for b in boxes]
    now = now_il()
    out_data = {"version": FELL_VERSION, "at": int(time.time() * 1000), "days": [], "hours": [], "partial": [], "basis": [], "rain": []}
    today = now.date().isoformat()
    for days_ago in range(4, -1, -1):
        day = (now.date() - dt.timedelta(days=days_ago)).isoformat()
        v, finished, partial, mode = fell_day(out, day, today, index)
        out_data["days"].append(day)
        out_data["hours"].append(finished)
        out_data["partial"].append(partial)
        out_data["basis"].append(mode)
        out_data["rain"].append(at(v) if v is not None else None)
    path = os.path.join(out, "fell.json")
    with open(path + ".tmp", "w") as f:
        json.dump(out_data, f, separators=(",", ":"))
    os.replace(path + ".tmp", path)
    print("fell:", out_data["days"])


if __name__ == "__main__":
    out, cmd = sys.argv[1], sys.argv[2]
    for sub in ("h", "hb", "d"): os.makedirs(os.path.join(out, sub), exist_ok=True)
    if cmd == "update": update(out); fell(out)
    elif cmd == "fell": fell(out)
    elif cmd == "backfill": backfill(out, int(sys.argv[3]), float(sys.argv[4]) if len(sys.argv) > 4 else 1e9)
