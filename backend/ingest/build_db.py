"""
Build data/margmitra.db (SQLite) from the GTFS files in data/gtfs/.

Data provenance is tracked per route pattern (one pattern = one route + one shape/direction):
  source = 'gtfs'     -> stop sequence and timings come straight from stop_times.txt
  source = 'derived'  -> stop_times rows for this pattern are unavailable; the stop list
                         is taken from the route's real origin/destination stops in
                         fare_rules.txt and ordered by position along the route's real
                         shape in shapes.txt. No timings (timetable shows "unavailable").
  source = 'shape'    -> route has neither stop_times nor fare_rules data; only its shape
                         is shown on the map.
If data/gtfs/stop_times.txt exists (complete, CRC-verified) everything becomes 'gtfs'.

Usage:  python -m ingest.build_db
"""
import csv
from array import array
import json
import math
import sqlite3
import statistics
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
GTFS = ROOT / "data" / "gtfs"
DB = ROOT / "data" / "margmitra.db"
LAT0 = 12.97
KX = 111320.0 * math.cos(math.radians(LAT0))
KY = 110540.0
DERIVE_MAX_OFFSET_M = 60.0  # a stop must lie within this distance of the shape


def t2s(t):
    h, m, s = t.split(":")
    return int(h) * 3600 + int(m) * 60 + int(s)


