"""
In-memory transit network built from margmitra.db, plus the routing algorithms.

Graph model
-----------
* Stop nodes      0 .. S-1                    (one per GTFS stop)
* Ride nodes      S .. S+R-1                  (one per position of each unique stop sequence,
                                               i.e. "being on a bus of line-group g at stop i")
Edges
* stop  -> ride   board   (cost: expected wait, derived from real trips/day in trips.txt)
* ride  -> ride   travel  (cost: GTFS scheduled time; estimated from distance for 'derived' patterns)
* ride  -> stop   alight  (cost 0)
* stop  -> stop   walk    (stops within WALK_MAX_M, used only for transfers)

Algorithms
* BFS          – unweighted search on the stop graph (consecutive stops on any bus) => minimum stops
* Dijkstra     – weighted search on the stop+ride graph, weight = time or distance
* Fewest buses – round-based BFS over whole bus rides (RAPTOR-style, without clock times)
"""
import heapq
import json
import math
import random
import sqlite3
import statistics
import time
from collections import defaultdict, deque
from pathlib import Path

DB = Path(__file__).resolve().parent.parent / "data" / "margmitra.db"
WALK_MAX_M = 350.0
WALK_SPEED = 1.25          # m/s (4.5 km/h)
DETOUR = 1.3               # straight-line -> walking distance factor
BOARD_PENALTY_S = 60       # boarding friction on top of the expected wait
TRANSFER_PENALTY_S = 300   # extra cost for changing buses (comfort / reliability)
TRANSFER_PENALTY_M = 1500  # same idea for the distance objective
SERVICE_SPAN_S = 17 * 3600
INF = float("inf")


