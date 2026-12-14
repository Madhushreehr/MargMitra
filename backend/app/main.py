"""MargMitra – FastAPI backend serving the BMTC GTFS network."""
import math
from contextlib import asynccontextmanager
import random
import statistics
import time
import traceback
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import userdb
from .network import DETOUR, WALK_SPEED, Network, fare_class, hav

IST = ZoneInfo("Asia/Kolkata")
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

NET: Network = None
CAL = {}
MAX_DUR = 0


@asynccontextmanager
async def lifespan(_app):
    _load()
    yield


app = FastAPI(title="MargMitra API", version="1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(Exception)
async def _any_error(request, exc):
    traceback.print_exc()
    return JSONResponse(status_code=500, content={"detail": f"Server error in {request.url.path}: {type(exc).__name__}: {exc}"})


def _load():
    global NET, CAL, MAX_DUR
    NET = Network()
    con = NET.connect()
    for row in con.execute("SELECT service_id, mon, tue, wed, thu, fri, sat, sun, start_date, end_date FROM calendar"):
        CAL[row[0]] = dict(days=row[1:8], start=row[8], end=row[9])
    MAX_DUR = con.execute("SELECT MAX(duration_s) FROM patterns WHERE source='gtfs'").fetchone()[0] or 0
    con.close()


# ------------------------------------------------------------------ helpers
def fmt_hm(sec):
    sec = int(sec) % 86400
    return f"{sec // 3600:02d}:{(sec % 3600) // 60:02d}"


def days_label(bits):
    names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    if all(bits):
        return "Daily"
    if list(bits) == [1, 1, 1, 1, 1, 1, 0]:
        return "Mon–Sat"
    if list(bits) == [1, 1, 1, 1, 1, 0, 0]:
        return "Mon–Fri"
    if list(bits) == [0, 0, 0, 0, 0, 1, 1]:
        return "Sat–Sun"
    return ", ".join(n for n, b in zip(names, bits) if b) or "No days"


def clock(at: Optional[str], day: Optional[str]):
    """Return (seconds since midnight, weekday index, date str, iso label). `at`='HH:MM' overrides now (IST)."""
    now = datetime.now(IST)
    if at:
        h, m = at.split(":")[:2]
        now = now.replace(hour=int(h), minute=int(m), second=0)
    wd = DAYS.index(day.lower()[:3]) if day else now.weekday()
    if day:
        now = now + timedelta(days=(wd - now.weekday()))
    return now.hour * 3600 + now.minute * 60 + now.second, wd, now.strftime("%Y%m%d"), now


def service_active(sid, wd, date):
    c = CAL.get(sid)
    if not c:
        return False
    return bool(c["days"][wd]) and c["start"] <= date <= c["end"]


def stop_key(k):
    k = int(k)
    if not (0 <= k < NET.S):
        raise HTTPException(404, "stop not found")
    return k


def route_key(k):
    k = int(k)
    if k not in NET.routes:
        raise HTTPException(404, "route not found")
    return k


SOURCE_NOTE = {
    "gtfs": "Stop sequence and timings from GTFS stop_times.txt",
    "partial": "Some directions from GTFS stop_times.txt; others derived (see data notes)",
    "derived": "Stop list derived from GTFS fare_rules.txt stops ordered along the route shape; "
               "timetable times unavailable in the recovered data",
    "shape": "Only the route path (shapes.txt) is available; stop list unavailable in the recovered data",
}


# ------------------------------------------------------------------ meta / stats
@app.get("/api/health")
def health():
    return dict(ok=True, load_seconds=NET.load_seconds)


@app.get("/api/meta")
def meta():
    m = dict(NET.meta)
    m["graph"] = dict(stop_nodes=NET.S, ride_nodes=NET.N - NET.S, line_groups=len(NET.g_stops),
                      walk_edges=sum(len(w) for w in NET.walks), est_speed_kmh=round(NET.est_speed * 3.6, 1))
    m["source_notes"] = SOURCE_NOTE
    return m


@app.get("/api/stats")
def stats():
    con = NET.connect()
    by_type = con.execute("SELECT service_type, COUNT(*) FROM routes GROUP BY 1 ORDER BY 2 DESC").fetchall()
    hours = con.execute("SELECT start_s/3600 h, COUNT(*) FROM trips WHERE start_s IS NOT NULL GROUP BY h ORDER BY h").fetchall()
    # busiest hubs: group bays that share a name (via the places index), count distinct routes
    hubs = []
    for p in NET.places[:200]:
        hubs.append((p["n_routes"], p["name"], p["stops"][0]))
    hubs.sort(reverse=True)
    seen, top_stops = set(), []
    for n, name, s in hubs:
        if name not in seen:
            seen.add(name)
            top_stops.append((s, n))
        if len(top_stops) == 10:
            break
    longest = con.execute("SELECT r.idx, MAX(p.length_m) L FROM patterns p JOIN routes r ON r.idx=p.route_idx "
                          "GROUP BY r.idx ORDER BY L DESC LIMIT 8").fetchall()
    busiest = con.execute("SELECT idx, n_trips FROM routes ORDER BY n_trips DESC LIMIT 10").fetchall()
    con.close()
    return dict(
        totals=dict(routes=len(NET.routes), stops=NET.S, stops_served=NET.meta["stops_served"],
                    trips=NET.meta["trips_total"], trips_with_times=NET.meta["trips_with_times"],
                    route_numbers=len({r["short_name"] for r in NET.routes.values()})),
        routes_by_source=NET.meta["routes_by_source"],
        routes_by_service=[dict(service=t, routes=n) for t, n in by_type],
        trips_by_hour=[dict(hour=int(h) % 24 if h < 24 else int(h), label=f"{int(h) % 24:02d}:00", trips=n)
                       for h, n in hours],
        top_stops=[dict(name=NET.stop_name[s], routes=n, key=s) for s, n in top_stops],
        busiest_routes=[dict(route=NET.route_brief(r), trips=n) for r, n in busiest],
        longest_routes=[dict(route=NET.route_brief(r), km=round(L / 1000, 1)) for r, L in longest],
    )


# ------------------------------------------------------------------ places & stops
@app.get("/api/places")
def places(q: str = Query(..., min_length=1), limit: int = 12):
    ql = q.strip().lower()
    scored = []
    for p in NET.places:
        n = p["name"].lower()
        kn = (p["name_kn"] or "")
        if n.startswith(ql):
            score = 0
        elif any(w.startswith(ql) for w in n.replace("(", " ").replace("/", " ").split()):
            score = 1
        elif ql in n or (kn and q.strip() in kn):
            score = 2
        else:
            continue
        scored.append((score, -p["n_routes"], p["name"], p))
    scored.sort(key=lambda x: x[:3])
    out = []
    for *_, p in scored[:limit]:
        hint = None
        if p["ambiguous"]:
            near = NET.nearby(p["lat"], p["lon"], 1500, 30)
            other = next((NET.stop_name[s] for d, s in near if NET.stop_name[s] != p["name"]
                          and NET.stop_nroutes[s] > 3), None)
            hint = f"near {other}" if other else None
        out.append(dict(name=p["name"], name_kn=p["name_kn"], stops=p["stops"], lat=p["lat"], lon=p["lon"],
                        n_routes=p["n_routes"], hint=hint))
    return out


@app.get("/api/stops/nearby")
def stops_nearby(lat: float, lon: float, radius: int = Query(800, le=3000), limit: int = Query(25, le=60)):
    out = []
    for d, s in NET.nearby(lat, lon, radius, limit):
        rts = NET.routes_at_stop(s)
        walk = d * DETOUR
        out.append(NET.stop_brief(s, straight_m=round(d), walk_m=round(walk), walk_min=max(1, round(walk / WALK_SPEED / 60)),
                                  n_routes=len(rts), routes=[NET.routes[r]["short_name"] for r in rts[:10]]))
    return dict(center=dict(lat=lat, lon=lon), radius=radius, stops=out,
                note="Walking distance is estimated as straight-line distance × 1.3 at 4.5 km/h")


@app.get("/api/stops/bbox")
def stops_bbox(s: float, w: float, n: float, e: float, limit: int = 400):
    out = []
    for k in range(NET.S):
        if NET.stop_groups[k] and s <= NET.lat[k] <= n and w <= NET.lon[k] <= e:
            out.append((NET.stop_nroutes[k], k))
    out.sort(reverse=True)
    return [NET.stop_brief(k, n_routes=nr) for nr, k in out[:limit]]


@app.get("/api/stops/{key}")
def stop_detail(key: int, at: Optional[str] = None, day: Optional[str] = None):
    s = stop_key(key)
    rts = NET.routes_at_stop(s)
    return dict(stop=NET.stop_brief(s), routes=[NET.route_brief(r) for r in rts],
                departures=departures(s, at, day)["departures"])


@app.get("/api/stops/{key}/departures")
def stop_departures(key: int, at: Optional[str] = None, day: Optional[str] = None, window: int = 60):
    return departures(stop_key(key), at, day, window)


def departures(s, at=None, day=None, window=60):
    t, wd, date, now = clock(at, day)
    con = NET.connect()
    out = []
    unavailable = set()
    for g, pos in NET.stop_groups[s]:
        if pos == len(NET.g_stops[g]) - 1:
            continue
        for m in NET.g_members[g]:
            p = NET.patterns[m]
            if p["source"] != "gtfs":
                unavailable.add(p["route_idx"])
                continue
            off = NET.pattern_stops[m][pos][2] if pos < len(NET.pattern_stops[m]) else None
            if off is None:
                continue
            for base_t, dshift in ((t, 0), (t + 86400, 1)):
                for trip_id, start, sid in con.execute(
                        "SELECT trip_id, start_s, service_id FROM trips WHERE pattern_idx=? AND start_s BETWEEN ? AND ?",
                        (m, base_t - off, base_t - off + window * 60)):
                    swd = (wd - dshift) % 7
                    if service_active(sid, swd, date):
                        arr = start + off
                        out.append(dict(route=NET.route_brief(p["route_idx"]), headsign=p["headsign"],
                                        scheduled=fmt_hm(arr), in_min=round((arr - base_t) / 60), trip=trip_id))
    con.close()
    out.sort(key=lambda d: d["in_min"])
    return dict(stop=NET.stop_brief(s), at=now.strftime("%a %H:%M"), departures=out[:40],
                routes_without_times=[NET.route_brief(r) for r in sorted(unavailable - {d["route"]["key"] for d in out})][:20],
                note="Scheduled times from the GTFS timetable (not live).")


# ------------------------------------------------------------------ routes & timetables
@app.get("/api/routes")
def routes(q: str = "", service: str = "", limit: int = Query(60, le=500), offset: int = 0):
    ql = q.strip().lower()
    items = []
    for r in NET.routes.values():
        if service and fare_class(r["service_type"]) != service:
            continue
        sn = r["short_name"].lower()
        if ql:
            if sn == ql:
                sc = 0
            elif sn.startswith(ql):
                sc = 1
            elif ql in sn:
                sc = 2
            elif ql in r["long_name"].lower():
                sc = 3
            else:
                continue
        else:
            sc = 0
        items.append((sc, len(r["short_name"]), r["short_name"], r["idx"]))
    items.sort()
    total = len(items)
    favs = set(userdb.favourites())
    out = []
    for *_, ridx in items[offset:offset + limit]:
        b = NET.route_brief(ridx)
        b["n_trips"] = NET.routes[ridx]["n_trips"]
        b["favourite"] = NET.routes[ridx]["route_id"] in favs
        out.append(b)
    return dict(total=total, items=out)


@app.get("/api/routes/{key}")
def route_detail(key: int):
    r = route_key(key)
    con = NET.connect()
    pats = []
    for p in sorted((p for p in NET.patterns.values() if p["route_idx"] == r), key=lambda p: (p["source"] != "gtfs", p["direction"], -p["n_trips"])):
        st = NET.pattern_stops.get(p["idx"], [])
        pats.append(dict(
            key=p["idx"], direction=p["direction"], headsign=p["headsign"], n_trips=p["n_trips"], source=p["source"],
            source_note=SOURCE_NOTE["gtfs" if p["source"] == "gtfs" else ("derived" if p["source"] == "derived" else "shape")],
            length_km=round((p["length_m"] or 0) / 1000, 1),
            duration_min=round(p["duration_s"] / 60) if p["duration_s"] else None,
            geometry=NET.shape_coords(p["shape_id"]),
            stops=[NET.stop_brief(s, dist_km=round(d / 1000, 2), offset_min=round(o / 60) if o is not None else None)
                   for s, d, o in st]))
    con.close()
    b = NET.route_brief(r)
    b.update(n_trips=NET.routes[r]["n_trips"], mobile_ticketing=NET.routes[r]["mobile_ticketing"],
             source_note=SOURCE_NOTE[NET.routes[r]["source"]],
             favourite=NET.routes[r]["route_id"] in set(userdb.favourites()),
             fare_class=fare_class(NET.routes[r]["service_type"]))
    return dict(route=b, patterns=pats)


@app.get("/api/routes/{key}/timetable")
def route_timetable(key: int, pattern: Optional[int] = None, stop: Optional[int] = None):
    r = route_key(key)
    pats = [p for p in NET.patterns.values() if p["route_idx"] == r]
    if pattern is not None:
        pats = [p for p in pats if p["idx"] == pattern]
    con = NET.connect()
    out = []
    for p in pats:
        st = NET.pattern_stops.get(p["idx"], [])
        off = 0
        stop_name = NET.stop_name[st[0][0]] if st else None
        if stop is not None and st:
            for s, d, o in st:
                if s == stop:
                    off = o or 0
                    stop_name = NET.stop_name[s]
                    break
        groups = defaultdict(list)
        missing = defaultdict(int)
        for start, sid in con.execute("SELECT start_s, service_id FROM trips WHERE pattern_idx=? ORDER BY start_s", (p["idx"],)):
            lab = days_label(CAL[sid]["days"]) if sid in CAL else sid
            if start is None:
                missing[lab] += 1
            else:
                groups[lab].append(start + off)
        services = []
        for lab, ts in groups.items():
            gaps = [b - a for a, b in zip(ts, ts[1:]) if b > a]
            services.append(dict(days=lab, trips=len(ts), first=fmt_hm(ts[0]), last=fmt_hm(ts[-1]),
                                 avg_headway_min=round(statistics.mean(gaps) / 60) if gaps else None,
                                 times=[fmt_hm(x) for x in ts]))
        for lab, n in missing.items():
            services.append(dict(days=lab, trips=n, times=None,
                                 note="Trip count from trips.txt; departure times unavailable in recovered stop_times"))
        out.append(dict(pattern=p["idx"], direction=p["direction"], headsign=p["headsign"], at_stop=stop_name,
                        source=p["source"], services=services))
    con.close()
    return dict(route=NET.route_brief(r), timetables=out)


# ------------------------------------------------------------------ favourites
class FavIn(BaseModel):
    route: int


@app.get("/api/favourites")
def get_favourites():
    out = []
    for rid in userdb.favourites():
        if rid in NET.route_by_rid:
            ridx = NET.route_by_rid[rid]
            b = NET.route_brief(ridx)
            b["n_trips"] = NET.routes[ridx]["n_trips"]
            out.append(b)
    return out


@app.post("/api/favourites")
def add_fav(body: FavIn):
    userdb.add_favourite(NET.routes[route_key(body.route)]["route_id"])
    return dict(ok=True)


@app.delete("/api/favourites/{key}")
def del_fav(key: int):
    userdb.remove_favourite(NET.routes[route_key(key)]["route_id"])
    return dict(ok=True)


# ------------------------------------------------------------------ journey planner
class Endpoint(BaseModel):
    stops: Optional[list[int]] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    label: Optional[str] = None


class PlanIn(BaseModel):
    origin: Endpoint
    destination: Endpoint
    record: bool = True


def _plan(origin: Endpoint, destination: Endpoint):
    try:
        src = NET.resolve_endpoint(origin.model_dump())
        dst = NET.resolve_endpoint(destination.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e))
    if set(s for s, _ in src[0]) & set(s for s, _ in dst[0]):
        raise HTTPException(400, "Origin and destination are the same place")
    runs = [
        ("fastest", "Fastest", lambda: NET.dijkstra(src[0], dst[0], "time")),
        ("fewest_transfers", "Fewest changes", lambda: NET.fewest_transfers(src[0], dst[0])),
        ("min_stops", "Minimum stops", lambda: NET.bfs(src[0], dst[0])),
        ("shortest", "Shortest distance", lambda: NET.dijkstra(src[0], dst[0], "distance")),
    ]
    con = NET.connect()
    options, metrics, seen = [], [], {}
    for key, label, fn in runs:
        try:
            legs, st = fn()
            st["option"] = key
            it = NET.build_itinerary(legs, src, dst, con) if legs else None
        except Exception as e:  # keep the other options alive, report this one
            traceback.print_exc()
            algo, obj = {"fastest": ("Dijkstra", "fastest time"), "shortest": ("Dijkstra", "shortest distance"),
                         "min_stops": ("BFS", "minimum stops"), "fewest_transfers": ("Round-based BFS", "fewest buses")}[key]
            metrics.append(dict(option=key, algorithm=algo, objective=obj, error=f"{type(e).__name__}: {e}",
                                runtime_ms=0, nodes_visited=0, edges_examined=0))
            continue
        if legs and it:
            st.update(stops=it["stops"], distance_km=round(it["distance_m"] / 1000, 2),
                      duration_min=round(it["duration_s"] / 60), transfers=it["transfers"])
            sig = NET.signature(legs)
            if sig in seen:
                seen[sig]["tags"].append(label)
            else:
                it.update(key=key, label=label, tags=[label], algorithm=st["algorithm"])
                seen[sig] = it
                options.append(it)
        metrics.append(st)
    direct = NET.direct_routes(src[0], dst[0])
    con.close()
    return src, dst, options, metrics, direct


