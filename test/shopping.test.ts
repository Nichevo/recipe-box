import { describe, expect, it } from "vitest";
import { aisleFor, lineText, mergeParts, partFromText, type ShoppingPart } from "../shared/shopping";
import type { Env } from "../worker/env";
import { shopping } from "../worker/routes/kitchen";
import { plan } from "../worker/routes/plan";
import { fakeD1 } from "./fake-d1";

const from = (id: string, text: string): ShoppingPart => partFromText(text, { source: "recipe", recipe_id: id, recipe: id });
const planned = (planId: string, id: string, text: string): ShoppingPart => partFromText(text, { source: "plan", plan_id: planId, recipe_id: id, recipe: id });
const typed = (text: string): ShoppingPart => partFromText(text, { source: "manual", recipe_id: null, recipe: null });

describe("adding amounts on a shopping line", () => {
  it("adds up weights and counts from different recipes", () => {
    expect(lineText("butter", mergeParts("butter", [from("a", "100 g butter")], [from("b", "50 g butter")]))).toBe("butter (150 g)");
    expect(lineText("eggs", mergeParts("eggs", [from("a", "2 eggs")], [from("b", "3 eggs")]))).toBe("eggs (5)");
  });
  it("keeps a single amount as written", () => {
    expect(lineText("tomatoes", [from("a", "2 cans tomatoes, drained")])).toBe("2 cans tomatoes, drained");
  });
  it("doesn't count the same recipe or meal twice", () => {
    const once = [from("a", "100 g butter")];
    expect(mergeParts("butter", once, [from("a", "100 g butter")])).toEqual(once);
    expect(mergeParts("butter", once, [from("a", "200 g butter")]).map((p) => p.text)).toEqual(["200 g butter"]);
    const meal = mergeParts("butter", once, [planned("m1", "a", "100 g butter")]);
    expect(meal.map((p) => p.source)).toEqual(["plan"]);
    expect(mergeParts("butter", meal, once)).toEqual(meal);
    // Planned twice in the week really is twice the butter.
    expect(lineText("butter", mergeParts("butter", meal, [planned("m2", "a", "100 g butter")]))).toBe("butter (200 g)");
  });
  it("lets a typed name stand aside once there's an amount", () => {
    expect(lineText("butter", mergeParts("butter", [typed("Butter")], [from("a", "100 g butter")]))).toBe("100 g butter");
    expect(mergeParts("butter", [from("a", "100 g butter")], [typed("butter")])).toHaveLength(1);
    expect(lineText("butter", mergeParts("butter", [from("a", "100 g butter")], [typed("500 g butter")]))).toBe("butter (600 g)");
  });
});

describe("aisles", () => {
  it.each([
    ["coconut milk", "Pantry"], ["milk", "Dairy & eggs"], ["chicken stock", "Pantry"], ["chicken thighs", "Meat & fish"],
    ["peanut butter", "Pantry"], ["butter", "Dairy & eggs"], ["garlic powder", "Herbs & spices"], ["garlic", "Fruit & veg"],
    ["black pepper", "Herbs & spices"], ["red pepper", "Fruit & veg"], ["frozen peas", "Frozen"], ["frozen green beans", "Frozen"], ["green beans", "Fruit & veg"],
    ["black beans", "Pantry"], ["fresh coriander", "Fruit & veg"], ["ground coriander", "Herbs & spices"], ["eggplant", "Fruit & veg"],
    ["eggs", "Dairy & eggs"], ["tomato paste", "Pantry"], ["cherry tomatoes", "Fruit & veg"], ["coconut flour", "Baking"],
    ["buttermilk", "Dairy & eggs"], ["butternut squash", "Fruit & veg"], ["dish soap", "Household"], ["sweet potato", "Fruit & veg"],
    ["bean sprouts", "Fruit & veg"], ["cream cheese", "Dairy & eggs"], ["cream of tartar", "Baking"], ["egg noodles", "Pantry"],
    ["fresh basil", "Fruit & veg"], ["fish sauce", "Pantry"], ["ginger beer", "Drinks"], ["rice paper", "Pantry"], ["lemon juice", "Fruit & veg"],
    ["spring onions", "Fruit & veg"], ["mint", "Fruit & veg"], ["chilli flakes", "Herbs & spices"], ["salted butter", "Dairy & eggs"],
    ["dark chocolate", "Snacks"], ["orange juice", "Drinks"], ["chicken sausages", "Meat & fish"], ["cooking oil spray", "Pantry"]
  ])("%s is in %s", (name, aisle) => expect(aisleFor(name)).toBe(aisle));
  it("falls back to the grocery sheet's category", () => {
    expect(aisleFor("Broccomole", "Veg")).toBe("Fruit & veg");
    expect(aisleFor("Mystery thing")).toBe("Other");
  });
});