def hav(lat1, lon1, lat2, lon2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def fare_class(service_type):
    s = (service_type or "").lower()
    if "vayu vajra" in s:
        return "Vayu Vajra (Airport AC)"
    if "vajra" in s:
        return "Vajra (AC)"
    if "express" in s:
        return "Express"
    return "Ordinary"


class Network:
    def __init__(self, db_path=DB):
        t0 = time.time()
        self.db_path = str(db_path)
        con = self.connect()
        self.meta = {k: json.loads(v) for k, v in con.execute("SELECT key, value FROM meta")}

        # ---- stops
        rows = con.execute("SELECT idx, name, name_kn, lat, lon, n_routes FROM stops ORDER BY idx").fetchall()
        self.S = len(rows)
        self.stop_name = [r[1] for r in rows]
        self.stop_kn = [r[2] for r in rows]
        self.lat = [r[3] for r in rows]
        self.lon = [r[4] for r in rows]
        self.stop_nroutes = [r[5] for r in rows]

        # ---- routes & patterns
        self.routes = {}
        for r in con.execute("SELECT idx, route_id, short_name, long_name, origin, destination, service_type, "
                             "mobile_ticketing, source, n_trips FROM routes"):
            self.routes[r[0]] = dict(idx=r[0], route_id=r[1], short_name=r[2], long_name=r[3], origin=r[4],
                                     destination=r[5], service_type=r[6], mobile_ticketing=bool(r[7]),
                                     source=r[8], n_trips=r[9])
        self.route_by_rid = {v["route_id"]: k for k, v in self.routes.items()}
        self.patterns = {}
        for r in con.execute("SELECT idx, route_idx, shape_id, direction, headsign, n_trips, source, length_m, "
                             "duration_s FROM patterns"):
            self.patterns[r[0]] = dict(idx=r[0], route_idx=r[1], shape_id=r[2], direction=r[3], headsign=r[4],
                                       n_trips=r[5], source=r[6], length_m=r[7], duration_s=r[8])
        pstops = defaultdict(list)
        for p, seq, s, d, off in con.execute("SELECT pattern_idx, seq, stop_idx, dist_m, offset_s FROM pattern_stops "
                                             "ORDER BY pattern_idx, seq"):
            pstops[p].append((s, d, off))
        self.pattern_stops = pstops

        # scheduled speed on GTFS patterns -> used to estimate times on 'derived' patterns
        speeds = [p["length_m"] / p["duration_s"] for p in self.patterns.values()
                  if p["source"] == "gtfs" and p["duration_s"] and p["length_m"] > 1000]
        self.est_speed = statistics.median(speeds) if speeds else 5.0   # m/s

        # ---- unique stop sequences ("line groups") -> ride nodes
        groups = {}
        for pidx, seq in pstops.items():
            if len(seq) < 2:
                continue
            key = tuple(s for s, _, _ in seq)
            groups.setdefault(key, []).append(pidx)
        self.g_stops, self.g_dist, self.g_off, self.g_members, self.g_wait, self.g_source, self.base = [], [], [], [], [], [], []
        # ride arrays are indexed by node id, so pad the first S slots (stop nodes)
        ride_stop, ride_g, ride_pos = [-1] * self.S, [-1] * self.S, [-1] * self.S
        nid = self.S
        for key, members in groups.items():
            members.sort(key=lambda p: (self.patterns[p]["source"] != "gtfs", -self.patterns[p]["n_trips"]))
            ref = pstops[members[0]]
            dists = [d - ref[0][1] for _, d, _ in ref]
            if ref[0][2] is not None:
                offs = [o - ref[0][2] for _, _, o in ref]
                src = "gtfs"
            else:
                offs = [d / self.est_speed for d in dists]
                src = "estimated"
            trips_day = sum(self.patterns[p]["n_trips"] for p in members)
            headway = SERVICE_SPAN_S / max(trips_day, 1)
            g = len(self.g_stops)
            self.g_stops.append(list(key))
            self.g_dist.append(dists)
            self.g_off.append(offs)
            self.g_members.append(members)
            self.g_wait.append(min(max(headway / 2, 120), 1200))
            self.g_source.append(src)
            self.base.append(nid)
            for i, s in enumerate(key):
                ride_stop.append(s)
                ride_g.append(g)
                ride_pos.append(i)
            nid += len(key)
        self.ride_stop, self.ride_g, self.ride_pos = ride_stop, ride_g, ride_pos
        self.N = nid

        # boarding lists and BFS stop graph
        self.boards = [[] for _ in range(self.S)]
        self.stop_groups = [[] for _ in range(self.S)]   # (g, pos)
        self.nbrs = [set() for _ in range(self.S)]
        self.edge_dist = {}
        for g, seq in enumerate(self.g_stops):
            b = self.base[g]
            for i, s in enumerate(seq):
                self.stop_groups[s].append((g, i))
                if i < len(seq) - 1:
                    self.boards[s].append(b + i)
                    v = seq[i + 1]
                    if v != s:
                        self.nbrs[s].add(v)
                        d = self.g_dist[g][i + 1] - self.g_dist[g][i]
                        if d < self.edge_dist.get((s, v), INF):
                            self.edge_dist[(s, v)] = d
        self.nbrs = [list(x) for x in self.nbrs]

        # walking edges (grid bucketed)
        cell = 0.0035
        grid = defaultdict(list)
        for s in range(self.S):
            grid[(int(self.lat[s] / cell), int(self.lon[s] / cell))].append(s)
        self.grid, self.cell = grid, cell
        self.walks = [[] for _ in range(self.S)]
        for s in range(self.S):
            if not self.stop_groups[s]:
                continue
            ci, cj = int(self.lat[s] / cell), int(self.lon[s] / cell)
            for di in (-1, 0, 1):
                for dj in (-1, 0, 1):
                    for v in grid.get((ci + di, cj + dj), ()):
                        if v != s and self.stop_groups[v]:
                            d = hav(self.lat[s], self.lon[s], self.lat[v], self.lon[v])
                            if d <= WALK_MAX_M:
                                self.walks[s].append((v, d * DETOUR))

        # places: stops grouped by name, split into clusters > 1.2 km apart
        by_name = defaultdict(list)
        for s in range(self.S):
            if self.stop_groups[s]:
                by_name[self.stop_name[s]].append(s)
        self.places = []
        for name, ss in by_name.items():
            clusters = []
            for s in ss:
                for c in clusters:
                    if hav(self.lat[s], self.lon[s], self.lat[c[0]], self.lon[c[0]]) < 1200:
                        c.append(s)
                        break
                else:
                    clusters.append([s])
            for c in clusters:
                self.places.append(dict(name=name, name_kn=self.stop_kn[c[0]], stops=c,
                                        lat=sum(self.lat[x] for x in c) / len(c),
                                        lon=sum(self.lon[x] for x in c) / len(c),
                                        n_routes=len({self.patterns[self.g_members[g][0]]["route_idx"]
                                                      for x in c for g, _ in self.stop_groups[x]})))
        self.places.sort(key=lambda p: -p["n_routes"])
        # label duplicates ("KR Market" in two far-apart clusters) with a nearby distinct hint
        cnt = defaultdict(int)
        for p in self.places:
            cnt[p["name"]] += 1
        for p in self.places:
            p["ambiguous"] = cnt[p["name"]] > 1

        # fare curve
        self.fare_curve = defaultdict(dict)
        for cls, km, price, n in con.execute("SELECT service_class, km, price, n FROM fare_curve"):
            self.fare_curve[cls][km] = price
        self.shape_cache = {}
        con.close()
        self.load_seconds = round(time.time() - t0, 2)

    # ------------------------------------------------------------------ helpers
    def connect(self):
        con = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True, check_same_thread=False)
        return con

    def stop_brief(self, s, **extra):
        d = dict(key=s, name=self.stop_name[s], name_kn=self.stop_kn[s], lat=self.lat[s], lon=self.lon[s])
        d.update(extra)
        return d

    def route_brief(self, ridx):
        r = self.routes[ridx]
        return dict(key=ridx, short_name=r["short_name"], long_name=r["long_name"], origin=r["origin"],
                    destination=r["destination"], service_type=r["service_type"], source=r["source"])

    def nearby(self, lat, lon, radius=600, limit=25, served_only=True):
        cell = self.cell
        span = int(radius / 380) + 1
        ci, cj = int(lat / cell), int(lon / cell)
        out = []
        for di in range(-span, span + 1):
            for dj in range(-span, span + 1):
                for s in self.grid.get((ci + di, cj + dj), ()):
                    if served_only and not self.stop_groups[s]:
                        continue
                    d = hav(lat, lon, self.lat[s], self.lon[s])
                    if d <= radius:
                        out.append((d, s))
        out.sort()
        return out[:limit]

    def routes_at_stop(self, s):
        seen, out = set(), []
        for g, pos in self.stop_groups[s]:
            for p in self.g_members[g]:
                r = self.patterns[p]["route_idx"]
                if r not in seen:
                    seen.add(r)
                    out.append(r)
        out.sort(key=lambda r: -self.routes[r]["n_trips"])
        return out

    def shape_coords(self, shape_id):
        if shape_id not in self.shape_cache:
            con = self.connect()
            row = con.execute("SELECT coords FROM shapes WHERE shape_id=?", (shape_id,)).fetchone()
            con.close()
            self.shape_cache[shape_id] = json.loads(row[0]) if row else []
            if len(self.shape_cache) > 3000:
                self.shape_cache.pop(next(iter(self.shape_cache)))
        return self.shape_cache[shape_id]

    def slice_shape(self, shape_id, s_from, s_to):
        pts = self.shape_coords(shape_id)
        if not pts:
            return [[self.lat[s_from], self.lon[s_from]], [self.lat[s_to], self.lon[s_to]]]

        def nearest(lat, lon, start):
            best, bi = INF, start
            k = math.cos(math.radians(lat))
            for i in range(start, len(pts)):
                d = (pts[i][0] - lat) ** 2 + ((pts[i][1] - lon) * k) ** 2
                if d < best:
                    best, bi = d, i
            return bi

        i = nearest(self.lat[s_from], self.lon[s_from], 0)
        j = nearest(self.lat[s_to], self.lon[s_to], i)
        seg = pts[i:j + 1]
        return [[self.lat[s_from], self.lon[s_from]]] + seg + [[self.lat[s_to], self.lon[s_to]]]

    # ------------------------------------------------------------------ fares
    def estimate_fare(self, service_type, dist_m):
        cls = fare_class(service_type)
        curve = self.fare_curve.get(cls) or self.fare_curve.get("Ordinary", {})
        if not curve:
            return None
        km = int(dist_m / 1000)
        keys = sorted(curve)
        k = min(keys, key=lambda x: abs(x - km))
        return curve[k]

    def gtfs_fare(self, con, ridx, o, d):
        r = con.execute("SELECT price FROM fare_rules WHERE route_idx=? AND origin_idx=? AND dest_idx=?",
                        (ridx, o, d)).fetchone()
        return r[0] if r else None

    def leg_fare(self, con, route_idxs, o, d, dist_m):
        for ridx in route_idxs:
            f = self.gtfs_fare(con, ridx, o, d)
            if f is not None:
                return dict(amount=f, source="gtfs", route=self.routes[ridx]["short_name"],
                            note="From the GTFS fare table (fare_rules.txt) for this route and stop pair")
        ridx = route_idxs[0]
        f = self.estimate_fare(self.routes[ridx]["service_type"], dist_m)
        return dict(amount=f, source="estimated", route=self.routes[ridx]["short_name"],
                    note=f"Estimated: median GTFS fare for {fare_class(self.routes[ridx]['service_type'])} "
                         f"buses over a similar distance")

    # ------------------------------------------------------------------ endpoints → node sets
    def resolve_endpoint(self, ep):
        """ep = {'stops':[...]} or {'lat':..,'lon':..}. Returns (list[(stop, walk_m)], label, lat, lon)."""
        if ep.get("stops"):
            ss = [int(s) for s in ep["stops"] if 0 <= int(s) < self.S and self.stop_groups[int(s)]]
            if not ss:
                raise ValueError("no served stops in selection")
            lat = sum(self.lat[s] for s in ss) / len(ss)
            lon = sum(self.lon[s] for s in ss) / len(ss)
            return [(s, 0.0) for s in ss], ep.get("label") or self.stop_name[ss[0]], lat, lon
        lat, lon = float(ep["lat"]), float(ep["lon"])
        near = self.nearby(lat, lon, radius=800, limit=12)
        if not near:
            near = self.nearby(lat, lon, radius=2000, limit=6)
        if not near:
            raise ValueError("no BMTC stop within 2 km of this location")
        return [(s, d * DETOUR) for d, s in near], ep.get("label") or "Current location", lat, lon

    # ------------------------------------------------------------------ BFS (minimum stops)
    def bfs(self, sources, targets):
        t0 = time.perf_counter()
        tgt = {s for s, _ in targets}
        prev = {}
        q = deque()
        for s, _ in sources:
            if s not in prev:
                prev[s] = -1
                q.append(s)
        visited = edges = 0
        found = None
        while q:
            u = q.popleft()
            visited += 1
            if u in tgt:
                found = u
                break
            for v in self.nbrs[u]:
                edges += 1
                if v not in prev:
                    prev[v] = u
                    q.append(v)
        ms = (time.perf_counter() - t0) * 1000
        stats = dict(algorithm="BFS", objective="minimum stops", runtime_ms=round(ms, 2),
                     nodes_visited=visited, edges_examined=edges)
        if found is None:
            return None, stats
        path = []
        u = found
        while u != -1:
            path.append(u)
            u = prev[u]
        path.reverse()
        return self._legs_from_stop_path(path), stats

    def _legs_from_stop_path(self, path):
        """Greedy: cover the stop path with the fewest consecutive line-group runs."""
        legs, i = [], 0
        n = len(path)
        while i < n - 1:
            best_g, best_j, best_pos = None, i, None
            for g, pos in self.stop_groups[path[i]]:
                seq = self.g_stops[g]
                j, p = i, pos
                while j < n - 1 and p < len(seq) - 1 and seq[p + 1] == path[j + 1]:
                    j += 1
                    p += 1
                if j > best_j or (j == best_j and best_g is not None and
                                  self.g_source[g] == "gtfs" and self.g_source[best_g] != "gtfs"):
                    best_g, best_j, best_pos = g, j, pos
            if best_g is None:
                return None
            legs.append(("bus", best_g, best_pos, best_pos + (best_j - i)))
            i = best_j
        return legs

    # ------------------------------------------------------------------ Dijkstra
    def dijkstra(self, sources, targets, weight="time"):
        t0 = time.perf_counter()
        S = self.S
        dist = [INF] * self.N
        prev = {}
        walked = set()
        heap = []
        for s, wm in sources:
            c = wm / WALK_SPEED if weight == "time" else wm
            if c < dist[s]:
                dist[s] = c
                prev[s] = (-1, "start")
                heapq.heappush(heap, (c, s))
        tgt = {s: wm for s, wm in targets}
        best_total, best_t = INF, None
        visited = edges = 0
        done = bytearray(self.N)
        while heap:
            d, u = heapq.heappop(heap)
            if done[u]:
                continue
            if d >= best_total:
                break
            done[u] = 1
            visited += 1
            if u < S:
                if u in tgt:
                    tot = d + (tgt[u] / WALK_SPEED if weight == "time" else tgt[u])
                    if tot < best_total:
                        best_total, best_t = tot, u
                transfer = prev[u][1] != "start"
                for r in self.boards[u]:
                    edges += 1
                    g = self.ride_g[r]
                    if weight == "time":
                        c = d + self.g_wait[g] + BOARD_PENALTY_S + (TRANSFER_PENALTY_S if transfer else 0)
                    else:
                        c = d + 200.0 + (TRANSFER_PENALTY_M if transfer else 0)
                    if c < dist[r]:
                        dist[r] = c
                        prev[r] = (u, "board")
                        heapq.heappush(heap, (c, r))
                if u not in walked and prev[u][1] != "start":
                    for v, wm in self.walks[u]:
                        edges += 1
                        c = d + (wm / WALK_SPEED if weight == "time" else wm) + (60 if weight == "time" else 50)
                        if c < dist[v]:
                            dist[v] = c
                            prev[v] = (u, "walk")
                            walked.add(v)
                            heapq.heappush(heap, (c, v))
            else:
                s = self.ride_stop[u]
                edges += 1
                if d < dist[s]:
                    dist[s] = d
                    prev[s] = (u, "alight")
                    walked.discard(s)
                    heapq.heappush(heap, (d, s))
                g, pos = self.ride_g[u], self.ride_pos[u]
                if pos < len(self.g_stops[g]) - 1:
                    edges += 1
                    if weight == "time":
                        c = d + max(self.g_off[g][pos + 1] - self.g_off[g][pos], 20)
                    else:
                        c = d + max(self.g_dist[g][pos + 1] - self.g_dist[g][pos], 1)
                    if c < dist[u + 1]:
                        dist[u + 1] = c
                        prev[u + 1] = (u, "ride")
                        heapq.heappush(heap, (c, u + 1))
        ms = (time.perf_counter() - t0) * 1000
        stats = dict(algorithm="Dijkstra", objective="fastest time" if weight == "time" else "shortest distance",
                     runtime_ms=round(ms, 2), nodes_visited=visited, edges_examined=edges)
        if best_t is None:
            return None, stats
        # reconstruct
        nodes = []
        u = best_t
        while u != -1:
            nodes.append((u, prev[u][1]))
            u = prev[u][0]
        nodes.reverse()
        legs = []
        i = 0
        while i < len(nodes):
            u, kind = nodes[i]
            if u >= S:
                g = self.ride_g[u]
                p0 = self.ride_pos[u]
                j = i
                while j + 1 < len(nodes) and nodes[j + 1][1] == "ride":
                    j += 1
                legs.append(("bus", g, p0, self.ride_pos[nodes[j][0]]))
                i = j + 1
                continue
            if kind == "walk":
                legs.append(("walk", nodes[i - 1][0], u))
            i += 1
        return legs, stats

    # ------------------------------------------------------------------ fewest buses (round-based)
    def fewest_transfers(self, sources, targets, max_rounds=4):
        t0 = time.perf_counter()
        best = {s: wm for s, wm in sources}
        label = dict(best)
        parent = {s: None for s, _ in sources}
        tgt = {s for s, _ in targets}
        marked = set(best)
        visited = edges = 0
        found_round = None
        for rnd in range(1, max_rounds + 1):
            new = {}
            groups = {}
            for s in marked:
                for g, pos in self.stop_groups[s]:
                    if pos < len(self.g_stops[g]) - 1 and (g not in groups or pos < groups[g]):
                        groups[g] = pos
            for g, p0 in groups.items():
                seq, dd = self.g_stops[g], self.g_dist[g]
                board, bpos = None, None
                for p in range(p0, len(seq)):
                    s = seq[p]
                    visited += 1
                    if board is not None:
                        edges += 1
                        cand = label[board] + dd[p] - dd[bpos]
                        if cand < best.get(s, INF) and cand < new.get(s, (INF,))[0]:
                            new[s] = (cand, ("bus", g, bpos, p, board))
                    if s in label and s in marked and (board is None or
                                                       label[s] - dd[p] < label[board] - dd[bpos]):
                        board, bpos = s, p
            marked = set()
            for s, (c, par) in new.items():
                best[s] = c
                label[s] = c
                parent[s] = par
                marked.add(s)
            # footpath transfers
            for s in list(marked):
                for v, wm in self.walks[s]:
                    c = label[s] + wm * 3
                    if c < best.get(v, INF):
                        best[v] = label[v] = c
                        parent[v] = ("walk", s, v)
                        marked.add(v)
            hit = [s for s in tgt if s in new]
            if hit:
                found_round = rnd
                break
            if not marked:
                break
        ms = (time.perf_counter() - t0) * 1000
        stats = dict(algorithm="Round-based BFS", objective="fewest buses", runtime_ms=round(ms, 2),
                     nodes_visited=visited, edges_examined=edges)
        if found_round is None:
            return None, stats
        t = min((s for s in tgt if s in label), key=lambda s: label[s] + dict(targets)[s])
        legs = []
        u = t
        while parent.get(u):
            par = parent[u]
            if par[0] == "bus":
                legs.append(("bus", par[1], par[2], par[3]))
                u = par[4]
            else:
                legs.append(("walk", par[1], par[2]))
                u = par[1]
        legs.reverse()
        return legs, stats

    # ------------------------------------------------------------------ itinerary assembly
    def build_itinerary(self, legs, src_ep, dst_ep, con, with_geometry=True):
        """Turn abstract legs into a JSON itinerary with distances, times, fares, geometry."""
        out = []
        total_dist = total_time = walk_m = 0.0
        fare_total, fare_sources = 0.0, set()
        n_stops = 0
        time_sources = set()
        src_stops, src_label, slat, slon = src_ep
        dst_stops, dst_label, dlat, dlon = dst_ep
        first_stop = self.g_stops[legs[0][1]][legs[0][2]] if legs[0][0] == "bus" else legs[0][1]
        last = legs[-1]
        last_stop = self.g_stops[last[1]][last[3]] if last[0] == "bus" else last[2]
        sw = dict(src_stops).get(first_stop, 0.0)
        dw = dict(dst_stops).get(last_stop, 0.0)
        if sw > 30:
            out.append(dict(type="walk", from_name=src_label, to=self.stop_brief(first_stop), distance_m=round(sw),
                            duration_s=round(sw / WALK_SPEED),
                            geometry=[[slat, slon], [self.lat[first_stop], self.lon[first_stop]]]))
            walk_m += sw
        for leg in legs:
            if leg[0] == "walk":
                a, b = leg[1], leg[2]
                wm = hav(self.lat[a], self.lon[a], self.lat[b], self.lon[b]) * DETOUR
                walk_m += wm
                out.append(dict(type="walk", from_name=self.stop_name[a], to=self.stop_brief(b),
                                distance_m=round(wm), duration_s=round(wm / WALK_SPEED),
                                geometry=[[self.lat[a], self.lon[a]], [self.lat[b], self.lon[b]]]))
                continue
            _, g, p0, p1 = leg
            seq = self.g_stops[g]
            board, alight = seq[p0], seq[p1]
            dist = self.g_dist[g][p1] - self.g_dist[g][p0]
            ride = self.g_off[g][p1] - self.g_off[g][p0]
            # all routes that serve board -> alight in order (not only this line group)
            ridx_list = []
            for gg, pp in self.stop_groups[board]:
                s2 = self.g_stops[gg]
                if alight in s2[pp + 1:]:
                    for m in self.g_members[gg]:
                        r = self.patterns[m]["route_idx"]
                        if r not in ridx_list:
                            ridx_list.append(r)
            primary = [self.patterns[m]["route_idx"] for m in self.g_members[g]]
            ridx_list = list(dict.fromkeys(primary + ridx_list))
            # most frequent buses first: that is what most riders will actually board
            ridx_list.sort(key=lambda r: -self.routes[r]["n_trips"])
            fare = self.leg_fare(con, ridx_list[:8], board, alight, dist)
            fare_total += fare["amount"] or 0
            fare_sources.add(fare["source"])
            time_sources.add(self.g_source[g])
            n_stops += p1 - p0
            total_dist += dist
            pat = self.patterns[self.g_members[g][0]]
            geom = self.slice_shape(pat["shape_id"], board, alight) if with_geometry else []
            out.append(dict(
                type="bus",
                routes=[dict(key=r, short_name=self.routes[r]["short_name"],
                             service_type=self.routes[r]["service_type"]) for r in ridx_list[:8]],
                headsign=pat["headsign"],
                board=self.stop_brief(board), alight=self.stop_brief(alight),
                stops=[self.stop_brief(s) for s in seq[p0:p1 + 1]],
                n_stops=p1 - p0, distance_m=round(dist), ride_s=round(ride), wait_s=round(self.g_wait[g]),
                time_source=self.g_source[g], data_source=pat["source"], fare=fare, geometry=geom))
        if dw > 30:
            out.append(dict(type="walk", from_name=self.stop_name[last_stop], to=dict(name=dst_label, lat=dlat, lon=dlon),
                            distance_m=round(dw), duration_s=round(dw / WALK_SPEED),
                            geometry=[[self.lat[last_stop], self.lon[last_stop]], [dlat, dlon]]))
            walk_m += dw
        for l in out:
            total_time += l.get("duration_s", 0) + l.get("ride_s", 0) + l.get("wait_s", 0)
        buses = sum(1 for l in out if l["type"] == "bus")
        return dict(
            legs=out, buses=buses, transfers=max(buses - 1, 0), stops=n_stops,
            bus_distance_m=round(total_dist), walk_distance_m=round(walk_m),
            distance_m=round(total_dist + walk_m), duration_s=round(total_time),
            fare=dict(amount=round(fare_total), source="gtfs" if fare_sources == {"gtfs"} else "estimated"),
            time_source="gtfs" if time_sources == {"gtfs"} else "estimated",
        )

    def signature(self, legs):
        return tuple(tuple(l) for l in legs)

    def direct_routes(self, src, dst, limit=12):
        """Routes that run from any origin stop to any destination stop without a transfer."""
        dset = {s for s, _ in dst}
        found = {}
        for s, _ in src:
            for g, pos in self.stop_groups[s]:
                seq = self.g_stops[g]
                for q in range(pos + 1, len(seq)):
                    if seq[q] in dset:
                        dist = self.g_dist[g][q] - self.g_dist[g][pos]
                        for m in self.g_members[g]:
                            r = self.patterns[m]["route_idx"]
                            if r not in found or dist < found[r][0]:
                                found[r] = (dist, q - pos, s, seq[q], g)
                        break
        out = sorted(found.items(), key=lambda kv: (kv[1][0]))
        return [dict(route=self.route_brief(r), distance_m=round(v[0]), stops=v[1],
                     board=self.stop_name[v[2]], alight=self.stop_name[v[3]]) for r, v in out[:limit]]

    def random_pair(self, rng):
        served = [s for s in range(self.S) if self.stop_groups[s]]
        while True:
            a, b = rng.choice(served), rng.choice(served)
            if a != b and hav(self.lat[a], self.lon[a], self.lat[b], self.lon[b]) > 2000:
                return a, b