@app.post("/api/plan")
def plan(body: PlanIn):
    src, dst, options, metrics, direct = _plan(body.origin, body.destination)
    if not options:
        raise HTTPException(404, "No bus connection found within 4 buses")
    if body.record:
        best = options[0]
        userdb.add_journey(src[1], dst[1], body.origin.model_dump(), body.destination.model_dump(),
                           dict(duration_min=round(best["duration_s"] / 60), distance_km=round(best["distance_m"] / 1000, 1),
                                fare=best["fare"]["amount"], buses=[l["routes"][0]["short_name"] for l in best["legs"] if l["type"] == "bus"]))
    return dict(
        origin=dict(label=src[1], lat=src[2], lon=src[3]), destination=dict(label=dst[1], lat=dst[2], lon=dst[3]),
        options=options, direct_routes=direct, metrics=metrics,
        notes=["Ride times come from the GTFS timetable where available; otherwise estimated from distance at the "
               f"network's median scheduled speed ({NET.est_speed * 3.6:.1f} km/h).",
               "Waiting time is estimated as half the average gap between trips (from trips.txt), "
               "capped between 2 and 20 minutes.",
               "Fares come from the GTFS fare table where the stop pair exists; otherwise they are estimated."])


# ------------------------------------------------------------------ fares
@app.get("/api/fare/classes")
def fare_classes():
    return [dict(service_class=c, points=[dict(km=k, price=v) for k, v in sorted(curve.items())])
            for c, curve in NET.fare_curve.items()]


