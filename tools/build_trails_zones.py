"""Build data/trails.js and data/zones.js from Overpass dumps.
usage: python3 -I build_trails_zones.py <dl_trails dir> <dl_zones dir> <site data dir>"""
import glob, json, math, sys

TDIR, ZDIR, OUT = sys.argv[1:4]

COLORS = {"red": ("#dc2626", "אדום"), "blue": ("#2563eb", "כחול"), "green": ("#16a34a", "ירוק"), "black": ("#111827", "שחור"),
          "purple": ("#9333ea", "סגול"), "orange": ("#f97316", "כתום"), "yellow": ("#ca8a04", "צהוב"), "brown": ("#92400e", "חום"),
          "white": ("#6b7280", "לבן"), "gray": ("#6b7280", "אפור"), "grey": ("#6b7280", "אפור")}


def km(a, b):
    return math.hypot((b[0] - a[0]) * 111.32 * math.cos(math.radians((a[1] + b[1]) / 2)), (b[1] - a[1]) * 110.57)


def dp(pts, eps):
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True; st = [(0, len(pts) - 1)]
    while st:
        i, j = st.pop(); (ax, ay), (bx, by) = pts[i], pts[j]; dx, dy = bx - ax, by - ay; L = dx * dx + dy * dy
        best, bi = -1, -1
        for k in range(i + 1, j):
            px, py = pts[k]
            t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
            d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > best: best, bi = d, k
        if best > eps:
            keep[bi] = True; st += [(i, bi), (bi, j)]
    return [p for p, k in zip(pts, keep) if k]


def join(lines):
    """Join line pieces that share endpoints into longer lines."""
    lines = [l[:] for l in lines if len(l) > 1]
    out = []
    while lines:
        cur = lines.pop()
        changed = True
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


def rnd(line):
    return [[round(x, 5), round(y, 5)] for x, y in line]


def load(d):
    els = {}
    for fn in sorted(glob.glob(f"{d}/*.json")):
        for e in json.load(open(fn))["elements"]:
            els[(e["type"], e["id"])] = e
    return els.values()


# ---------------- trails ----------------
feats, seen = [], set()
for e in load(TDIR):
    if e["type"] != "relation":
        continue
    t = e.get("tags", {})
    name = t.get("name:he") or t.get("name") or ""
    en = t.get("name:en") or ""
    sym = (t.get("osmc:symbol") or "").split(":")[0].strip().lower()
    col = (t.get("colour") or "").strip().lower()
    key = sym if sym in COLORS else col if col in COLORS else ""
    is_int = "שביל ישראל" in name or "israel national trail" in en.lower() or "israel national trail" in t.get("name", "").lower()
    if is_int:
        key = "blue"
    pieces = [[(p["lon"], p["lat"]) for p in m["geometry"]] for m in e.get("members", []) if m["type"] == "way" and m.get("geometry")]
    if not pieces:
        continue
    length = sum(km(a, b) for l in pieces for a, b in zip(l, l[1:]))
    lines = [rnd(l) for l in join(pieces)]   # full OSM detail (rounded to ~1 m), no simplification
    lines = [l for l in lines if len(l) > 1]
    if not lines:
        continue
    hexc, cn = COLORS.get(key, ("#7c2d12", ""))
    p = {"id": len(feats) + 1, "col": hexc, "km": round(length, 1)}
    if name: p["name"] = name
    if en and en != name: p["en"] = en
    if cn: p["cn"] = cn
    if t.get("ref"): p["ref"] = t["ref"]
    if is_int: p["int"] = 1
    feats.append({"type": "Feature", "properties": p,
                  "geometry": {"type": "MultiLineString", "coordinates": lines} if len(lines) > 1 else {"type": "LineString", "coordinates": lines[0]}})
feats.sort(key=lambda f: f["properties"]["km"])  # long trails drawn last (on top)
for i, f in enumerate(feats, 1):
    f["properties"]["id"] = i
with open(f"{OUT}/trails.js", "w") as fh:
    fh.write('window.HF_DATA=window.HF_DATA||{};HF_DATA["trails"]=')
    json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"), ensure_ascii=False)
    fh.write(";\n")
by = {}
for f in feats:
    by[f["properties"].get("cn", "?")] = by.get(f["properties"].get("cn", "?"), 0) + 1
print("trails", len(feats), by, "INT pieces", sum(1 for f in feats if f["properties"].get("int")))


# ---------------- zones ----------------
def ring_area_km2(r):
    lat0 = math.radians(sum(p[1] for p in r) / len(r))
    s = sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1)) / 2
    return abs(s) * 111.32 * math.cos(lat0) * 110.57


def in_ring(x, y, r):
    ins, j = False, len(r) - 1
    for i in range(len(r)):
        xi, yi = r[i]; xj, yj = r[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-15) + xi:
            ins = not ins
        j = i
    return ins


zf = []
for e in load(ZDIR):
    t = e.get("tags", {})
    mil = t.get("landuse") == "military" or "military" in t
    if not mil and not (t.get("boundary") == "protected_area" or t.get("leisure") == "nature_reserve"):
        continue
    if e["type"] == "way":
        g = e.get("geometry") or []
        outer = [[[(p["lon"], p["lat"]) for p in g]]] if len(g) > 3 and g[0] == g[-1] else []
        polys = [[r[0]] for r in outer]
    else:
        ways = lambda role: [[(p["lon"], p["lat"]) for p in m["geometry"]] for m in e.get("members", [])
                             if m["type"] == "way" and m.get("geometry") and (m.get("role") or "outer") == role]
        outs = [r for r in join(ways("outer")) if len(r) > 3 and r[0] == r[-1]]
        ins = [r for r in join(ways("inner")) if len(r) > 3 and r[0] == r[-1]]
        polys = [[o] for o in outs]
        for h in ins:
            for p in polys:
                if in_ring(h[0][0], h[0][1], p[0]):
                    p.append(h); break
    polys = [p for p in polys if ring_area_km2(p[0]) >= (0.2 if mil else 0.05)]
    if not polys:
        continue
    polys = [[rnd(dp(r, 0.00015)) for r in p] for p in polys]
    polys = [[r for r in p if len(r) >= 4] for p in polys]
    polys = [p for p in polys if p and len(p[0]) >= 4]
    if not polys:
        continue
    name = t.get("name:he") or t.get("name") or ""
    p = {"k": "mil" if mil else "nr"}
    if name: p["name"] = name
    zf.append({"type": "Feature", "properties": p,
               "geometry": {"type": "MultiPolygon", "coordinates": polys} if len(polys) > 1 else {"type": "Polygon", "coordinates": polys[0]}})
with open(f"{OUT}/zones.js", "w") as fh:
    fh.write('window.HF_DATA=window.HF_DATA||{};HF_DATA["zones"]=')
    json.dump({"type": "FeatureCollection", "features": zf}, fh, separators=(",", ":"), ensure_ascii=False)
    fh.write(";\n")
print("zones", len(zf), "mil", sum(1 for f in zf if f["properties"]["k"] == "mil"))
