#!/usr/bin/env python3
"""Forecast archive for the flood history (flood.js).

Once a day, keep the 3-day rain forecast that the flood layer uses (ECMWF, ICON, GFS daily sums on the ~400 grid
points of data/wxgrid.json), so later we can compare what was forecast with the rain that fell (data/rain) and
with floods that were reported (data/floods.json).

  python3 tools/fc_archive.py          -> data/fcarchive/YYYY-MM.json  {"issue date": [9 rows: model0 day0..2, model1 ..., model2 ...]}

Values are 0.1 mm per grid point, in data/wxgrid.json order. An issue date that is already saved is not fetched again.
"""
import json, os, sys, time, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rain import load_grid, pts, get, ROOT

MODELS = ["ecmwf_ifs025", "icon_seamless", "gfs_seamless"]
DAYS = 3
OUT = os.path.join(ROOT, "data", "fcarchive")


def main():
    g = load_grid()
    P = pts(g)
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=2))).date().isoformat()
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, today[:7] + ".json")
    cur = json.load(open(path)) if os.path.exists(path) else {}
    if today in cur and "--force" not in sys.argv:
        print("already saved", today); return
    rows = [[0] * len(P) for _ in range(len(MODELS) * DAYS)]
    got = 0
    chunk = 100
    for c in range(0, len(P), chunk):
        part = P[c:c + chunk]
        url = ("https://api.open-meteo.com/v1/forecast?latitude=" + ",".join(str(p[0]) for p in part) + "&longitude=" + ",".join(str(p[1]) for p in part)
               + "&daily=precipitation_sum&models=" + ",".join(MODELS) + f"&timezone=Asia%2FJerusalem&forecast_days={DAYS}")
        j = get(url)
        if isinstance(j, dict):
            j = [j]
        for k, loc in enumerate(j):
            for m, mid in enumerate(MODELS):
                vals = loc["daily"].get("precipitation_sum_" + mid) or []
                for d in range(DAYS):
                    v = vals[d] if d < len(vals) else None
                    if v is not None:
                        rows[m * DAYS + d][c + k] = max(0, round(v * 10)); got += 1
        print(f"  {c + len(part)}/{len(P)}", file=sys.stderr)
        if c + chunk < len(P):
            time.sleep(40)
    if not got:
        raise SystemExit("no forecast values")
    cur[today] = rows
    with open(path, "w") as f:
        f.write("{" + ",\n".join(f'"{d}":{json.dumps(cur[d], separators=(",", ":"))}' for d in sorted(cur)) + "}\n")
    idx = sorted(f[:7] for f in os.listdir(OUT) if f.endswith(".json") and f != "index.json")
    with open(os.path.join(OUT, "index.json"), "w") as f:
        json.dump({"months": idx, "models": MODELS, "days": DAYS}, f)
    print("saved", today)


if __name__ == "__main__":
    main()