@app.get("/api/fare/route")
def fare_route(route: int, board: int, alight: int):
    r = route_key(route)
    b, a = stop_key(board), stop_key(alight)
    con = NET.connect()
    price = NET.gtfs_fare(con, r, b, a)
    dist = None
    for p in NET.patterns.values():
        if p["route_idx"] != r:
            continue
        pos = {s: d for s, d, _ in NET.pattern_stops.get(p["idx"], [])}
        if b in pos and a in pos and pos[a] > pos[b]:
            dist = pos[a] - pos[b]
            break
    con.close()
    res = dict(route=NET.route_brief(r), board=NET.stop_brief(b), alight=NET.stop_brief(a),
               distance_km=round(dist / 1000, 2) if dist is not None else None,
               fare_class=fare_class(NET.routes[r]["service_type"]))
    if price is not None:
        res.update(amount=price, source="gtfs", note="From the GTFS fare table (fare_rules.txt)")
    elif dist is not None:
        res.update(amount=NET.estimate_fare(NET.routes[r]["service_type"], dist), source="estimated",
                   note="Estimated: this stop pair is not in the fare table; median fare for similar distance")
    else:
        raise HTTPException(400, "Alighting stop does not come after boarding stop on this route")
    return res


@app.get("/api/fare/estimate")
def fare_estimate(distance_km: float = Query(..., gt=0, le=120), service_class: str = "Ordinary"):
    st = {"Ordinary": "Ordinary", "Express": "Ordinary Express", "Vajra (AC)": "Vajra",
          "Vayu Vajra (Airport AC)": "Vayu Vajra"}.get(service_class, "Ordinary")
    return dict(service_class=fare_class(st), distance_km=distance_km,
                amount=NET.estimate_fare(st, distance_km * 1000), source="estimated",
                note="Estimated from the median GTFS fare for this bus class at this distance")


