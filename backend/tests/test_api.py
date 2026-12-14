"""End-to-end API tests against the real GTFS-derived database."""
from fastapi.testclient import TestClient

from app.main import app

c = TestClient(app)
c.__enter__()  # run startup


def place(q):
    r = c.get("/api/places", params={"q": q})
    assert r.status_code == 200 and r.json(), q
    return r.json()[0]


def test_meta_and_stats():
    m = c.get("/api/meta").json()
    assert m["routes_total"] == 5359 and m["stops_total"] == 10165
    s = c.get("/api/stats").json()
    assert s["totals"]["routes"] == 5359 and s["trips_by_hour"]


def test_places_search_shows_names_not_ids():
    res = c.get("/api/places", params={"q": "silk"}).json()
    assert any("Silk Board" in p["name"] for p in res)
    for p in res:
        assert ":" not in p["name"]


def test_plan_majestic_to_electronic_city():
    a, b = place("Kempegowda Bus Station"), place("Electronic City")
    r = c.post("/api/plan", json={"origin": {"stops": a["stops"], "label": a["name"]},
                                  "destination": {"stops": b["stops"], "label": b["name"]}})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["options"]
    o = j["options"][0]
    assert o["fare"]["amount"] > 0 and o["duration_s"] > 0 and o["distance_m"] > 1000
    bus = [l for l in o["legs"] if l["type"] == "bus"][0]
    assert bus["routes"][0]["short_name"] and not bus["routes"][0]["short_name"].startswith("BMTC:")
    assert {m["algorithm"] for m in j["metrics"]} >= {"BFS", "Dijkstra"}


def test_plan_from_coordinates():
    r = c.post("/api/plan", json={"origin": {"lat": 12.9784, "lon": 77.5720, "label": "Here"},
                                  "destination": {"lat": 12.9174, "lon": 77.6235}, "record": False})
    assert r.status_code == 200, r.text
    assert r.json()["options"][0]["legs"][0]["type"] in ("walk", "bus")


def test_nearby():
    j = c.get("/api/stops/nearby", params={"lat": 12.9774, "lon": 77.5713, "radius": 500}).json()
    assert j["stops"] and j["stops"][0]["walk_m"] >= j["stops"][0]["straight_m"]


def test_routes_and_timetable():
    j = c.get("/api/routes", params={"q": "500-D"}).json()
    assert j["items"][0]["short_name"] == "500-D"
    k = j["items"][0]["key"]
    d = c.get(f"/api/routes/{k}").json()
    assert d["patterns"] and d["patterns"][0]["geometry"]
    tt = c.get(f"/api/routes/{k}/timetable").json()
    assert tt["timetables"]


def test_fare_route_and_estimate():
    j = c.get("/api/routes", params={"q": "500-D"}).json()
    k = j["items"][0]["key"]
    d = c.get(f"/api/routes/{k}").json()
    st = [p for p in d["patterns"] if p["stops"]][0]["stops"]
    f = c.get("/api/fare/route", params={"route": k, "board": st[0]["key"], "alight": st[-1]["key"]}).json()
    assert f["amount"] > 0 and f["source"] in ("gtfs", "estimated")
    e = c.get("/api/fare/estimate", params={"distance_km": 8}).json()
    assert e["source"] == "estimated" and e["amount"] > 0


def test_live_is_labelled_simulated():
    j = c.get("/api/live/buses", params={"at": "09:00", "day": "mon"}).json()
    assert j["simulated"] is True and "SIMULATED" in j["note"] and j["total"] > 100
    b = j["buses"][0]
    t = c.get("/api/live/trip", params={"trip": b["trip"], "at": "09:00", "day": "mon"}).json()
    assert t["simulated"] and t["stops"]


def test_departures():
    a = place("Kempegowda Bus Station")
    j = c.get(f"/api/stops/{a['stops'][0]}/departures", params={"at": "08:00", "day": "tue"}).json()
    assert "departures" in j


def test_trips_and_favourites():
    a, b = place("Hebbala"), place("Central Silk Board")
    r = c.post("/api/journeys", json={"origin": {"stops": a["stops"]}, "destination": {"stops": b["stops"]},
                                      "from_label": a["name"], "to_label": b["name"], "summary": {}})
    jid = r.json()["id"]
    assert any(x["id"] == jid for x in c.get("/api/journeys", params={"saved": True}).json())
    k = c.get("/api/routes", params={"q": "KIA-9"}).json()["items"][0]["key"]
    c.post("/api/favourites", json={"route": k})
    assert any(f["key"] == k for f in c.get("/api/favourites").json())
    c.delete(f"/api/favourites/{k}")
    c.delete(f"/api/journeys/{jid}")


def test_analytics():
    a, b = place("Banashankari Bus Station"), place("Jayanagar")
    j = c.post("/api/analytics/compare", json={"origin": {"stops": a["stops"]}, "destination": {"stops": b["stops"]}}).json()
    assert len(j["metrics"]) == 4
    bm = c.get("/api/analytics/benchmark", params={"n": 3}).json()
    assert bm["summary"]["bfs"]["runtime_ms"] is not None
