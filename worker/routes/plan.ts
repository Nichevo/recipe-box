import { Hono } from "hono";
import { addDays, cleanNote, combineShopping, isMeal, MEALS, scaledText, type Meal, type PlannedIngredient } from "../../shared/plan";
import type { ShoppingPart } from "../../shared/shopping";
import type { Env } from "../env";
import { kitchenFor, useItUp, whatCanIMake } from "../kitchen";
import { addToList } from "../shopping";

/** /api/plan: the weekly meal plan, its shopping list, and "what can I make?". */
export const plan = new Hono<{ Bindings: Env }>();

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const IN_KITCHEN = new Set(["have", "likely", "staple"]);

interface PlanEntry {
  id: string;
  day: string;
  meal: Meal;
  recipe_id: string | null; // null for a typed entry
  note: string | null;
  servings: number | null;
  title: string; // the recipe's title, or the typed note
  hero_photo_id: string | null;
  recipe_servings: number | null;
}

function range(c: { req: { query: (k: string) => string | undefined } }) {
  const from = c.req.query("from") ?? "";
  const days = Math.min(Math.max(Number(c.req.query("days") ?? 7) || 7, 1), 31);
  return DAY.test(from) ? { from, to: addDays(from, days - 1) } : null;
}

const MEAL_ORDER = `CASE m.meal ${MEALS.map((m, i) => `WHEN '${m}' THEN ${i}`).join(" ")} END`;

async function entries(db: D1Database, from: string, to: string) {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.day, m.meal, m.recipe_id, m.note, m.servings, coalesce(r.title, m.note) AS title, r.hero_photo_id,
              r.servings AS recipe_servings
       FROM meal_plan m LEFT JOIN recipes r ON r.id = m.recipe_id AND r.deleted_at IS NULL
       WHERE m.day BETWEEN ? AND ? AND (m.recipe_id IS NULL OR r.id IS NOT NULL)
       ORDER BY m.day, ${MEAL_ORDER}, m.created_at`
    )
    .bind(from, to)
    .all<PlanEntry>();
  return results;
}

/** GET /api/plan?from=YYYY-MM-DD&days=7 */
plan.get("/", async (c) => {
  const r = range(c);
  if (!r) return c.json({ error: "Expected from=YYYY-MM-DD" }, 400);
  return c.json(await entries(c.env.DB, r.from, r.to));
});

/** GET /api/plan/suggest: recipes ranked by how much is already in the kitchen. */
plan.get("/suggest", async (c) => c.json((await whatCanIMake(c.env.DB)).slice(0, 40)));

/** GET /api/plan/use-up: fresh food that should be used soon, and recipes that use it. */
plan.get("/use-up", async (c) => c.json(await useItUp(c.env.DB)));

/** The ingredients still needed for the planned meals. */
async function needed(db: D1Database, from: string, to: string) {
  const list = await entries(db, from, to);
  const kitchen = await kitchenFor(db, [...new Set(list.flatMap((e) => (e.recipe_id ? [e.recipe_id] : [])))]);
  const items: (PlannedIngredient & { plan_id: string; recipe_id: string })[] = [];
  for (const e of list) {
    if (!e.recipe_id) continue; // typed entries have nothing to buy
    const factor = e.servings && e.recipe_servings ? e.servings / e.recipe_servings : 1;
    for (const { row, k } of kitchen.get(e.recipe_id) ?? []) {
      if (!k.name || IN_KITCHEN.has(k.state)) continue;
      const label = k.grocery_item ?? k.name;
      items.push({
        key: label,
        label,
        metric_amount: row.metric_amount,
        metric_unit: row.metric_unit,
        quantity: row.quantity,
        unit: row.unit,
        original_text: row.original_text,
        factor,
        recipe: e.title,
        plan_id: e.id,
        recipe_id: e.recipe_id
      });
    }
  }
  return items;
}

/** GET /api/plan/shopping?from&days: what to buy for the planned meals (not yet added). */
plan.get("/shopping", async (c) => {
  const r = range(c);
  if (!r) return c.json({ error: "Expected from=YYYY-MM-DD" }, 400);
  return c.json(combineShopping(await needed(c.env.DB, r.from, r.to)));
});

/** POST /api/plan/shopping?from&days: add what's needed to the shopping list, on top of what's there. */
plan.post("/shopping", async (c) => {
  const r = range(c);
  if (!r) return c.json({ error: "Expected from=YYYY-MM-DD" }, 400);
  const lines = (await needed(c.env.DB, r.from, r.to)).map((i) => {
    const scale = (n: number | null) => (n === null ? null : n * i.factor);
    const part: ShoppingPart = {
      source: "plan", recipe_id: i.recipe_id, plan_id: i.plan_id, recipe: i.recipe, text: scaledText(i),
      quantity: scale(i.quantity), unit: i.unit, metric_amount: scale(i.metric_amount), metric_unit: i.metric_unit
    };
    return { name: i.label, parts: [part] };
  });
  return c.json(await addToList(c.env.DB, lines));
});

function readServings(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  return typeof v === "number" && v > 0 && v <= 100 ? v : undefined;
}

/** POST /api/plan { day, meal?, recipe_id, servings? } or { day, meal?, note } for a meal with no recipe. */
plan.post("/", async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  if (typeof body.day !== "string" || !DAY.test(body.day)) return c.json({ error: "Pick a day" }, 400);
  const meal = isMeal(body.meal) ? body.meal : "dinner";
  const id = crypto.randomUUID();
  if (body.recipe_id === undefined || body.recipe_id === null) {
    const note = cleanNote(body.note);
    if (!note) return c.json({ error: "Pick a recipe or type what's planned" }, 400);
    await c.env.DB.prepare("INSERT INTO meal_plan (id, day, meal, note) VALUES (?, ?, ?, ?)").bind(id, body.day, meal, note).run();
    return c.json({ id });
  }
  if (typeof body.recipe_id !== "string") return c.json({ error: "Pick a recipe" }, 400);
  const exists = await c.env.DB.prepare("SELECT id FROM recipes WHERE id = ? AND deleted_at IS NULL").bind(body.recipe_id).first();
  if (!exists) return c.json({ error: "Recipe not found" }, 404);
  await c.env.DB.prepare("INSERT INTO meal_plan (id, day, meal, recipe_id, servings) VALUES (?, ?, ?, ?, ?)")
    .bind(id, body.day, meal, body.recipe_id, readServings(body.servings) ?? null)
    .run();
  return c.json({ id });
});

/** PUT /api/plan/:id { day?, meal?, servings?, note? } (note only changes a typed entry) */
plan.put("/:id", async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const day = typeof body.day === "string" && DAY.test(body.day) ? body.day : null;
  const meal = isMeal(body.meal) ? body.meal : null;
  const servings = readServings(body.servings);
  const note = body.note === undefined ? null : cleanNote(body.note);
  if (body.note !== undefined && !note) return c.json({ error: "Type what's planned, or remove it" }, 400);
  const row = await c.env.DB.prepare(
    `UPDATE meal_plan SET day = coalesce(?, day), meal = coalesce(?, meal),
       servings = CASE WHEN ? THEN ? ELSE servings END,
       note = CASE WHEN recipe_id IS NULL THEN coalesce(?, note) ELSE note END
     WHERE id = ? RETURNING id`
  )
    .bind(day, meal, servings !== undefined ? 1 : 0, servings ?? null, note, c.req.param("id"))
    .first();
  return row ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});

/** DELETE /api/plan/:id */
plan.delete("/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM meal_plan WHERE id = ?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});