# ------------------------------------------------------------------ live (simulated) tracking
def _active_trips(t, wd, date, route=None):
    con = NET.connect()
    q = ("SELECT trip_id, route_idx, pattern_idx, start_s, service_id FROM trips "
         "WHERE start_s BETWEEN ? AND ?")
    args = []
    if route is not None:
        q += " AND route_idx=?"
    res = []
    for base, dshift in ((t, 0), (t + 86400, 1)):
        a = [base - MAX_DUR, base] + ([route] if route is not None else [])
        for trip_id, ridx, pidx, start, sid in con.execute(q, a):
            p = NET.patterns[pidx]
            if p["source"] != "gtfs" or not p["duration_s"]:
                continue
            if start + p["duration_s"] < base:
                continue
            if not service_active(sid, (wd - dshift) % 7, date):
                continue
            res.append((trip_id, ridx, pidx, start, base - start))
    con.close()
    return res


def _position(pidx, elapsed):
    st = NET.pattern_stops[pidx]
    offs = [o for _, _, o in st]
    i = 0
    while i < len(offs) - 1 and offs[i + 1] <= elapsed:
        i += 1
    if i >= len(offs) - 1:
        s = st[-1][0]
        return NET.lat[s], NET.lon[s], 0, len(st) - 1, 0
    a, b = st[i][0], st[i + 1][0]
    span = max(offs[i + 1] - offs[i], 1)
    f = min(max((elapsed - offs[i]) / span, 0), 1)
    lat = NET.lat[a] + (NET.lat[b] - NET.lat[a]) * f
    lon = NET.lon[a] + (NET.lon[b] - NET.lon[a]) * f
    brg = math.degrees(math.atan2((NET.lon[b] - NET.lon[a]) * math.cos(math.radians(lat)), NET.lat[b] - NET.lat[a])) % 360
    return lat, lon, round(brg), i + 1, offs[i + 1] - elapsed


