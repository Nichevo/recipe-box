import { tidyReasons } from "../../shared/tidy";
import { Hono } from "hono";
import type { Env } from "../env";
import { binRecipe, deleteForGood, KEEP_DAYS, restoreRecipe } from "../bin";
import { saveRecipe, validateRecipe, ValidationError } from "../recipe-save";

export const recipes = new Hono<{ Bindings: Env }>();

const FODMAP = ["low", "moderate", "high"] as const;

/** GET /api/recipes?q=&tag=Keto&tag=Low%20FODMAP&fodmap=low */
recipes.get("/", async (c) => {
  const q = c.req.query("q")?.trim();
  const tags = c.req.queries("tag") ?? [];
  const fodmap = c.req.query("fodmap");

  const where: string[] = ["r.status = 'published' AND r.deleted_at IS NULL"];
  const params: unknown[] = [];

  // Every word must be in the title or an ingredient, in any order. (Not LIKE:
  // D1 refuses patterns over 50 bytes, and % or _ would act as wildcards.)
  for (const word of (q ?? "").split(/\s+/).filter(Boolean).slice(0, 8)) {
    where.push(
      `(instr(lower(r.title), lower(?)) > 0 OR EXISTS (SELECT 1 FROM recipe_ingredients ri WHERE ri.recipe_id = r.id AND instr(lower(ri.original_text), lower(?)) > 0))`
    );
    params.push(word, word);
  }
  for (const tag of tags) {
    where.push(
      "EXISTS (SELECT 1 FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE rt.recipe_id = r.id AND t.name = ? COLLATE NOCASE)"
    );
    params.push(tag);
  }
  const maxCarbs = Number(c.req.query("max_net_carbs"));
  if (c.req.query("max_net_carbs") && Number.isFinite(maxCarbs)) {
    where.push("json_extract(r.nutrition, '$.net_carbs_g') <= ?");
    params.push(maxCarbs);
  }
  if (fodmap && (FODMAP as readonly string[]).includes(fodmap)) {
    // "low" shows low only; "moderate" shows low + moderate.
    const allowed = FODMAP.slice(0, FODMAP.indexOf(fodmap as (typeof FODMAP)[number]) + 1);
    where.push(`r.fodmap_rating IN (${allowed.map(() => "?").join(",")})`);
    params.push(...allowed);
  }

  const sql = `
    SELECT r.id, r.title, r.summary, r.prep_minutes, r.cook_minutes, r.fodmap_rating,
           r.hero_photo_id, r.source_name, r.starred_at, r.rating, json_extract(r.nutrition, '$.net_carbs_g') AS net_carbs,
           (SELECT MAX(cooked_on) FROM cook_log l WHERE l.recipe_id = r.id) AS last_cooked,
           (SELECT json_group_array(t.name) FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id
             WHERE rt.recipe_id = r.id) AS tags
    FROM recipes r
    WHERE ${where.join(" AND ")}
    ORDER BY r.title COLLATE NOCASE
    LIMIT 500`;
  const { results } = await c.env.DB.prepare(sql).bind(...params).all<Record<string, unknown>>();
  return c.json(
    results.map((r) => ({ ...r, tags: JSON.parse((r.tags as string | null) ?? "[]") }))
  );
});

/** GET /api/recipes/needs-tidy: recipes whose import left clutter or gaps, with why. */
recipes.get("/needs-tidy", async (c) => {
  const db = c.env.DB;
  const [r, ings, counts] = await db.batch([
    db.prepare("SELECT id, title, notes, source_url FROM recipes WHERE status = 'published' AND deleted_at IS NULL ORDER BY title COLLATE NOCASE"),
    db.prepare("SELECT recipe_id, original_text, quantity FROM recipe_ingredients"),
    db.prepare(
      `SELECT r.id, (SELECT COUNT(*) FROM steps s WHERE s.recipe_id = r.id) AS steps,
              (SELECT COUNT(*) FROM photos p WHERE p.recipe_id = r.id) AS photos FROM recipes r`
    )
  ]);
  const byRecipe = new Map<string, { original_text: string; quantity: number | null }[]>();
  for (const i of (ings?.results ?? []) as { recipe_id: string; original_text: string; quantity: number | null }[]) {
    byRecipe.set(i.recipe_id, [...(byRecipe.get(i.recipe_id) ?? []), i]);
  }
  const n = new Map(((counts?.results ?? []) as { id: string; steps: number; photos: number }[]).map((x) => [x.id, x]));
  const out = [];
  for (const rec of (r?.results ?? []) as { id: string; title: string; notes: string | null; source_url: string | null }[]) {
    const ingredients = byRecipe.get(rec.id) ?? [];
    const k = n.get(rec.id) ?? { steps: 0, photos: 0 };
    const reasons = tidyReasons({ notes: rec.notes, ingredients, steps: k.steps, photos: k.photos });
    if (reasons.length) out.push({ id: rec.id, title: rec.title, reasons, source_url: rec.source_url, ingredients: ingredients.length, steps: k.steps, photos: k.photos });
  }
  return c.json(out);
});

