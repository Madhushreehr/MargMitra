# MargMitra · ಮಾರ್ಗಮಿತ್ರ — Bengaluru BMTC companion

A web app built on the **real BMTC GTFS feed** (`bus.zip`, published by Vonter/bmtc-gtfs, version 20261109).
Bus numbers shown everywhere are GTFS `route_short_name` values (e.g. `500-D`, `KIA-9`, `KBS-3A`). No internal IDs are displayed, and no routes are invented.

**Stack:** React 18 + Vite · Tailwind CSS · Leaflet + OpenStreetMap · Recharts · FastAPI · SQLite · BFS & Dijkstra in pure Python.

| Module | What it does | Data used |
|---|---|---|
| Dashboard | Quick search, recent journeys, favourite routes, busiest hubs | user.db, stats API |
| Journey Planner | From/To (stop, area, or GPS) → fastest, fewest changes, minimum stops, shortest-distance options with distance, time, fare, map | stops, pattern sequences, fare_rules, trips |
| Live Tracking | Bus positions, next stop, ETAs — **SIMULATED from the timetable, clearly labelled, not GPS** | trips + stop_times |
| Nearby Stops | Browser geolocation (or click the map) → stops with estimated walking distance + next scheduled departures | stops |
| Fare Estimator | Exact GTFS fare for a route + stop pair; between places; distance-based **estimate** with chart | fare_rules, fare_attributes |
| Routes & Timetables | Search all 5,359 routes, map path, stop list, departure times by service days | routes, shapes, trips, calendar |
| My Trips | Saved trips and journey history, favourite routes | user.db |
| Analytics | BFS vs Dijkstra (time & distance) vs round-based BFS on one trip, or a random-pair benchmark: runtime, nodes visited, stops, distance, time | live algorithm runs |

---

## ⚠️ Dataset note: please read

The uploaded `bus.zip.part05` was **corrupted in transit**. It is 17.1 MB instead of 9.4 MB and contains about 3.9 M `EF BF BD` (UTF-8 replacement-character) bytes, so it was text-converted somewhere. The tooling here detects and handles this:

* **11 of 12 GTFS files are intact (CRC-verified):** routes, stops, trips, shapes, fare_rules, fare_attributes, calendar, translations, agency, feed_info, attributions.
* **`stop_times.txt` falls in the damaged part.** The first 1,059,190 valid rows were salvaged: 33,043 complete trips covering 3,278 of the 5,359 routes.
* For route directions without stop_times, the stop list is **derived** from the route's real stops in `fare_rules.txt`, ordered along its real `shapes.txt` path. Checked against 334 patterns where the truth is known, this gives 99.1 % stop recall, 99.6 % precision and 99.8 % order accuracy. These routes are labelled **"Derived stops"**, their ride times are labelled **estimated**, and their timetables say the times are unavailable.
* 674 routes have neither stop_times nor fare data in the recovered files. Only their path is shown (**"Path only"**).

**To get 100 % coverage**, re-run the two data commands below with an intact `bus.zip`. Nothing else needs to change: `build_db.py` uses a complete `stop_times.txt` automatically.

---

## Setup

Requirements: Python 3.10+, Node 18+.

```bash
# 1. Backend
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt

# 2. Data: from the whole zip …
python -m ingest.extract_gtfs --zip /path/to/bus.zip
#    … or from the split parts, in order
python -m ingest.extract_gtfs --parts bus.zip.part00 bus.zip.part01 bus.zip.part02 bus.zip.part03 bus.zip.part04 bus.zip.part05 bus.zip.part06

python -m ingest.build_db           # ~20 s → data/margmitra.db (~130 MB)

# 3. Run the API (also serves the built frontend if frontend/dist exists)
uvicorn app.main:app --port 8000
```

```bash
# 4. Frontend (dev mode with hot reload; proxies /api → :8000)
cd frontend
npm install
npm run dev            # http://localhost:5173
# or a production build, served by FastAPI at http://localhost:8000
npm run build
```

Tests: `cd backend && pytest -q` runs 11 end-to-end API tests against the real database.

`extract_gtfs.py` never modifies your input files. It writes extracted copies to `backend/data/gtfs/`, verifies each one's CRC-32, and refuses to write a damaged file under its real name.

---

## How it works

**Graph (built in memory at API start, < 1 s):**
* 10,165 stop nodes, plus about 240 k "ride" nodes (one per position in each unique stop sequence, 7,674 line groups)
* Edges: *board* (cost = estimated wait = half the average gap between trips, from trips.txt, clamped to 2–20 min, plus a transfer penalty), *ride* (GTFS scheduled time; distance ÷ network median scheduled speed for derived patterns), *alight*, and *walk* (stops ≤ 350 m apart)

**Algorithms (`backend/app/network.py`):**
* **BFS**: unweighted search on the stop graph → minimum stops. The stop path is then covered greedily with the fewest bus runs.
* **Dijkstra**: on the stop+ride graph, weighted by time or by distance, multi-source/multi-target (a "place" = every bay with that name).
* **Round-based BFS** (RAPTOR-style, without clock times): fewest buses, tie-broken by distance.

**Honesty rules in the UI:**
* Fares: green "GTFS fare table" when the exact (route, origin, destination) row exists, otherwise amber "Estimated". Estimates use the median real fare for that bus class at that on-route distance.
* Times: "Timetable" vs "Estimated". Waiting time is always an estimate.
* Live: a permanent violet "SIMULATED FROM TIMETABLE · NOT LIVE GPS" banner. Positions are interpolated from scheduled departures.
* Walking distance: straight line × 1.3 at 4.5 km/h, labelled as an estimate.

## API (selected)

`GET /api/meta` · `GET /api/stats` · `GET /api/places?q=` · `GET /api/stops/nearby?lat&lon&radius` · `GET /api/stops/{key}/departures` ·
`GET /api/routes?q=&service=` · `GET /api/routes/{key}` · `GET /api/routes/{key}/timetable` · `POST /api/plan` ·
`GET /api/fare/route` · `GET /api/fare/estimate` · `GET /api/live/buses` · `GET /api/live/trip` ·
`GET|POST|PATCH|DELETE /api/journeys` · `GET|POST|DELETE /api/favourites` · `POST /api/analytics/compare` · `GET /api/analytics/benchmark`

Interactive docs: http://localhost:8000/docs

## Project layout

```
backend/
  app/main.py        FastAPI routes
  app/network.py     graph + BFS / Dijkstra / round-based BFS + itinerary/fare assembly
  app/userdb.py      trips, favourites, analytics history (data/user.db)
  ingest/extract_gtfs.py   rebuild zip from parts, CRC check, salvage stop_times
  ingest/build_db.py       GTFS → SQLite, derived patterns, fare curve, validation
  ingest/schema.sql
  tests/test_api.py
frontend/
  src/pages/         Dashboard, Planner, Live, Nearby, Fare, RoutesPage, Trips, Analytics
  src/components/    ui.jsx (badges, search boxes), MapKit.jsx (Leaflet helpers, bus icon)
```

Data: BMTC GTFS by Vonter (github.com/Vonter/bmtc-gtfs). Map © OpenStreetMap contributors, © CARTO.
