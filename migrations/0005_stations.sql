-- Computers whose printing program collects prints by itself, so phones can print while no browser is open there.
CREATE TABLE print_stations (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, printers TEXT NOT NULL DEFAULT '[]', added_by TEXT NOT NULL, added_at INTEGER NOT NULL);
-- Finished papers on their way to a printer. The paper itself is wiped once it is printed.
CREATE TABLE prints (id TEXT PRIMARY KEY, station_id TEXT NOT NULL REFERENCES print_stations(id) ON DELETE CASCADE, printer_id TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, until INTEGER NOT NULL, taken_at INTEGER, done_at INTEGER, error TEXT NOT NULL DEFAULT '');
CREATE INDEX prints_todo ON prints (station_id, at) WHERE done_at IS NULL;
