"""Convert the Israel Meteorological Service 6-hour city forecast XML into a compact daily JSON.
usage: python3 tools/ims.py <isr_cities_1week_6hr_forecast.xml> <out.json>
Output: {"issued": "...", "locs": [{"n": name, "lat", "lon", "h", "d": [[date, rain_mm, tmin, tmax, code], ...]}]}"""
import json, sys, xml.etree.ElementTree as ET
from collections import OrderedDict

# Codes ranked by how much they matter to a hiker, so a day keeps its most significant weather.
RANK = [1020, 1510, 1140, 1560, 1540, 1530, 1060, 1070, 1080, 1520, 1010, 1570, 1260, 1580, 1590, 1310, 1320,
        1160, 1300, 1270, 1230, 1220, 1250]


def rank(c):
    return RANK.index(c) if c in RANK else len(RANK)


def num(e, tag, f=float):
    t = e.findtext(tag)
    try:
        return f(t)
    except (TypeError, ValueError):
        return None


root = ET.parse(sys.argv[1]).getroot()
import time
out = {"issued": root.findtext("Identification/IssueDateTime", ""), "ts": int(time.time()), "locs": []}
for loc in root.iter("Location"):
    md = loc.find("LocationMetaData")
    days = OrderedDict()
    for fc in loc.iter("Forecast"):
        date = (fc.findtext("ForecastTime") or "")[:10]
        d = days.setdefault(date, {"r": 0.0, "lo": None, "hi": None, "c": None})
        r = num(fc, "Rain")
        if r:
            d["r"] += r
        for v in (num(fc, "Temperature"), num(fc, "MinTemp"), num(fc, "MaxTemp")):
            if v is not None:
                d["lo"] = v if d["lo"] is None else min(d["lo"], v)
                d["hi"] = v if d["hi"] is None else max(d["hi"], v)
        c = num(fc, "WeatherCode", int)
        if c and (d["c"] is None or rank(c) < rank(d["c"])):
            d["c"] = c
    out["locs"].append({
        "n": md.findtext("LocationNameEng"),
        "lat": num(md, "DisplayLat"), "lon": num(md, "DisplayLon"), "h": num(md, "DisplayHeight", int),
        "d": [[k, round(v["r"], 1), v["lo"] and round(v["lo"]), v["hi"] and round(v["hi"]), v["c"]] for k, v in days.items() if k],
    })
json.dump(out, open(sys.argv[2], "w"), separators=(",", ":"), ensure_ascii=False)
print(len(out["locs"]), "locations, issued", out["issued"])
