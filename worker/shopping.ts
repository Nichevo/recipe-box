import { itemKey } from "../shared/grocery";
import { aisleFor, lineText, mergeParts, partFromText, type ShoppingPart } from "../shared/shopping";

interface Row {
  id: string;
  text: string;
  name: string | null;
  done: number;
  recipe_id: string | null;
  recipe_title: string | null;
  parts: string | null;
}

/** What a line is made of. Lines from before amounts were kept count as one part, as written. */
function partsOf(r: Row): ShoppingPart[] {
  if (r.parts) return JSON.parse(r.parts) as ShoppingPart[];
  return [partFromText(r.text, { source: r.recipe_id ? "recipe" : "manual", recipe_id: r.recipe_id, recipe: r.recipe_title })];
}

/** The list, with the aisle each thing is in and the recipes it's for. */
export async function shoppingList(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.text, s.name, s.done, s.recipe_id, s.parts, r.title AS recipe_title,
         (SELECT p.category FROM purchases p WHERE p.item = s.name ORDER BY p.date DESC LIMIT 1) AS category
       FROM shopping_items s LEFT JOIN recipes r ON r.id = s.recipe_id ORDER BY s.done, s.created_at`
    )
    .all<Row & { category: string | null }>();
  return results.map((r) => ({
    id: r.id,
    text: r.text,
    name: r.name,
    done: r.done,
    aisle: aisleFor(r.name ?? r.text, r.category),
    recipes: [...new Set(partsOf(r).flatMap((p) => (p.recipe ? [p.recipe] : [])))]
  }));
}

/**
 * Put things on the list. Something already there (and not ticked off) has the
 * amount added to its line. `added` counts new lines, `updated` changed ones.
 */
export async function addToList(db: D1Database, lines: { name: string; parts: ShoppingPart[] }[]) {
  // The same ingredient twice in one go ("butter" for the base and the icing) is one line.
  const wanted = new Map<string, { name: string; parts: ShoppingPart[] }>();
  for (const l of lines) {
    const w = wanted.get(itemKey(l.name));
    if (w) w.parts.push(...l.parts);
    else wanted.set(itemKey(l.name), { name: l.name, parts: [...l.parts] });
  }
  const { results } = await db
    .prepare(
      `SELECT s.id, s.text, s.name, s.done, s.recipe_id, s.parts, r.title AS recipe_title
       FROM shopping_items s LEFT JOIN recipes r ON r.id = s.recipe_id WHERE s.done = 0 ORDER BY s.created_at`
    )
    .all<Row>();
  const open = new Map<string, Row>();
  for (const r of results) {
    const key = itemKey(r.name ?? r.text);
    if (!open.has(key)) open.set(key, r);
  }

  const stmts: D1PreparedStatement[] = [];
  let added = 0;
  let updated = 0;
  for (const [key, { name, parts }] of wanted) {
    const row = open.get(key);
    if (!row) {
      const first = mergeParts(name, [], parts);
      stmts.push(
        db
          .prepare("INSERT INTO shopping_items (id, text, name, recipe_id, parts) VALUES (?, ?, ?, ?, ?)")
          .bind(crypto.randomUUID(), lineText(name, first), name, parts.find((p) => p.recipe_id)?.recipe_id ?? null, JSON.stringify(first))
      );
      added++;
      continue;
    }
    const before = partsOf(row);
    const after = mergeParts(name, before, parts);
    const text = lineText(row.name ?? name, after);
    if (JSON.stringify(after) === JSON.stringify(before)) continue;
    stmts.push(db.prepare("UPDATE shopping_items SET text = ?, parts = ? WHERE id = ?").bind(text, JSON.stringify(after), row.id));
    if (text !== row.text) updated++;
  }
  if (stmts.length) await db.batch(stmts);
  return { added, updated };
}