/** GET /api/recipes/without-nutrition: recipes with ingredients but no nutrition yet. */
recipes.get("/without-nutrition", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, title FROM recipes r WHERE status = 'published' AND deleted_at IS NULL AND nutrition IS NULL
       AND EXISTS (SELECT 1 FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) ORDER BY title COLLATE NOCASE`
  ).all<{ id: string; title: string }>();
  return c.json(results);
});

/** GET /api/recipes/import-keys: keys of recipes already imported, so the importer can skip them. */
recipes.get("/import-keys", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT import_key FROM recipes WHERE import_key IS NOT NULL AND deleted_at IS NULL").all<{
    import_key: string;
  }>();
  return c.json(results.map((r) => r.import_key));
});

/** GET /api/recipes/bin: deleted recipes, latest first, with when each goes for good. */
recipes.get("/bin", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, title, hero_photo_id, deleted_at, strftime('%Y-%m-%dT%H:%M:%fZ', deleted_at, '+${KEEP_DAYS} days') AS gone_at
     FROM recipes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
  ).all();
  return c.json(results);
});

/** GET /api/recipes/:id with ingredients, steps, tags and photos. */
recipes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const db = c.env.DB;
  const recipe = await db.prepare("SELECT * FROM recipes WHERE id = ?").bind(id).first();
  if (!recipe) return c.json({ error: "Not found" }, 404);

  const [ingredients, steps, tags, photos, log] = await db.batch([
    db
      .prepare(
        `SELECT ri.*, i.name AS item_name, i.fodmap_rating AS item_fodmap,
           i.fodmap_fructans, i.fodmap_gos, i.fodmap_lactose, i.fodmap_fructose, i.fodmap_polyols,
           i.fodmap_safe_serving AS item_fodmap_serving, i.fodmap_swap AS item_fodmap_swap
         FROM recipe_ingredients ri LEFT JOIN items i ON i.id = ri.item_id
         WHERE ri.recipe_id = ? ORDER BY ri.position`
      )
      .bind(id),
    db.prepare("SELECT * FROM steps WHERE recipe_id = ? ORDER BY position").bind(id),
    db
      .prepare(
        "SELECT t.name, t.kind FROM recipe_tags rt JOIN tags t ON t.id = rt.tag_id WHERE rt.recipe_id = ?"
      )
      .bind(id),
    db.prepare("SELECT id, kind, step_id, width, height FROM photos WHERE recipe_id = ?").bind(id),
    db.prepare("SELECT id, cooked_on, rating, note FROM cook_log WHERE recipe_id = ? ORDER BY cooked_on DESC, created_at DESC").bind(id)
  ]);

  return c.json({
    ...recipe,
    nutrition: typeof recipe.nutrition === "string" ? JSON.parse(recipe.nutrition) : null,
    ingredients: ingredients?.results ?? [],
    steps: steps?.results ?? [],
    tags: tags?.results ?? [],
    photos: photos?.results ?? [],
    log: log?.results ?? []
  });
});

async function readRecipe(c: { req: { json: () => Promise<unknown> } }) {
  const body = await c.req.json().catch(() => null);
  return validateRecipe(body);
}

/** POST /api/recipes: create a recipe. */
recipes.post("/", async (c) => {
  try {
    const input = await readRecipe(c);
    if (input.import_key) {
      const existing = await c.env.DB.prepare("SELECT id FROM recipes WHERE import_key = ?")
        .bind(input.import_key)
        .first<{ id: string }>();
      if (existing) {
        // Imported before and since deleted: importing it again brings it back.
        await restoreRecipe(c.env.DB, existing.id);
        return c.json({ id: existing.id, existing: true });
      }
    }
    const id = crypto.randomUUID();
    await saveRecipe(c.env.DB, id, input, true);
    return c.json({ id }, 201);
  } catch (e) {
    if (e instanceof ValidationError) return c.json({ error: e.message }, 400);
    throw e;
  }
});

/**
 * PUT /api/recipes/:id: replace a recipe's contents. With base_updated_at (the
 * version that was edited), refuses with 409 if someone has saved it since.
 */
recipes.put("/:id", async (c) => {
  const id = c.req.param("id");
  const saved = await c.env.DB.prepare("SELECT updated_at, deleted_at FROM recipes WHERE id = ?").bind(id).first<{ updated_at: string; deleted_at: string | null }>();
  if (!saved) return c.json({ error: "Not found" }, 404);
  if (saved.deleted_at) return c.json({ error: "This recipe is in the bin. Restore it first." }, 409);
  try {
    const body = await c.req.json<{ base_updated_at?: unknown }>().catch(() => null);
    const input = validateRecipe(body);
    if (typeof body?.base_updated_at === "string" && body.base_updated_at !== saved.updated_at) {
      return c.json({ error: "Someone else has changed this recipe since you opened it.", conflict: true }, 409);
    }
    await saveRecipe(c.env.DB, id, input, false);
    return c.json({ id });
  } catch (e) {
    if (e instanceof ValidationError) return c.json({ error: e.message }, 400);
    throw e;
  }
});

/** PUT /api/recipes/:id/star { starred }: mark or unmark a recipe to make soon. */
recipes.put("/:id/star", async (c) => {
  const body = await c.req.json<{ starred?: unknown }>().catch(() => ({}) as { starred?: unknown });
  const starred = body.starred === true;
  const res = await c.env.DB.prepare(
    `UPDATE recipes SET starred_at = ${starred ? "strftime('%Y-%m-%dT%H:%M:%fZ','now')" : "NULL"} WHERE id = ?`
  )
    .bind(c.req.param("id"))
    .run();
  if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true, starred });
});

/** DELETE /api/recipes/:id: put a recipe in the bin. */
recipes.delete("/:id", async (c) => {
  await binRecipe(c.env.DB, c.req.param("id"));
  return c.json({ ok: true });
});

/** POST /api/recipes/:id/restore: take it back out of the bin. */
recipes.post("/:id/restore", async (c) => {
  const ok = await restoreRecipe(c.env.DB, c.req.param("id"));
  return ok ? c.json({ ok: true }) : c.json({ error: "It isn't in the bin any more." }, 404);
});

/** DELETE /api/recipes/:id/forever: remove a recipe that's in the bin, and its photos. */
recipes.delete("/:id/forever", async (c) => {
  await deleteForGood(c.env, [c.req.param("id")]);
  return c.json({ ok: true });
});

/** The recipe's rating is the average of its cook log ratings (rounded), or null. */
async function refreshRating(db: D1Database, recipeId: string) {
  await db
    .prepare("UPDATE recipes SET rating = (SELECT CAST(ROUND(AVG(rating)) AS INTEGER) FROM cook_log WHERE recipe_id = ? AND rating IS NOT NULL) WHERE id = ?")
    .bind(recipeId, recipeId)
    .run();
}

/** POST /api/recipes/:id/log { cooked_on?, rating?, note? }: "I made this". */
recipes.post("/:id/log", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const day = typeof body.cooked_on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.cooked_on) ? body.cooked_on : new Date().toISOString().slice(0, 10);
  const rating = typeof body.rating === "number" && Number.isInteger(body.rating) && body.rating >= 1 && body.rating <= 5 ? body.rating : null;
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 2000) : null;
  const exists = await c.env.DB.prepare("SELECT id FROM recipes WHERE id = ?").bind(id).first();
  if (!exists) return c.json({ error: "Not found" }, 404);
  const logId = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO cook_log (id, recipe_id, cooked_on, rating, note) VALUES (?, ?, ?, ?, ?)").bind(logId, id, day, rating, note).run();
  await refreshRating(c.env.DB, id);
  return c.json({ id: logId });
});

/** DELETE /api/recipes/:id/log/:logId */
recipes.delete("/:id/log/:logId", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM cook_log WHERE id = ? AND recipe_id = ?").bind(c.req.param("logId"), id).run();
  await refreshRating(c.env.DB, id);
  return c.json({ ok: true });
});
