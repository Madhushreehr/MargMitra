"""User data (journey history, saved trips, favourite routes, analytics runs) – kept in a
separate SQLite file so rebuilding the GTFS database never wipes it."""
import json
import sqlite3
import time
from pathlib import Path

USER_DB = Path(__file__).resolve().parent.parent / "data" / "user.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS journeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at REAL, saved INTEGER DEFAULT 0,
  from_label TEXT, to_label TEXT, from_json TEXT, to_json TEXT, summary_json TEXT
);
CREATE TABLE IF NOT EXISTS favourite_routes (
  route_id TEXT PRIMARY KEY, created_at REAL
);
CREATE TABLE IF NOT EXISTS analytics_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at REAL, kind TEXT, label TEXT, result_json TEXT
);
"""


def conn():
    USER_DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(USER_DB, check_same_thread=False)
    c.row_factory = sqlite3.Row
    c.executescript(SCHEMA)
    return c


def add_journey(from_label, to_label, from_ep, to_ep, summary, saved=False):
    with conn() as c:
        # de-duplicate: same from/to within history -> bump timestamp
        row = c.execute("SELECT id, saved FROM journeys WHERE from_json=? AND to_json=?",
                        (json.dumps(from_ep, sort_keys=True), json.dumps(to_ep, sort_keys=True))).fetchone()
        if row:
            c.execute("UPDATE journeys SET created_at=?, summary_json=?, saved=MAX(saved, ?) WHERE id=?",
                      (time.time(), json.dumps(summary), int(saved), row["id"]))
            return row["id"]
        cur = c.execute("INSERT INTO journeys (created_at, saved, from_label, to_label, from_json, to_json, summary_json)"
                        " VALUES (?,?,?,?,?,?,?)",
                        (time.time(), int(saved), from_label, to_label, json.dumps(from_ep, sort_keys=True),
                         json.dumps(to_ep, sort_keys=True), json.dumps(summary)))
        return cur.lastrowid


def list_journeys(saved=None, limit=50):
    q = "SELECT * FROM journeys"
    args = []
    if saved is not None:
        q += " WHERE saved=?"
        args.append(int(saved))
    q += " ORDER BY created_at DESC LIMIT ?"
    args.append(limit)
    with conn() as c:
        return [dict(id=r["id"], created_at=r["created_at"], saved=bool(r["saved"]), from_label=r["from_label"],
                     to_label=r["to_label"], from_ep=json.loads(r["from_json"]), to_ep=json.loads(r["to_json"]),
                     summary=json.loads(r["summary_json"] or "{}")) for r in c.execute(q, args)]


def set_saved(jid, saved):
    with conn() as c:
        c.execute("UPDATE journeys SET saved=? WHERE id=?", (int(saved), jid))


def delete_journey(jid):
    with conn() as c:
        c.execute("DELETE FROM journeys WHERE id=?", (jid,))


def clear_history():
    with conn() as c:
        c.execute("DELETE FROM journeys WHERE saved=0")


def favourites():
    with conn() as c:
        return [r["route_id"] for r in c.execute("SELECT route_id FROM favourite_routes ORDER BY created_at DESC")]


def add_favourite(route_id):
    with conn() as c:
        c.execute("INSERT OR REPLACE INTO favourite_routes VALUES (?,?)", (route_id, time.time()))


def remove_favourite(route_id):
    with conn() as c:
        c.execute("DELETE FROM favourite_routes WHERE route_id=?", (route_id,))


def add_run(kind, label, result):
    with conn() as c:
        c.execute("INSERT INTO analytics_runs (created_at, kind, label, result_json) VALUES (?,?,?,?)",
                  (time.time(), kind, label, json.dumps(result)))


def list_runs(limit=30):
    with conn() as c:
        return [dict(id=r["id"], created_at=r["created_at"], kind=r["kind"], label=r["label"],
                     result=json.loads(r["result_json"]))
                for r in c.execute("SELECT * FROM analytics_runs ORDER BY created_at DESC LIMIT ?", (limit,))]
