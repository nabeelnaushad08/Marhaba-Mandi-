CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

CREATE TABLE users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT UNIQUE, role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','waiter','kitchen')),
  own TEXT NOT NULL DEFAULT '{}', salt TEXT NOT NULL DEFAULT '', hash TEXT NOT NULL DEFAULT '', pin_salt TEXT NOT NULL DEFAULT '', pin_hash TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1
);
-- A tablet or computer the owner has trusted. Only on these can staff sign in with a PIN.
CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, added_by TEXT NOT NULL, added_at INTEGER NOT NULL);
CREATE TABLE pairing (code_hash TEXT PRIMARY KEY, name TEXT NOT NULL, expires_at INTEGER NOT NULL, added_by TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL, strong INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
CREATE TABLE login_attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX login_attempts_key ON login_attempts (key, at);

CREATE TABLE pictures (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL);
CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE items (
  id TEXT PRIMARY KEY, category_id TEXT NOT NULL REFERENCES categories(id), name TEXT NOT NULL, name2 TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '', picture TEXT NOT NULL DEFAULT '',
  portions TEXT NOT NULL, groups TEXT NOT NULL DEFAULT '[]', station TEXT NOT NULL DEFAULT 'kitchen', available INTEGER NOT NULL DEFAULT 1, left INTEGER CHECK (left IS NULL OR left >= 0),
  tags TEXT NOT NULL DEFAULT '[]', sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE option_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, min INTEGER NOT NULL DEFAULT 0, max INTEGER NOT NULL DEFAULT 1, options TEXT NOT NULL);
CREATE TABLE offers (id TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 1, data TEXT NOT NULL);
CREATE TABLE dining_tables (id TEXT PRIMARY KEY, name TEXT NOT NULL, area TEXT NOT NULL, seats INTEGER NOT NULL DEFAULT 4, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);

CREATE TABLE customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL UNIQUE, address TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', birthday TEXT NOT NULL DEFAULT '',
  offers_ok INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL
);
CREATE TABLE customer_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE group_members (group_id TEXT NOT NULL REFERENCES customer_groups(id), customer_id TEXT NOT NULL REFERENCES customers(id), PRIMARY KEY (group_id, customer_id)) WITHOUT ROWID;

-- The last number given on each business day.
CREATE TABLE day_numbers (day TEXT PRIMARY KEY, last INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE orders (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, no TEXT NOT NULL, number TEXT NOT NULL UNIQUE, type TEXT NOT NULL CHECK (type IN ('dine','take','deliver')),
  table_id TEXT, table_name TEXT NOT NULL DEFAULT '', guests INTEGER NOT NULL DEFAULT 0, customer_id TEXT REFERENCES customers(id), customer_name TEXT NOT NULL DEFAULT '', customer_phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled')), rev INTEGER NOT NULL DEFAULT 1, token TEXT NOT NULL UNIQUE,
  subtotal INTEGER NOT NULL DEFAULT 0, offers TEXT NOT NULL DEFAULT '[]', offer_total INTEGER NOT NULL DEFAULT 0, manual TEXT NOT NULL DEFAULT 'null', manual_reason TEXT NOT NULL DEFAULT '', manual_total INTEGER NOT NULL DEFAULT 0,
  charges TEXT NOT NULL DEFAULT '[]', delivery_fee INTEGER NOT NULL DEFAULT 0, rounding INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, paid INTEGER NOT NULL DEFAULT 0, refunded INTEGER NOT NULL DEFAULT 0,
  opened_by TEXT NOT NULL, opened_by_id TEXT NOT NULL, opened_at INTEGER NOT NULL, bill_at INTEGER, closed_at INTEGER, closed_by TEXT NOT NULL DEFAULT '', cancel_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX orders_day ON orders (day);
CREATE INDEX orders_open ON orders (opened_at) WHERE status = 'open';
CREATE INDEX orders_customer ON orders (customer_id) WHERE customer_id IS NOT NULL;
CREATE TABLE order_lines (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), ticket_id TEXT NOT NULL, item_id TEXT NOT NULL, category_id TEXT NOT NULL, name TEXT NOT NULL, name2 TEXT NOT NULL DEFAULT '', portion TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL, cost INTEGER, extras TEXT NOT NULL DEFAULT '[]', qty INTEGER NOT NULL CHECK (qty > 0), note TEXT NOT NULL DEFAULT '', station TEXT NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0, cancel_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX order_lines_order ON order_lines (order_id);
CREATE TABLE tickets (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), seq INTEGER NOT NULL, station TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new','cooking','ready','served')), at INTEGER NOT NULL, ready_at INTEGER, by_name TEXT NOT NULL
);
CREATE INDEX tickets_order ON tickets (order_id);
CREATE INDEX tickets_active ON tickets (state) WHERE state <> 'served';
-- Tickets and bills that some device must print. Taking one is a single update, so nothing prints twice and nothing is lost.
CREATE TABLE print_jobs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, station TEXT NOT NULL, order_id TEXT NOT NULL REFERENCES orders(id), ticket_id TEXT NOT NULL DEFAULT '', extra TEXT NOT NULL DEFAULT '{}', at INTEGER NOT NULL, taken_at INTEGER, done INTEGER NOT NULL DEFAULT 0);
CREATE INDEX print_jobs_todo ON print_jobs (at) WHERE done = 0;

CREATE TABLE shifts (id TEXT PRIMARY KEY, opened_at INTEGER NOT NULL, opened_by TEXT NOT NULL, float INTEGER NOT NULL, closed_at INTEGER, closed_by TEXT NOT NULL DEFAULT '', counted INTEGER, expected INTEGER, note TEXT NOT NULL DEFAULT '');
CREATE UNIQUE INDEX one_open_shift ON shifts ((1)) WHERE closed_at IS NULL;
CREATE TABLE payments (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), day TEXT NOT NULL, shift_id TEXT REFERENCES shifts(id), at INTEGER NOT NULL, method TEXT NOT NULL, amount INTEGER NOT NULL, given INTEGER NOT NULL DEFAULT 0, by_name TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
CREATE INDEX payments_order ON payments (order_id);
CREATE INDEX payments_day ON payments (day);
CREATE INDEX payments_shift ON payments (shift_id);
CREATE TABLE cash_moves (id TEXT PRIMARY KEY, shift_id TEXT NOT NULL REFERENCES shifts(id), at INTEGER NOT NULL, amount INTEGER NOT NULL, reason TEXT NOT NULL, by_name TEXT NOT NULL);
CREATE INDEX cash_moves_shift ON cash_moves (shift_id);
CREATE TABLE expenses (id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, move_id TEXT, by_name TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX expenses_day ON expenses (day);

CREATE TABLE reservations (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, guests INTEGER NOT NULL, table_id TEXT, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'booked');
CREATE INDEX reservations_at ON reservations (at);

CREATE TABLE messages (id TEXT PRIMARY KEY, body TEXT NOT NULL, audience TEXT NOT NULL, how TEXT NOT NULL CHECK (how IN ('hand','auto')), template TEXT NOT NULL DEFAULT '', state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, by_name TEXT NOT NULL);
CREATE TABLE message_sends (id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES messages(id), customer_id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', error TEXT NOT NULL DEFAULT '', provider_id TEXT, at INTEGER);
CREATE INDEX message_sends_message ON message_sends (message_id, state);
CREATE INDEX message_sends_provider ON message_sends (provider_id) WHERE provider_id IS NOT NULL;

CREATE TABLE audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_name TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
