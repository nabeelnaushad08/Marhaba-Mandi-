-- Correcting bills that were already closed.
ALTER TABLE orders ADD COLUMN fixed INTEGER NOT NULL DEFAULT 0; -- how many times it was opened again
ALTER TABLE orders ADD COLUMN was INTEGER; -- the total before the latest correction
ALTER TABLE orders ADD COLUMN let_go INTEGER NOT NULL DEFAULT 0; -- money given back as a kindness, which the customer does not owe again
UPDATE orders SET let_go = refunded WHERE status = 'paid';
ALTER TABLE audit ADD COLUMN order_id TEXT;
CREATE INDEX audit_order ON audit (order_id) WHERE order_id IS NOT NULL;