describe("the shopping list", () => {
  const setup = () => {
    const f = fakeD1();
    f.sqlite.exec(`
      INSERT INTO recipes (id, title, servings) VALUES ('cake', 'Cake', 4), ('pie', 'Pie', 4);
      INSERT INTO items (id, name) VALUES ('b', 'butter');
      INSERT INTO recipe_ingredients (id, recipe_id, position, original_text, quantity, unit, metric_amount, metric_unit, item_id)
        VALUES ('i1', 'pie', 0, '80 g butter', 80, 'g', 80, 'g', 'b');
      INSERT INTO meal_plan (id, day, recipe_id, servings) VALUES ('m1', '2026-12-21', 'pie', 8)`);
    const env = { DB: f.d1 } as Env;
    const add = async (items: unknown[]) =>
      (await shopping.request("/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) }, env)).json();
    const list = async () => (await (await shopping.request("/", {}, env)).json()) as { id: string; text: string; aisle: string; recipes: string[] }[];
    return { ...f, env, add, list };
  };

  it("adds the second recipe's amount, and the plan's, to the same line", async () => {
    const { env, add, list } = setup();
    expect(await add([{ text: "100 g butter", name: "butter", recipe_id: "cake" }])).toEqual({ added: 1, updated: 0 });
    // Pie for 8 instead of 4 needs 160 g.
    const week = async () => (await plan.request("/shopping?from=2026-12-21&days=7", { method: "POST" }, env)).json();
    expect(await week()).toEqual({ added: 0, updated: 1 });
    expect(await week()).toEqual({ added: 0, updated: 0 });
    expect(await add([{ text: "80 g butter", name: "butter", recipe_id: "pie" }])).toEqual({ added: 0, updated: 0 });
    expect(await list()).toMatchObject([{ text: "butter (260 g)", aisle: "Dairy & eggs", recipes: ["Cake", "Pie"] }]);
    expect(await add([{ text: "500 g butter" }])).toEqual({ added: 0, updated: 1 });
    expect((await list())[0]!.text).toBe("butter (760 g)");
  });

  it("knows one egg from two recipes' worth of eggs", async () => {
    const { add, list } = setup();
    await add([{ text: "2 eggs", name: "eggs", recipe_id: "cake" }]);
    expect(await add([{ text: "1 egg", name: "egg", recipe_id: "pie" }])).toEqual({ added: 0, updated: 1 });
    expect((await list()).map((l) => l.text)).toEqual(["eggs (3)"]);
  });

  it("starts a new line once the old one is ticked off, and copes with lines from before", async () => {
    const { sqlite, add, list } = setup();
    sqlite.exec("INSERT INTO shopping_items (id, text, name, recipe_id) VALUES ('old', '100 g butter', 'butter', 'cake')");
    expect(await add([{ text: "50 g butter", name: "butter", recipe_id: "pie" }])).toEqual({ added: 0, updated: 1 });
    expect((await list())[0]!.text).toBe("butter (150 g)");
    sqlite.exec("UPDATE shopping_items SET done = 1");
    expect(await add([{ text: "50 g butter", name: "butter", recipe_id: "pie" }])).toEqual({ added: 1, updated: 0 });
    expect(await list()).toHaveLength(2);
  });
});