SIM_NOTE = ("SIMULATED: live GPS data is not available. Bus positions are computed from the GTFS "
            "timetable (scheduled departure + typical stop-to-stop times) and are not real-time.")


@app.get("/api/live/buses")
def live_buses(route: Optional[int] = None, s: Optional[float] = None, w: Optional[float] = None,
               n: Optional[float] = None, e: Optional[float] = None, at: Optional[str] = None,
               day: Optional[str] = None, limit: int = Query(500, le=2000)):
    t, wd, date, now = clock(at, day)
    trips = _active_trips(t, wd, date, route)
    buses = []
    for trip_id, ridx, pidx, start, el in trips:
        lat, lon, brg, nxt, eta = _position(pidx, el)
        if s is not None and not (s <= lat <= n and w <= lon <= e):
            continue
        st = NET.pattern_stops[pidx]
        buses.append(dict(trip=trip_id, route=NET.route_brief(ridx), headsign=NET.patterns[pidx]["headsign"],
                          lat=round(lat, 6), lon=round(lon, 6), bearing=brg,
                          next_stop=NET.stop_name[st[nxt][0]], next_stop_eta_min=max(0, round(eta / 60)),
                          progress=round(el / NET.patterns[pidx]["duration_s"], 3),
                          departed=fmt_hm(start)))
    total = len(buses)
    buses.sort(key=lambda b: b["route"]["short_name"])
    covered = None
    if route is not None:
        covered = any(p["source"] == "gtfs" for p in NET.patterns.values() if p["route_idx"] == route)
    return dict(simulated=True, note=SIM_NOTE, at=now.strftime("%a %d %b, %H:%M IST"), total=total,
                buses=buses[:limit], route_has_timetable=covered)


