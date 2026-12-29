-- Takeaway orders that somebody else brings, such as PickMe, with a delivery charge on the same bill.
ALTER TABLE orders ADD COLUMN via TEXT NOT NULL DEFAULT '';
