-- Deleted recipes go to a bin first, and are removed for good after 30 days.
ALTER TABLE recipes ADD COLUMN deleted_at TEXT;

-- What a shopping list line is made of (JSON), so that adding a second recipe
-- adds its amount to the line instead of being skipped.
ALTER TABLE shopping_items ADD COLUMN parts TEXT;
