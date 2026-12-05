"""Rebuild data/streams.js at full OSM detail (no simplification, rounded to ~1 m).
Keeps the same streams (names), order and properties as the current file.
usage: python3 -I build_streams.py <osm dir with part*.json> <current streams.js> <out streams.js> [fresh.json ...]
fresh.json: newer Overpass answers (out geom); every stream named there is replaced by its ways there."""
import glob, json, sys
ODIR, CUR, OUT = sys.argv[1:4]; FRESH = sys.argv[4:]
s = open(CUR).read(); cur = json.loads(s[s.index('"]=') + 3:].strip().rstrip(";"))["features"]
ways = {}
for fn in sorted(glob.glob(f"{ODIR}/part*.json")):
    for e in json.load(open(fn))["elements"]:
        if e.get("geometry"): ways[e["id"]] = e
by = {}
for e in ways.values():
    t = e["tags"]; n = t.get("name:he") or t.get("name")
    if n: by.setdefault(n, []).append([(p["lon"], p["lat"]) for p in e["geometry"]])
fresh = {}
for fn in FRESH:
    for e in json.load(open(fn))["elements"]:
        t = e.get("tags", {}); n = t.get("name:he") or t.get("name")
        if n and e.get("geometry"): fresh.setdefault(n, []).append([(p["lon"], p["lat"]) for p in e["geometry"]])
by.update(fresh)

def join(lines):
    lines = [l[:] for l in lines if len(l) > 1]; out = []
    while lines:
        cur = lines.pop(); changed = True
        while changed:
            changed = False
            for i, l in enumerate(lines):
                if l[0] == cur[-1]: cur += l[1:]
                elif l[-1] == cur[-1]: cur += l[::-1][1:]
                elif l[-1] == cur[0]: cur = l + cur[1:]
                elif l[0] == cur[0]: cur = l[::-1] + cur[1:]
                else: continue
                lines.pop(i); changed = True; break
        out.append(cur)
    return out

feats, miss = [], 0
for f in cur:
    pieces = by.get(f["properties"]["name"])
    if not pieces: miss += 1; feats.append(f); continue
    lines = [[[round(x, 5), round(y, 5)] for x, y in l] for l in join(pieces)]
    feats.append({"type": "Feature", "properties": f["properties"], "geometry": {"type": "MultiLineString", "coordinates": lines}})
with open(OUT, "w") as fh:
    fh.write('(window.HF_DATA=window.HF_DATA||{})["streams"]=')
    json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"), ensure_ascii=False)
    fh.write(";\n")
print("streams", len(feats), "kept old geometry:", miss)
