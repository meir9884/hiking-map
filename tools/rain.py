#!/usr/bin/env python3
"""Rain history grid for the weather panel (weather.js).

  python3 tools/rain.py grid                 -> data/wxgrid.json (grid points over Israel + outline)
  python3 tools/rain.py recent [days]        -> daily rain of the last days (Open-Meteo forecast API, model analysis)
  python3 tools/rain.py archive START END    -> older days from the Open-Meteo archive (ERA5), every 2nd grid point

Daily totals are kept in data/rain/YYYY-MM.json: {"YYYY-MM-DD": [rain in 0.1 mm per grid point, ...]}.
Only finished days (before today, Israel time) are written.
"""
import json, math, os, sys, time, urllib.request, datetime as dt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GRID = os.path.join(ROOT, "data", "wxgrid.json")
RAIN = os.path.join(ROOT, "data", "rain")
LAT0, LON0, STEP, NY, NX = 29.4, 34.2, 0.1, 41, 19
BUF = 0.13  # keep grid points this close (degrees) outside the outline, so the edges interpolate well

# Israel, the Golan, Judea & Samaria and Gaza (lon, lat), simplified by hand: good enough for a 10 km grid
OUTLINE = [
    (35.105, 33.093), (35.20, 33.10), (35.35, 33.06), (35.50, 33.09), (35.56, 33.27), (35.63, 33.25), (35.76, 33.33), (35.83, 33.28),
    (35.86, 33.14), (35.90, 32.98), (35.84, 32.82), (35.76, 32.72), (35.65, 32.68), (35.57, 32.64), (35.55, 32.40), (35.56, 32.10),
    (35.52, 31.85), (35.54, 31.75), (35.50, 31.50), (35.46, 31.25), (35.42, 31.10), (35.37, 30.92), (35.28, 30.70), (35.18, 30.45),
    (35.12, 30.20), (35.05, 29.95), (35.00, 29.62), (34.96, 29.49), (34.90, 29.49), (34.86, 29.62), (34.77, 29.90), (34.65, 30.20),
    (34.54, 30.50), (34.45, 30.78), (34.33, 31.05), (34.27, 31.22), (34.22, 31.32), (34.35, 31.45), (34.49, 31.60), (34.64, 31.80),
    (34.74, 32.03), (34.82, 32.30), (34.87, 32.50), (34.92, 32.70), (34.96, 32.83), (35.04, 32.85), (35.08, 32.95), (35.105, 33.093),
]


def inside(x, y, poly=OUTLINE):
    c = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def edge_dist(x, y, poly=OUTLINE):
    best = 9
    k = math.cos(math.radians(y))
    for (x1, y1), (x2, y2) in zip(poly, poly[1:]):
        ax, ay, bx, by, px, py = x1 * k, y1, x2 * k, y2, x * k, y
        dx, dy = bx - ax, by - ay
        t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy or 1)))
        best = min(best, math.hypot(px - ax - t * dx, py - ay - t * dy))
    return best


def make_grid():
    idx = []
    for j in range(NY):
        for i in range(NX):
            lon, lat = LON0 + i * STEP, LAT0 + j * STEP
            if inside(lon, lat) or edge_dist(lon, lat) < BUF:
                idx.append(j * NX + i)
    g = {"lat0": LAT0, "lon0": LON0, "step": STEP, "nx": NX, "ny": NY, "idx": idx, "outline": OUTLINE}
    with open(GRID, "w") as f:
        json.dump(g, f, separators=(",", ":"))
    print(len(idx), "grid points")
    return g


def load_grid():
    return json.load(open(GRID)) if os.path.exists(GRID) else make_grid()