@app.get("/api/live/trip")
def live_trip(trip: str, at: Optional[str] = None, day: Optional[str] = None):
    t, wd, date, now = clock(at, day)
    con = NET.connect()
    row = con.execute("SELECT route_idx, pattern_idx, start_s FROM trips WHERE trip_id=?", (trip,)).fetchone()
    con.close()
    if not row or row[2] is None:
        raise HTTPException(404, "trip not found or has no timetable")
    ridx, pidx, start = row
    el = t - start if t >= start else t + 86400 - start
    lat, lon, brg, nxt, eta = _position(pidx, el)
    st = NET.pattern_stops[pidx]
    stops = []
    for i, (s, d, o) in enumerate(st):
        stops.append(NET.stop_brief(s, scheduled=fmt_hm(start + o), passed=i < nxt,
                                    eta_min=round((o - el) / 60) if i >= nxt else None))
    p = NET.patterns[pidx]
    return dict(simulated=True, note=SIM_NOTE, route=NET.route_brief(ridx), headsign=p["headsign"],
                position=dict(lat=lat, lon=lon, bearing=brg), next_index=nxt, stops=stops,
                geometry=NET.shape_coords(p["shape_id"]))


# ------------------------------------------------------------------ journeys / trips
class JourneyIn(BaseModel):
    origin: Endpoint
    destination: Endpoint
    from_label: str
    to_label: str
    summary: dict = {}


