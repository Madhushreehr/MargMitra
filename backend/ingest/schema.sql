PRAGMA journal_mode = OFF;
PRAGMA synchronous = OFF;

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE stops (
  idx INTEGER PRIMARY KEY, stop_id TEXT UNIQUE, code TEXT, name TEXT, name_kn TEXT,
  lat REAL, lon REAL, n_routes INTEGER
);
CREATE INDEX stops_name ON stops(name COLLATE NOCASE);

CREATE TABLE routes (
  idx INTEGER PRIMARY KEY, route_id TEXT UNIQUE, short_name TEXT, long_name TEXT,
  origin TEXT, destination TEXT, service_type TEXT, mobile_ticketing INTEGER,
  source TEXT,           -- gtfs | partial | derived | shape
  n_trips INTEGER
);
CREATE INDEX routes_short ON routes(short_name COLLATE NOCASE);

CREATE TABLE patterns (
  idx INTEGER PRIMARY KEY, route_idx INTEGER, shape_id TEXT, direction INTEGER, headsign TEXT,
  n_trips INTEGER, source TEXT, length_m REAL, duration_s INTEGER
);
CREATE INDEX patterns_route ON patterns(route_idx);

CREATE TABLE pattern_stops (
  pattern_idx INTEGER, seq INTEGER, stop_idx INTEGER, dist_m REAL, offset_s INTEGER,
  PRIMARY KEY (pattern_idx, seq)
) WITHOUT ROWID;
CREATE INDEX pstops_stop ON pattern_stops(stop_idx);

CREATE TABLE trips (
  trip_id TEXT PRIMARY KEY, route_idx INTEGER, pattern_idx INTEGER, service_id TEXT,
  start_s INTEGER,       -- NULL when stop_times for this trip are unavailable
  headsign TEXT
);
CREATE INDEX trips_pattern ON trips(pattern_idx, start_s);

CREATE TABLE calendar (
  service_id TEXT PRIMARY KEY, mon INT, tue INT, wed INT, thu INT, fri INT, sat INT, sun INT,
  start_date TEXT, end_date TEXT
);

CREATE TABLE shapes (shape_id TEXT PRIMARY KEY, coords TEXT, length_m REAL);

CREATE TABLE fare_rules (
  route_idx INTEGER, origin_idx INTEGER, dest_idx INTEGER, price REAL,
  PRIMARY KEY (route_idx, origin_idx, dest_idx)
) WITHOUT ROWID;

-- median GTFS fare per whole-km of on-route distance, per service class (used only as a labelled estimate)
CREATE TABLE fare_curve (service_class TEXT, km INTEGER, price REAL, n INTEGER, PRIMARY KEY (service_class, km));
CREATE INDEX trips_start ON trips(start_s);
