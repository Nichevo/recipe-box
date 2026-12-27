import { describe, expect, it } from "vitest";
import { addDays, combineShopping, weekStart, type PlannedIngredient } from "../shared/plan";

const ing = (p: Partial<PlannedIngredient>): PlannedIngredient => ({
  key: "x", label: "x", metric_amount: null, metric_unit: null, quantity: null, unit: null, original_text: "x", factor: 1, recipe: "A", ...p
});

describe("combineShopping", () => {
  it("adds up weights across meals, with scaling", () => {
    const lines = combineShopping([
      ing({ key: "Chicken", label: "chicken thighs", metric_amount: 600, metric_unit: "g", recipe: "A" }),
      ing({ key: "chicken", label: "chicken breast", metric_amount: 500, metric_unit: "g", factor: 1.5, recipe: "B" })
    ]);
    expect(lines).toEqual([{ key: "chicken", text: "chicken thighs (1.4 kg)", recipes: ["A", "B"] }]);
  });
  it("shows halves properly and scales odd units", () => {
    expect(combineShopping([ing({ key: "onion", label: "onion", quantity: 0.5 })])[0]!.text).toBe("onion (½)");
    expect(combineShopping([ing({ key: "tomatoes", label: "tomatoes", quantity: 2, unit: "can", original_text: "2 cans tomatoes", factor: 2 })])[0]!.text).toBe("4 cans tomatoes");
  });
  it("adds counts and keeps odd units as written", () => {
    expect(combineShopping([ing({ key: "eggs", label: "eggs", quantity: 2 }), ing({ key: "eggs", label: "eggs", quantity: 3, factor: 0.5 })])[0]!.text).toBe("eggs (3½)");
    expect(combineShopping([ing({ key: "garlic", label: "garlic", quantity: 2, unit: "clove", original_text: "2 cloves garlic" })])[0]!.text).toBe("2 cloves garlic");
  });
});

describe("weeks", () => {
  it("finds Monday and adds days", () => {
    expect(weekStart("2026-11-23")).toBe("2026-11-23");
    expect(weekStart("2026-11-29")).toBe("2026-11-23");
    expect(addDays("2026-11-30", 2)).toBe("2026-12-02");
  });
});

describe("plan entries with meals and typed notes", async () => {
  const { plan } = await import("../worker/routes/plan");
  const { fakeD1 } = await import("./fake-d1");
  const setup = () => {
    const f = fakeD1();
    f.sqlite.exec("INSERT INTO recipes (id, title, servings) VALUES ('r1', 'Soup', 4)");
    f.sqlite.exec("INSERT INTO items (id, name) VALUES ('onion', 'onion'); INSERT INTO recipe_ingredients (id, recipe_id, position, original_text, item_id, quantity) VALUES ('i1', 'r1', 0, '2 onions', 'onion', 2)");
    const env = { DB: f.d1 } as never;
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await plan.request(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }, env);
      return { status: res.status, body: (await res.json()) as any };
    };
    return { call };
  };

  it("keeps typed meals and recipes in meal order, and only shops for recipes", async () => {
    const { call } = setup();
    expect((await call("POST", "/", { day: "2026-12-28", meal: "dinner", recipe_id: "r1" })).status).toBe(200);
    expect((await call("POST", "/", { day: "2026-12-28", meal: "breakfast", note: "  Fruit \n" })).status).toBe(200);
    expect((await call("POST", "/", { day: "2026-12-29", note: "Out to dinner" })).status).toBe(200);
    const week = (await call("GET", "/?from=2026-12-28&days=7")).body;
    expect(week.map((e: any) => [e.day, e.meal, e.title, e.recipe_id])).toEqual([
      ["2026-12-28", "breakfast", "Fruit", null],
      ["2026-12-28", "dinner", "Soup", "r1"],
      ["2026-12-29", "dinner", "Out to dinner", null]
    ]);
    const shop = (await call("GET", "/shopping?from=2026-12-28&days=7")).body;
    expect(shop.flatMap((l: any) => l.recipes)).toEqual(["Soup"]);
  });

  it("needs a recipe or some words, and lets a typed meal be reworded and moved", async () => {
    const { call } = setup();
    expect((await call("POST", "/", { day: "2026-12-28", note: "   " })).status).toBe(400);
    const id = (await call("POST", "/", { day: "2026-12-28", meal: "lunch", note: "Leftovers" })).body.id;
    expect((await call("PUT", `/${id}`, { note: "Leftover soup", meal: "snack", day: "2026-12-30" })).status).toBe(200);
    expect((await call("PUT", `/${id}`, { note: "" })).status).toBe(400);
    const [e] = (await call("GET", "/?from=2026-12-28&days=7")).body;
    expect([e.day, e.meal, e.title]).toEqual(["2026-12-30", "snack", "Leftover soup"]);
  });
});
