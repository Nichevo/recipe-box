import { parseIngredient } from "../shared/ingredients";
import { refreshRecipeRatings } from "./fodmap";
import { matchItems } from "./grocery-sync";
import { resolveItems } from "./recipe-save";

/** Raise this when parseIngredient starts reading lines differently. */
const PARSER_VERSION = "2"; // 2: "1/2 cup" and "1 ½ cups" were read as 1
const KEY = "ingredients.parser_version";

interface Row {
  id: string;
  original_text: string;
  quantity: number | null;
  quantity_max: number | null;
  unit: string | null;
  metric_amount: number | null;
  metric_unit: string | null;
  preparation: string | null;
  item_id: string | null;
  item_name: string | null;
}

const near = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 0.005);

/**
 * Read saved ingredient lines again after the parser has been improved, and
 * correct the amounts and names worked out from them. The text of each line is
 * never touched. Runs once per parser version; returns how many lines changed.
 */
export async function reparseIngredients(db: D1Database): Promise<number> {
  const done = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(KEY).first<{ value: string }>();
  if (done?.value === PARSER_VERSION) return 0;

  const { results } = await db
    .prepare(
      `SELECT ri.id, ri.original_text, ri.quantity, ri.quantity_max, ri.unit, ri.metric_amount, ri.metric_unit, ri.preparation, ri.item_id, i.name AS item_name
       FROM recipe_ingredients ri LEFT JOIN items i ON i.id = ri.item_id`
    )
    .all<Row>();
  const changed = results.flatMap((r) => {
    const p = parseIngredient(r.original_text);
    const same =
      near(p.quantity, r.quantity) && near(p.quantityMax, r.quantity_max) && p.unit === r.unit && near(p.metricAmount, r.metric_amount) &&
      p.metricUnit === r.metric_unit && p.preparation === r.preparation && p.name.toLowerCase() === r.item_name?.toLowerCase();
    return same ? [] : [{ r, p }];
  });
  const items = await resolveItems(db, changed.flatMap(({ p }) => (p.name ? [p.name] : [])));
  const stmts = changed.map(({ r, p }) =>
    db
      .prepare(
        `UPDATE recipe_ingredients SET quantity = ?, quantity_max = ?, unit = ?, metric_amount = ?, metric_unit = ?, preparation = ?, item_id = ? WHERE id = ?`
      )
      .bind(p.quantity, p.quantityMax, p.unit, p.metricAmount, p.metricUnit, p.preparation, items.get(p.name.toLowerCase())?.id ?? r.item_id, r.id)
  );
  for (let i = 0; i < stmts.length; i += 200) await db.batch(stmts.slice(i, i + 200));
  const created = [...items.values()].filter((i) => i.isNew).map((i) => i.id);
  if (created.length) await matchItems(db, created);
  if (stmts.length) await refreshRecipeRatings(db);
  await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(KEY, PARSER_VERSION).run();
  return stmts.length;
}