@app.get("/api/journeys")
def get_journeys(saved: Optional[bool] = None, limit: int = 50):
    return userdb.list_journeys(saved, limit)


@app.post("/api/journeys")
def save_journey(body: JourneyIn):
    jid = userdb.add_journey(body.from_label, body.to_label, body.origin.model_dump(), body.destination.model_dump(),
                             body.summary, saved=True)
    return dict(id=jid)


@app.patch("/api/journeys/{jid}")
def patch_journey(jid: int, saved: bool):
    userdb.set_saved(jid, saved)
    return dict(ok=True)


@app.delete("/api/journeys/{jid}")
def del_journey(jid: int):
    userdb.delete_journey(jid)
    return dict(ok=True)


@app.delete("/api/journeys")
def clear_journeys():
    userdb.clear_history()
    return dict(ok=True)


# ------------------------------------------------------------------ analytics
class CompareIn(BaseModel):
    origin: Endpoint
    destination: Endpoint


@app.post("/api/analytics/compare")
def analytics_compare(body: CompareIn):
    src, dst, options, metrics, direct = _plan(body.origin, body.destination)
    res = dict(origin=src[1], destination=dst[1], metrics=metrics,
               options=[dict(label=o["label"], tags=o["tags"], stops=o["stops"], transfers=o["transfers"],
                             distance_km=round(o["distance_m"] / 1000, 2), duration_min=round(o["duration_s"] / 60),
                             buses=[l["routes"][0]["short_name"] for l in o["legs"] if l["type"] == "bus"])
                        for o in options])
    userdb.add_run("compare", f"{src[1]} → {dst[1]}", res)
    return res


@app.get("/api/analytics/benchmark")
def analytics_benchmark(n: int = Query(12, ge=1, le=40), seed: int = 7):
    rng = random.Random(seed)
    rows = []
    for _ in range(n):
        a, b = NET.random_pair(rng)
        src, dst = [(a, 0.0)], [(b, 0.0)]
        row = dict(origin=NET.stop_name[a], destination=NET.stop_name[b],
                   straight_km=round(hav(NET.lat[a], NET.lon[a], NET.lat[b], NET.lon[b]) / 1000, 1))
        for name, fn in (("bfs", lambda: NET.bfs(src, dst)), ("dijkstra_time", lambda: NET.dijkstra(src, dst, "time")),
                         ("dijkstra_dist", lambda: NET.dijkstra(src, dst, "distance"))):
            legs, st = fn()
            if legs:
                g = [l for l in legs if l[0] == "bus"]
                dist = sum(NET.g_dist[l[1]][l[3]] - NET.g_dist[l[1]][l[2]] for l in g)
                tm = sum(NET.g_off[l[1]][l[3]] - NET.g_off[l[1]][l[2]] + NET.g_wait[l[1]] for l in g)
                st.update(found=True, stops=sum(l[3] - l[2] for l in g), buses=len(g),
                          distance_km=round(dist / 1000, 2), duration_min=round(tm / 60))
            else:
                st.update(found=False)
            row[name] = st
        rows.append(row)

    def agg(k, f):
        v = [r[k][f] for r in rows if r[k].get("found")]
        return round(statistics.mean(v), 2) if v else None

    summary = {k: dict(runtime_ms=agg(k, "runtime_ms"), nodes_visited=agg(k, "nodes_visited"),
                       edges_examined=agg(k, "edges_examined"), stops=agg(k, "stops"),
                       distance_km=agg(k, "distance_km"), duration_min=agg(k, "duration_min"),
                       buses=agg(k, "buses"), found=sum(1 for r in rows if r[k].get("found")))
               for k in ("bfs", "dijkstra_time", "dijkstra_dist")}
    res = dict(n=n, seed=seed, summary=summary, rows=rows)
    userdb.add_run("benchmark", f"{n} random stop pairs (seed {seed})", dict(summary=summary, n=n, seed=seed))
    return res


@app.get("/api/analytics/history")
def analytics_history(limit: int = 20):
    return userdb.list_runs(limit)


# ------------------------------------------------------------------ serve the built frontend (optional)
DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = DIST / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(DIST / "index.html")
