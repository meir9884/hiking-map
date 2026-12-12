#!/usr/bin/env python3
"""Extract cropped, three-hour COSMO precipitation totals from an IMS TOT_PREC GRIB."""
import argparse
import base64
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import tempfile

import eccodes as e
import numpy as np


def timestamp(g, date_key, time_key):
    d = e.codes_get_long(g, date_key)
    t = e.codes_get_long(g, time_key)
    return int(datetime.strptime(f"{d:08d}{t:04d}", "%Y%m%d%H%M").replace(tzinfo=timezone.utc).timestamp())


def export(source):
    frames = {}
    with open(source, "rb") as f:
        while (g := e.codes_grib_new_from_file(f)) is not None:
            try:
                if e.codes_get(g, "shortName") != "tp" or e.codes_get(g, "stepType") != "accum":
                    continue                     # a file with more fields than rain: take only the accumulated total
                if e.codes_get(g, "gridType") != "regular_ll" or e.codes_get(g, "units") != "kg m**-2":
                    raise ValueError("Unexpected grid or precipitation unit")
                run = timestamp(g, "dataDate", "dataTime")
                t = timestamp(g, "validityDate", "validityTime")
                step = (t - run) // 3600
                if t != run + step * 3600 or e.codes_get_long(g, "startStep") != 0:
                    raise ValueError("Non-hourly or non-cumulative forecast")
                if not frames:
                    init = run
                    y = np.round(e.codes_get_array(g, "latitudes"), 5)
                    x = np.round(e.codes_get_array(g, "longitudes"), 5)
                    mask = (y >= 29.3) & (y <= 33.5) & (x >= 34.0) & (x <= 36.0)
                    selected = np.flatnonzero(mask)
                    sel = selected[np.lexsort((x[selected], y[selected]))]
                    lats, lons = np.unique(y[sel]), np.unique(x[sel])
                    ny, nx = len(lats), len(lons)
                    dy, dx = lats[1] - lats[0], lons[1] - lons[0]
                    if len(sel) != ny * nx or not np.allclose(y[sel], np.repeat(lats, nx)) or not np.allclose(x[sel], np.tile(lons, ny)):
                        raise ValueError("Forecast grid is not complete or regular")
                    if not (np.allclose(np.diff(lats), dy) and np.allclose(np.diff(lons), dx) and np.isclose(dx, dy)):
                        raise ValueError("Unexpected forecast spacing")
                if run != init or step in frames or e.codes_get_long(g, "numberOfMissing") != 0:
                    raise ValueError("Mixed runs, duplicate lead time, or missing data")
                if step % 3 == 0:
                    values = e.codes_get_values(g)[sel]
                    if not np.isfinite(values).all():
                        raise ValueError("Non-finite precipitation")
                    frames[step] = values
            finally:
                e.codes_release(g)
    if not frames or set(frames) != set(range(0, max(frames) + 1, 3)) or max(frames) < 24:
        raise ValueError("Forecast does not contain a complete series of three-hour windows")
    bins = []
    for step in range(3, max(frames) + 1, 3):
        rain = frames[step] - frames[step - 3]
        if np.min(rain) < -.05 or np.max(rain) >= 6553.5:
            raise ValueError("Unexpected precipitation accumulation")
        bins.append(np.rint(np.maximum(rain, 0.) * 10).astype("<u2"))
    return {"schema": 1, "model": "COSMO-IL", "run": init, "stepHours": 3,
            "unit": .1, "lat0": round(float(lats[0]), 5), "lon0": round(float(lons[0]), 5),
            "step": round(float(dx), 5), "nx": nx, "ny": ny, "windows": len(bins),
            "rain": base64.b64encode(np.stack(bins).tobytes()).decode("ascii")}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("output", type=Path)
    a = p.parse_args()
    data = export(a.source)
    with tempfile.NamedTemporaryFile(mode="w", dir=a.output.parent, delete=False) as f:
        json.dump(data, f, separators=(",", ":"))
    os.replace(f.name, a.output)


if __name__ == "__main__":
    main()