def rows(name):
    with open(GTFS / name, encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def log(*a):
    print(f"[{time.strftime('%H:%M:%S')}]", *a, flush=True)


def clean_service(desc):
    parts = [p.strip() for p in desc.split(";") if p.strip()]
    mobile = any(p.lower() == "mobile ticketing" for p in parts)
    kinds = [p for p in parts if p.lower() != "mobile ticketing" and not p.startswith("From BMTC")]
    return (", ".join(kinds) if kinds else "Ordinary"), mobile


def main():
    t0 = time.time()
    need = ["stops.txt", "routes.txt", "trips.txt", "shapes.txt", "fare_rules.txt", "fare_attributes.txt", "calendar.txt"]
    missing = [f for f in need if not (GTFS / f).exists()]
    if not (GTFS / "stop_times.txt").exists() and not (GTFS / "stop_times.recovered.txt").exists():
        missing.append("stop_times.txt")
    if missing:
        sys.exit(f"\nERROR: GTFS files missing in {GTFS}:\n  {', '.join(missing)}\n"
                 "Run the extract step first with the REAL path to your bus.zip, e.g.\n"
                 '  python -m ingest.extract_gtfs --zip "D:\\Downloads\\bus.zip"\n')
    tmp = DB.with_suffix(".building")
    if tmp.exists():
        tmp.unlink()
    con = sqlite3.connect(tmp)
    con.executescript(open(Path(__file__).parent / "schema.sql").read())

    # ---------------- stops ----------------
    kn = {}
    for r in rows("translations.txt"):
        if r["table_name"] == "stops" and r["field_name"] == "stop_name" and r["language"] == "kn":
            kn[r["record_id"]] = r["translation"]
    stops, stop_idx = [], {}
    for r in rows("stops.txt"):
        stop_idx[r["stop_id"]] = len(stops)
        stops.append((len(stops), r["stop_id"], r["stop_code"], r["stop_name"].strip(), kn.get(r["stop_id"]),
                      float(r["stop_lat"]), float(r["stop_lon"])))
    sxy = np.array([[(s[6] - 77.59) * KX, (s[5] - LAT0) * KY] for s in stops])
    log("stops", len(stops))

    # ---------------- routes / trips / calendar ----------------
    routes, route_idx = [], {}
    for r in rows("routes.txt"):
        stype, mobile = clean_service(r["route_desc"])
        ln = r["route_long_name"]
        o, d = (ln.split("⇔", 1) + [""])[:2] if "⇔" in ln else (ln, "")
        route_idx[r["route_id"]] = len(routes)
        routes.append(dict(idx=len(routes), route_id=r["route_id"], short_name=r["route_short_name"].strip(),
                           long_name=ln.strip(), origin=o.strip(), destination=d.strip(),
                           service_type=stype, mobile_ticketing=int(mobile)))
    trips = {}
    for r in rows("trips.txt"):
        trips[r["trip_id"]] = (route_idx[r["route_id"]], r["service_id"], r["shape_id"], r["trip_headsign"],
                               int(r["direction_id"] or 0))
    cal = [(r["service_id"], *[int(r[d]) for d in ("monday", "tuesday", "wednesday", "thursday", "friday",
                                                    "saturday", "sunday")], r["start_date"], r["end_date"])
           for r in rows("calendar.txt")]
    con.executemany("INSERT INTO calendar VALUES (?,?,?,?,?,?,?,?,?,?)", cal)
    log("routes", len(routes), "trips", len(trips))

    # ---------------- shapes ----------------
    shapes = defaultdict(list)
    for r in rows("shapes.txt"):
        shapes[r["shape_id"]].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]),
                                      float(r["shape_pt_lon"]), float(r["shape_dist_traveled"] or 0)))
    for k in shapes:
        shapes[k].sort()
    con.executemany("INSERT INTO shapes VALUES (?,?,?)",
                    ((k, json.dumps([[round(p[1], 5), round(p[2], 5)] for p in v], separators=(",", ":")),
                      round(v[-1][3], 1)) for k, v in shapes.items()))
    log("shapes", len(shapes))

    # ---------------- stop_times ----------------
    st_file = GTFS / "stop_times.txt"
    complete = st_file.exists()
    if not complete:
        st_file = GTFS / "stop_times.recovered.txt"
    log("reading", st_file.name, "(complete)" if complete else "(PARTIAL – salvaged rows only)")
    trip_stops = defaultdict(list)
    with open(st_file, encoding="utf-8-sig") as f:
        next(f)
        for line in f:
            p = line.rstrip("\r\n").split(",")
            trip_stops[p[0]].append((int(p[4]), stop_idx[p[3]], t2s(p[1]), float(p[5] or 0)))
    log("trips with stop_times", len(trip_stops))

    # group trips into patterns (route, shape, stop sequence)
    pat_key_trips = defaultdict(list)
    for tid, seq in trip_stops.items():
        seq.sort()
        rix, sid, shp, hs, dirn = trips[tid]
        pat_key_trips[(rix, shp, tuple(s[1] for s in seq))].append(tid)

    patterns, pstops = [], []           # pattern rows and pattern_stops rows
    shape_pattern = {}                  # (route, shape) -> pattern idx (first/biggest gtfs pattern)
    trip_rows = []
    for (rix, shp, stopseq), tids in sorted(pat_key_trips.items(), key=lambda kv: -len(kv[1])):
        pidx = len(patterns)
        first = trip_stops[tids[0]]
        offsets = []
        for i in range(len(stopseq)):
            offsets.append(int(statistics.median(trip_stops[t][i][2] - trip_stops[t][0][2] for t in tids)))
        _, _, _, hs, dirn = trips[tids[0]]
        patterns.append([pidx, rix, shp, dirn, hs, len(tids), "gtfs", first[-1][3] - first[0][3], offsets[-1]])
        for i, (sq, six, _, dist) in enumerate(first):
            pstops.append((pidx, i, six, round(dist, 1), offsets[i]))
        shape_pattern.setdefault((rix, shp), pidx)
        for t in tids:
            trip_rows.append((t, rix, pidx, trips[t][1], trip_stops[t][0][2], trips[t][3]))
    n_gtfs_patterns = len(patterns)
    log("gtfs patterns", n_gtfs_patterns)

    # ---------------- fare rules ----------------
    fare_price = {r["fare_id"]: float(r["price"]) for r in rows("fare_attributes.txt")}
    route_fare_stops = defaultdict(set)
    route_pairs = defaultdict(lambda: array("i"))   # flat [o0, d0, o1, d1, ...] per route
    route_prices = defaultdict(lambda: array("f"))
    batch = []

    def flush():
        con.executemany("INSERT OR IGNORE INTO fare_rules VALUES (?,?,?,?)", batch)
        batch.clear()

    with open(GTFS / "fare_rules.txt", encoding="utf-8-sig") as f:
        next(f)
        for line in f:
            fid, rid, o, d, _ = line.rstrip("\r\n").split(",")
            rix, oi, di = route_idx[rid], stop_idx.get(o), stop_idx.get(d)
            if oi is None or di is None:
                continue
            route_fare_stops[rix].update((oi, di))
            route_pairs[rix].extend((oi, di))
            route_prices[rix].append(fare_price[fid])
            batch.append((rix, oi, di, fare_price[fid]))
            if len(batch) >= 200000:
                flush()
    flush()
    log("fare_rules loaded; routes with fares", len(route_fare_stops))

    # ---------------- derived patterns for (route, shape) pairs without stop_times ----------------
    def derive(rix, shp):
        cand = route_fare_stops.get(rix)
        if not cand or shp not in shapes:
            return None
        pts = shapes[shp]
        xy = np.array([[(p[2] - 77.59) * KX, (p[1] - LAT0) * KY] for p in pts])
        cum = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(xy, axis=0).T))])
        a, b = xy[:-1], xy[1:]
        ab = b - a
        L2 = np.maximum((ab ** 2).sum(1), 1e-9)
        cidx = np.array(sorted(cand))
        P = sxy[cidx]
        t = np.clip(((P[:, None, :] - a[None]) * ab[None]).sum(2) / L2[None], 0, 1)
        proj = a[None] + t[..., None] * ab[None]
        dd = np.hypot(*(P[:, None, :] - proj).transpose(2, 0, 1))
        j = dd.argmin(1)
        best = dd[np.arange(len(cidx)), j]
        along = cum[j] + t[np.arange(len(cidx)), j] * np.sqrt(L2[j])
        near = {int(cidx[k]): float(along[k]) for k in range(len(cidx)) if best[k] <= DERIVE_MAX_OFFSET_M}
        # Direction filter: fare_rules pairs are (origin -> destination), so on this
        # shape's direction a stop's partners should mostly lie ahead of / behind it
        # consistently. Stops from the opposite carriageway show reversed order.
        pr = np.frombuffer(route_pairs[rix], dtype=np.int32).reshape(-1, 2)
        good, bad = defaultdict(int), defaultdict(int)
        for o, d in pr:
            o, d = int(o), int(d)
            if o in near and d in near and o != d:
                if near[o] < near[d]:
                    good[o] += 1; good[d] += 1
                else:
                    bad[o] += 1; bad[d] += 1
        keep = sorted((al, s) for s, al in near.items() if good[s] >= bad[s])
        out, seen = [], set()
        for al, s in keep:
            if s not in seen:
                seen.add(s)
                out.append((s, float(al)))
        return out if len(out) >= 2 else None

    route_shapes = defaultdict(set)
    for tid, (rix, sid, shp, hs, dirn) in trips.items():
        route_shapes[rix].add((shp, dirn, hs))
    n_derived = n_shape_only = 0
    for rix, shs in route_shapes.items():
        for shp, dirn, hs in sorted(shs):
            if (rix, shp) in shape_pattern:
                continue
            seq = derive(rix, shp)
            pidx = len(patterns)
            if seq:
                patterns.append([pidx, rix, shp, dirn, hs, 0, "derived", seq[-1][1] - seq[0][1], None])
                base = seq[0][1]
                for i, (s, al) in enumerate(seq):
                    pstops.append((pidx, i, s, round(al - base, 1), None))
                n_derived += 1
            else:
                L = shapes[shp][-1][3] if shp in shapes else 0
                patterns.append([pidx, rix, shp, dirn, hs, 0, "shape", L, None])
                n_shape_only += 1
            shape_pattern[(rix, shp)] = pidx
    log("derived patterns", n_derived, "shape-only patterns", n_shape_only)

    # trips without stop_times
    for tid, (rix, sid, shp, hs, dirn) in trips.items():
        if tid not in trip_stops:
            trip_rows.append((tid, rix, shape_pattern[(rix, shp)], sid, None, hs))
            patterns[shape_pattern[(rix, shp)]][5] += 1

    # ---------------- validate the derivation method on routes where we know the truth ----------------
    recalls, precisions, orders = [], [], []
    gt = defaultdict(list)
    for s in pstops:
        if s[0] < n_gtfs_patterns:
            gt[s[0]].append(s[2])
    sample = list(range(0, n_gtfs_patterns, max(1, n_gtfs_patterns // 400)))
    for pidx in sample:
        rix, shp = patterns[pidx][1], patterns[pidx][2]
        if rix not in route_fare_stops:
            continue
        der = derive(rix, shp)
        if not der:
            continue
        truth = gt[pidx]
        dset = [s for s, _ in der]
        inter = set(truth) & set(dset)
        recalls.append(len(inter) / len(set(truth)))
        precisions.append(len(inter) / len(set(dset)))
        common = [s for s in dset if s in inter]
        tpos = {s: i for i, s in enumerate(truth)}
        ok = sum(1 for x, y in zip(common, common[1:]) if tpos[x] < tpos[y])
        orders.append(ok / max(1, len(common) - 1))
    validation = dict(sample_patterns=len(recalls),
                      stop_recall=round(statistics.mean(recalls), 3) if recalls else None,
                      stop_precision=round(statistics.mean(precisions), 3) if precisions else None,
                      order_accuracy=round(statistics.mean(orders), 3) if orders else None)
    log("derivation validation", validation)

    # ---------------- fare-by-distance curve (fallback estimates only) ----------------
    # For every route pattern with known stop positions, pair each GTFS fare rule
    # with the on-route distance between its two stops; take the median price per km bucket.
    def fare_class(st):
        s = st.lower()
        if "vayu vajra" in s:
            return "Vayu Vajra (Airport AC)"
        if "vajra" in s:
            return "Vajra (AC)"
        if "express" in s:
            return "Express"
        return "Ordinary"

    pos_by_pattern = defaultdict(dict)
    for pidx, seq, six, dist, off in pstops:
        pos_by_pattern[pidx].setdefault(six, dist)
    first_pattern = {}
    for p in patterns:
        if p[6] in ("gtfs", "derived"):
            first_pattern.setdefault(p[1], p[0])
    buckets = defaultdict(list)
    for rix, pidx in first_pattern.items():
        if rix not in route_pairs:
            continue
        pos = pos_by_pattern[pidx]
        pr = route_pairs[rix]
        prices = route_prices[rix]
        cls = fare_class(routes[rix]["service_type"])
        step = max(1, len(prices) // 300)
        for k in range(0, len(prices), step):
            o, d = pr[2 * k], pr[2 * k + 1]
            if o in pos and d in pos and pos[d] > pos[o]:
                km = int((pos[d] - pos[o]) / 1000.0)
                buckets[(cls, min(km, 60))].append(prices[k])
    curve = [(c, km, float(statistics.median(v)), len(v)) for (c, km), v in sorted(buckets.items()) if len(v) >= 5]
    con.executemany("INSERT INTO fare_curve VALUES (?,?,?,?)", curve)
    log("fare curve rows", len(curve))

    # ---------------- write ----------------
    con.executemany("INSERT INTO patterns VALUES (?,?,?,?,?,?,?,?,?)", patterns)
    con.executemany("INSERT INTO pattern_stops VALUES (?,?,?,?,?)", pstops)
    con.executemany("INSERT INTO trips VALUES (?,?,?,?,?,?)", trip_rows)

    src_by_route = defaultdict(set)
    ntr = defaultdict(int)
    for p in patterns:
        src_by_route[p[1]].add(p[6])
        ntr[p[1]] += p[5]
    for r in routes:
        s = src_by_route.get(r["idx"], {"shape"})
        r["source"] = "gtfs" if s == {"gtfs"} else ("partial" if "gtfs" in s else ("derived" if "derived" in s else "shape"))
        r["n_trips"] = ntr[r["idx"]]
    con.executemany("INSERT INTO routes VALUES (:idx,:route_id,:short_name,:long_name,:origin,:destination,"
                    ":service_type,:mobile_ticketing,:source,:n_trips)", routes)

    nroutes_at_stop = defaultdict(set)
    for s in pstops:
        nroutes_at_stop[s[2]].add(patterns[s[0]][1])
    con.executemany("INSERT INTO stops VALUES (?,?,?,?,?,?,?,?)",
                    (s + (len(nroutes_at_stop.get(s[0], ())),) for s in stops))

    feed = next(rows("feed_info.txt"))
    srcs = defaultdict(int)
    for r in routes:
        srcs[r["source"]] += 1
    meta = dict(
        feed_publisher=feed["feed_publisher_name"], feed_url=feed["feed_publisher_url"],
        feed_version=feed["feed_version"], feed_start=feed["feed_start_date"], feed_end=feed["feed_end_date"],
        stop_times_complete=complete, stop_times_file=st_file.name,
        trips_total=len(trips), trips_with_times=len(trip_stops),
        routes_total=len(routes), routes_by_source=dict(srcs),
        patterns_gtfs=n_gtfs_patterns, patterns_derived=n_derived, patterns_shape_only=n_shape_only,
        stops_total=len(stops), stops_served=len(nroutes_at_stop),
        derivation_validation=validation, built_at=time.strftime("%Y-%m-%d %H:%M:%S"),
    )
    con.executemany("INSERT INTO meta VALUES (?,?)", ((k, json.dumps(v)) for k, v in meta.items()))
    con.commit()
    con.execute("ANALYZE")
    con.close()
    tmp.replace(DB)   # only replace the live database once the build fully succeeded
    log("done in", round(time.time() - t0, 1), "s ->", DB, f"{DB.stat().st_size / 1e6:.0f} MB")
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    sys.exit(main())
