-- Meal plan: a meal slot (breakfast, lunch, dinner, snack) for each entry, and typed entries with no recipe
-- ("Out to dinner", "Fruit"). SQLite can't drop NOT NULL in place, so the table is rebuilt.
CREATE TABLE meal_plan_new (
  id         TEXT PRIMARY KEY,
  day        TEXT NOT NULL,                       -- YYYY-MM-DD
  meal       TEXT NOT NULL DEFAULT 'dinner'
             CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
  recipe_id  TEXT REFERENCES recipes(id) ON DELETE CASCADE,
  note       TEXT,                                -- what's planned, when there is no recipe
  servings   REAL,                                -- null = as the recipe says
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (recipe_id IS NOT NULL OR note IS NOT NULL)
);
INSERT INTO meal_plan_new (id, day, recipe_id, servings, created_at)
  SELECT id, day, recipe_id, servings, created_at FROM meal_plan;
DROP TABLE meal_plan;
ALTER TABLE meal_plan_new RENAME TO meal_plan;
CREATE INDEX idx_meal_plan_day ON meal_plan(day);
