-- Online orders, phone orders for delivery, riders, bank slips, and checking that money really arrived.

-- A new kind of login (rider) and a phone number for staff. The kinds are checked by the server, so the list is no longer fixed here.
-- Sign-ins are put aside while the table is made again, so nobody is signed out.
CREATE TABLE sessions_keep AS SELECT * FROM sessions;
DELETE FROM sessions;
CREATE TABLE users_new (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT UNIQUE, role TEXT NOT NULL,
  own TEXT NOT NULL DEFAULT '{}', salt TEXT NOT NULL DEFAULT '', hash TEXT NOT NULL DEFAULT '', pin_salt TEXT NOT NULL DEFAULT '', pin_hash TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  phone TEXT NOT NULL DEFAULT ''
);
INSERT INTO users_new (id, name, username, role, own, salt, hash, pin_salt, pin_hash, active) SELECT id, name, username, role, own, salt, hash, pin_salt, pin_hash, active FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
INSERT INTO sessions (token_hash, user_id, expires_at, strong) SELECT token_hash, user_id, expires_at, strong FROM sessions_keep;
DROP TABLE sessions_keep;

ALTER TABLE orders ADD COLUMN web INTEGER NOT NULL DEFAULT 0; -- 1: the customer ordered it on the website
ALTER TABLE payments ADD COLUMN ref TEXT NOT NULL DEFAULT ''; -- the number on the card machine's slip or the bank transfer
ALTER TABLE payments ADD COLUMN checked_at INTEGER; -- when someone saw it on the bank's or card machine's list
ALTER TABLE payments ADD COLUMN checked_by TEXT NOT NULL DEFAULT '';

-- One row for each online order and each delivery. It has the id of its order. An online order gets its bill only when the restaurant accepts it.
CREATE TABLE deliveries (
  id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK (source IN ('web','phone')), type TEXT NOT NULL CHECK (type IN ('deliver','take')), token TEXT NOT NULL UNIQUE, code TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('new','accepted','out','done','failed','declined','cancelled')),
  name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', lat REAL, lng REAL, km REAL, note TEXT NOT NULL DEFAULT '',
  picks TEXT NOT NULL DEFAULT '[]', lines TEXT NOT NULL DEFAULT '[]', sums TEXT NOT NULL DEFAULT 'null', fee INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  pay TEXT NOT NULL CHECK (pay IN ('cash','card','bank')), money TEXT NOT NULL DEFAULT 'due' CHECK (money IN ('due','slip','refused','rider')), slip_at INTEGER, slip_note TEXT NOT NULL DEFAULT '',
  rider_id TEXT, rider_name TEXT NOT NULL DEFAULT '', cash INTEGER NOT NULL DEFAULT 0, handed_at INTEGER, handed_to TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL, accepted_at INTEGER, eta_at INTEGER, out_at INTEGER, here_at INTEGER, done_at INTEGER, ended_by TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', settled_at INTEGER
);
CREATE INDEX deliveries_at ON deliveries (at);
CREATE INDEX deliveries_busy ON deliveries (state) WHERE state IN ('new','accepted','out','failed');
CREATE INDEX deliveries_cash ON deliveries (rider_id) WHERE money = 'rider';
CREATE INDEX deliveries_phone ON deliveries (phone, at);
CREATE TABLE slips (id TEXT PRIMARY KEY, delivery_id TEXT NOT NULL REFERENCES deliveries(id), mime TEXT NOT NULL, data BLOB NOT NULL, hash TEXT NOT NULL, at INTEGER NOT NULL, by_name TEXT NOT NULL DEFAULT '');
CREATE INDEX slips_delivery ON slips (delivery_id);
CREATE INDEX slips_hash ON slips (hash);
-- Only where a rider is now. Never a trail of where they were.
CREATE TABLE rider_spots (rider_id TEXT PRIMARY KEY, lat REAL NOT NULL, lng REAL NOT NULL, near INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE blocked (phone TEXT PRIMARY KEY, at INTEGER NOT NULL, by_name TEXT NOT NULL) WITHOUT ROWID;
-- What the card machine or the bank said for a whole day.
CREATE TABLE day_checks (day TEXT NOT NULL, method TEXT NOT NULL, counted INTEGER NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (day, method)) WITHOUT ROWID;