def pts(g):
    return [(round(g["lat0"] + (k // g["nx"]) * g["step"], 2), round(g["lon0"] + (k % g["nx"]) * g["step"], 2)) for k in g["idx"]]


def get(url, tries=4):
    for a in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "hiking-map rain grid"})
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except Exception as e:
            print("retry", a, e, file=sys.stderr)
            time.sleep(30 + 30 * a)
    raise SystemExit("failed: " + url[:200])


def fetch_daily(base, points, extra, chunk, pause):
    """daily precipitation_sum for each point -> {date: [mm...]} in point order"""
    out = {}
    for c in range(0, len(points), chunk):
        part = points[c:c + chunk]
        url = (f"{base}?latitude={','.join(str(p[0]) for p in part)}&longitude={','.join(str(p[1]) for p in part)}"
               f"&daily=precipitation_sum&timezone=Asia%2FJerusalem{extra}")
        j = get(url)
        if isinstance(j, dict):
            j = [j]
        for k, loc in enumerate(j):
            for d, v in zip(loc["daily"]["time"], loc["daily"]["precipitation_sum"]):
                out.setdefault(d, [None] * len(points))[c + k] = v
        print(f"  {c + len(part)}/{len(points)}", file=sys.stderr)
        if c + chunk < len(points):
            time.sleep(pause)
    return out


def save(days, g):
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=2))).date().isoformat()  # close enough to Israel time for "finished days"
    os.makedirs(RAIN, exist_ok=True)
    by_month = {}
    for d, vals in days.items():
        if d >= today or all(v is None for v in vals):
            continue
        by_month.setdefault(d[:7], {})[d] = [0 if v is None else max(0, round(v * 10)) for v in vals]
    for m, dd in by_month.items():
        p = os.path.join(RAIN, m + ".json")
        cur = json.load(open(p)) if os.path.exists(p) else {}
        cur.update(dd)
        with open(p, "w") as f:
            f.write("{" + ",\n".join(f'"{d}":{json.dumps(cur[d], separators=(",", ":"))}' for d in sorted(cur)) + "}\n")
        print("wrote", m, len(dd), "days")
    idx = sorted(f[:7] for f in os.listdir(RAIN) if f.endswith(".json") and f != "index.json")
    with open(os.path.join(RAIN, "index.json"), "w") as f:
        json.dump({"months": idx, "n": len(g["idx"])}, f)


def fill_coarse(days, g, keep):
    """archive rows have values only on every 2nd grid point: fill the rest from their neighbours"""
    pos = {k: n for n, k in enumerate(g["idx"])}
    nx = g["nx"]
    for d, vals in days.items():
        full = [None] * len(g["idx"])
        for n, v in zip(keep, vals):
            full[n] = v
        for n, k in enumerate(g["idx"]):
            if full[n] is not None:
                continue
            j, i = divmod(k, nx)
            near = [full[pos[(j + dj) * nx + i + di]] for dj in (-1, 0, 1) for di in (-1, 0, 1)
                    if (j + dj) * nx + i + di in pos and full[pos[(j + dj) * nx + i + di]] is not None and (j + dj) % 2 == 0 and (i + di) % 2 == 0]
            full[n] = sum(near) / len(near) if near else 0
        days[d] = full
    return days


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "recent"
    if cmd == "grid":
        make_grid()
    elif cmd == "recent":
        g = load_grid()
        n = int(sys.argv[2]) if len(sys.argv) > 2 else 4
        chunk = 1000 if n <= 14 else max(10, 560 // math.ceil(n / 14))
        days = fetch_daily("https://api.open-meteo.com/v1/forecast", pts(g), f"&past_days={n}&forecast_days=1", chunk, 65)
        save(days, g)
    elif cmd == "archive":
        g = load_grid()
        start, end = sys.argv[2], sys.argv[3]
        keep = [n for n, k in enumerate(g["idx"]) if (k // g["nx"]) % 2 == 0 and (k % g["nx"]) % 2 == 0]
        allp = pts(g)
        nd = (dt.date.fromisoformat(end) - dt.date.fromisoformat(start)).days + 1
        chunk = max(5, 560 // math.ceil(nd / 14))
        days = fetch_daily("https://archive-api.open-meteo.com/v1/archive", [allp[n] for n in keep], f"&start_date={start}&end_date={end}", chunk, 65)
        save(fill_coarse(days, g, keep), g)
