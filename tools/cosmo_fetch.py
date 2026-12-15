#!/usr/bin/env python3
"""Fetch the newest COSMO-IL run from the IMS data server and write the map's cosmo.json.

    IMS_USER=… IMS_PASS=… python3 tools/cosmo_fetch.py OUT.json

The server (https://data.israel-meteo-service.org/ims, folder IMS_COSMO) is open to users who signed the IMS
commitment letter; the login comes only from the environment (GitHub secrets IMS_USER / IMS_PASS) and is never
printed. The folder layout is read from the server's own listing, so a change of file names does not need code:
every GRIB file whose name says total precipitation (TOT_PREC / tp) is grouped by the run time in its name, and
the newest run with at least 24 hours of forecast is converted by cosmo_export.export (three-hour bins, 0.1 mm).
OUT.json is replaced only by a newer, complete run. Exit 0: written or already current; 1: nothing usable.
"""
import base64, bz2, calendar, gzip, json, os, re, sys, tempfile, time, urllib.parse, urllib.request
from pathlib import Path

BASE = "https://data.israel-meteo-service.org/ims/"
FOLDERS = ("IMS_COSMO/", "COSMO_IMS/")
GRIB = re.compile(r"\.(grb2?|grib2?)(\.bz2|\.gz)?$", re.I)
RAIN = re.compile(r"(tot_?prec|(^|[^a-z])tp([^a-z]|$)|precip)", re.I)
RUN = re.compile(r"(20\d{2})(\d{2})(\d{2})_?(\d{2})")       # YYYYMMDDHH (minutes, if any, are ignored)


def opener():
    user, pw = os.environ.get("IMS_USER", ""), os.environ.get("IMS_PASS", "")
    if not user or not pw:
        sys.exit("cosmo: IMS_USER / IMS_PASS are not set; nothing to do")
    # the server (IIS) offers Negotiate / NTLM and, alongside, Basic: send Basic at once, over https only
    o = urllib.request.build_opener()
    o.addheaders = [("User-Agent", "hiking-map-cosmo/1"), ("Authorization", "Basic " + base64.b64encode(f"{user}:{pw}".encode()).decode())]
    return o


def get(o, url, limit=None, timeout=60):
    try:
        with o.open(url, timeout=timeout) as r:
            return r.read(limit) if limit else r.read()
    except urllib.error.HTTPError as e:
        hint = " (IMS allows listed addresses only: send them the runner's IP)" if e.code == 403 else ""
        if e.code == 401:   # which login schemes the server offers (names only)
            hint = " (login refused; the server offers: " + ", ".join(v.split()[0] for v in e.headers.get_all("WWW-Authenticate") or []) + ")"
        raise RuntimeError(f"HTTP {e.code} for {url.replace(BASE, '…/')}{hint}") from None


def listing(o, url):
    """(directories, files) linked from a server listing page, as absolute URLs."""
    html = get(o, url, 2_000_000).decode("utf-8", "replace")
    dirs, files = [], []
    for href in re.findall(r'href\s*=\s*["\']([^"\'?#]+)["\']', html, re.I):
        u = urllib.parse.urljoin(url, href)
        if not u.startswith(url) or u == url:
            continue                                             # parent links, sorting links, other sites
        (dirs if u.endswith("/") else files).append(u)
    return sorted(set(dirs)), sorted(set(files))


def runs(o):
    """{run key: [file urls]} for every precipitation GRIB found up to two folders deep."""
    found, seen = {}, set()
    for top in FOLDERS:
        try:
            queue = [(BASE + top, 0)]
            while queue:
                url, depth = queue.pop()
                if url in seen:
                    continue
                seen.add(url)
                dirs, files = listing(o, url)
                for f in files:
                    name = urllib.parse.unquote(f.rsplit("/", 1)[-1])
                    m = RUN.search(name) or RUN.search(urllib.parse.unquote(f))
                    if GRIB.search(name) and RAIN.search(name) and m:
                        found.setdefault("".join(m.groups()), []).append(f)
                if depth < 2:
                    queue += [(d, depth + 1) for d in dirs if "MANUAL" not in d.upper()]
        except RuntimeError as e:
            if "HTTP 404" in str(e):
                continue
            raise
        if found:
            break
    if not found:
        names = sorted({urllib.parse.unquote(u.rstrip("/").rsplit("/", 1)[-1]) for u in seen})[:40]
        raise RuntimeError("no precipitation GRIB in the COSMO folder; folders seen: " + ", ".join(names))
    return found


def unpack(data, name):
    if name.endswith(".bz2"):
        return bz2.decompress(data)
    if name.endswith(".gz"):
        return gzip.decompress(data)
    return data


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "cosmo.json")
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from cosmo_export import export
    old = 0
    try:
        old = json.loads(out.read_text())["run"]
    except Exception:
        pass
    o = opener()
    found = runs(o)
    for key in sorted(found, reverse=True)[:3]:                 # the newest run, or the one before if it is not complete yet
        run = calendar.timegm(time.strptime(key, "%Y%m%d%H"))
        if run <= old:
            print(f"cosmo: {key} is already in {out.name}")
            return 0
        try:
            with tempfile.NamedTemporaryFile(suffix=".grb", delete=False) as tmp:
                for u in sorted(found[key]):
                    tmp.write(unpack(get(o, u, timeout=300), u))
            data = export(Path(tmp.name))
        except Exception as e:
            print(f"cosmo: run {key} not usable yet ({e})")
            continue
        finally:
            os.unlink(tmp.name)
        with tempfile.NamedTemporaryFile("w", dir=out.parent, delete=False) as f:
            json.dump(data, f, separators=(",", ":"))
        os.replace(f.name, out)
        print(f"cosmo: wrote run {key} ({data['windows']} three-hour windows) to {out.name}")
        return 0
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except RuntimeError as e:
        sys.exit(f"cosmo: {e}")
