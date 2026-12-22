import { describe, expect, it } from "vitest";
import type { Env } from "../worker/env";
import { reparseIngredients } from "../worker/reparse";
import { recipes } from "../worker/routes/recipes";
import { fakeD1 } from "./fake-d1";

const save = (env: Env, body: unknown) =>
  recipes.request("/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, env);

describe("recipes", () => {
  it("searches for every word, in any order, however long", async () => {
    const { d1 } = fakeD1();
    const env = { DB: d1 } as Env;
    await save(env, { title: "Lemon roast chicken", ingredients_text: "1 chicken\n2 sprigs thyme" });
    await save(env, { title: "Beef stew", ingredients_text: "1 kg beef" });
    const find = async (q: string) =>
      ((await (await recipes.request(`/?q=${encodeURIComponent(q)}`, {}, env)).json()) as { title: string }[]).map((r) => r.title);
    expect(await find("chicken lemon")).toEqual(["Lemon roast chicken"]);
    expect(await find("LEMON thyme")).toEqual(["Lemon roast chicken"]);
    expect(await find("%")).toEqual([]);
    expect(await find("x".repeat(80))).toEqual([]);
  });

  it("saves a long recipe within D1's free limit of 50 queries", async () => {
    const { sqlite, count, d1 } = fakeD1();
    const lines = Array.from({ length: 70 }, (_, i) => `${i + 1} g ingredient ${String.fromCharCode(97 + (i % 26))}${i}`);
    const res = await save({ DB: d1 } as Env, { title: "Everything", ingredients_text: [...lines, lines[0]].join("\n") });
    expect(res.status).toBe(201);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM recipe_ingredients WHERE item_id IS NOT NULL").get()).toEqual({ n: 71 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM items").get()).toEqual({ n: 70 });
    expect(count.queries).toBeLessThan(20);
  });

  it("finds ingredients by name or alias", async () => {
    const { sqlite, d1 } = fakeD1();
    sqlite.exec("INSERT INTO items (id, name) VALUES ('i1', 'coriander'); INSERT INTO item_aliases (alias, item_id) VALUES ('cilantro', 'i1')");
    await save({ DB: d1 } as Env, { title: "Salsa", ingredients_text: "1 bunch Cilantro\n1 tsp Coriander" });
    expect(sqlite.prepare("SELECT DISTINCT item_id FROM recipe_ingredients").all()).toEqual([{ item_id: "i1" }]);
  });
});

describe("re-reading saved ingredients", () => {
  it("corrects fractions read wrongly before, once, leaving the text alone", async () => {
    const { sqlite, d1 } = fakeD1();
    sqlite.exec(`
      INSERT INTO recipes (id, title) VALUES ('r1', 'Cake');
      INSERT INTO items (id, name) VALUES ('bad', '/2 cup milk'), ('eggs', 'eggs');
      INSERT INTO recipe_ingredients (id, recipe_id, position, original_text, quantity, item_id) VALUES
        ('a', 'r1', 0, '1/2 cup milk', 1, 'bad'), ('b', 'r1', 1, '2 eggs', 2, 'eggs')`);
    expect(await reparseIngredients(d1)).toBe(1);
    expect(
      sqlite.prepare("SELECT ri.original_text, ri.quantity, ri.unit, ri.metric_amount, i.name FROM recipe_ingredients ri JOIN items i ON i.id = ri.item_id ORDER BY position").all()
    ).toEqual([
      { original_text: "1/2 cup milk", quantity: 0.5, unit: "cup", metric_amount: 125, name: "milk" },
      { original_text: "2 eggs", quantity: 2, unit: null, metric_amount: null, name: "eggs" }
    ]);
    // Milk is in the built-in guide, so the recipe now gets a FODMAP rating.
    expect(sqlite.prepare("SELECT fodmap_rating FROM recipes").get()).not.toEqual({ fodmap_rating: null });
    expect(await reparseIngredients(d1)).toBe(0);
  });
});
