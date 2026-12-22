import { describe, expect, it } from "vitest";
import { useSoonDays } from "../shared/use-up";
import { cardText, recipeCard, type CardRecipe } from "../shared/recipe-text";
import { useItUp } from "../worker/kitchen";
import { fakeD1 } from "./fake-d1";

const today = new Date("2026-12-22T12:00:00Z");
const bought = (date: string, category: string | null) => ({ manual: null, lastBought: { date, category } });

describe("food about to go off", () => {
  it("nudges for fresh things near the end of their life only", () => {
    expect(useSoonDays("Chicken thighs", "likely", bought("2026-12-20", "Meat"), today)).toBe(3);
    expect(useSoonDays("Spinach", "likely", bought("2026-12-22", "Veg"), today)).toBeNull();
    expect(useSoonDays("Onions", "likely", bought("2026-12-10", "Veg"), today)).toBeNull();
    expect(useSoonDays("Frozen peas", "likely", bought("2026-12-10", "Veg"), today)).toBeNull();
    expect(useSoonDays("Rice", "likely", bought("2026-12-10", "Carb"), today)).toBeNull();
    expect(useSoonDays("Spinach", "out", bought("2026-12-14", "Veg"), today)).toBeNull();
  });
  it("goes by the purchase even when marked as in, unless that was long ago", () => {
    const f = (date: string) => ({ manual: { status: "have" as const, at: "2026-12-22T00:00:00.000Z" }, lastBought: { date, category: "Meat" } });
    expect(useSoonDays("Beef mince", "have", f("2026-12-16"), today)).toBeLessThanOrEqual(0);
    expect(useSoonDays("Beef mince", "have", f("2026-10-01"), today)).toBeNull();
  });
  it("puts recipes that use the most of it first", async () => {
    const { sqlite, d1 } = fakeD1();
    const buy = sqlite.prepare("INSERT INTO purchases (sheet_row, date, item, category) VALUES (?, date('now', ?), ?, ?)");
    buy.run(1, "-3 days", "Chicken", "Meat");
    buy.run(2, "-5 days", "Spinach", "Veg");
    buy.run(3, "-5 days", "Rice", "Carb");
    sqlite.exec(`
      INSERT INTO items (id, name, grocery_item) VALUES ('c', 'chicken breast', 'Chicken'), ('s', 'spinach', 'Spinach'), ('r', 'rice', 'Rice');
      INSERT INTO recipes (id, title) VALUES ('1', 'Rice and chicken'), ('2', 'Chicken and spinach'), ('3', 'Rice rice');
      INSERT INTO recipe_ingredients (id, recipe_id, position, original_text, item_id) VALUES
        ('a', '1', 0, 'rice', 'r'), ('b', '1', 1, 'chicken', 'c'), ('d', '2', 0, 'chicken', 'c'), ('e', '2', 1, 'spinach', 's'),
        ('f', '3', 0, 'rice', 'r'), ('g', '3', 1, 'rice', 'r')`);
    const got = await useItUp(d1);
    expect(got.items.map((i) => i.name).sort()).toEqual(["Chicken", "Spinach"]);
    expect(got.recipes.map((r) => [r.title, r.uses.length])).toEqual([["Chicken and spinach", 2], ["Rice and chicken", 1]]);
  });
});

describe("a recipe to share or print", () => {
  const line = (original_text: string, quantity: number, section: string | null = null) =>
    ({ original_text, quantity, quantity_max: null, unit: null, preparation: null, section }) as unknown as CardRecipe["ingredients"][number];
  const recipe: CardRecipe = {
    title: "Pancakes", summary: null, servings: 2, prep_minutes: 5, cook_minutes: null, source_name: null, source_url: "https://example.com/p",
    notes: "Good with lemon.\nImported from Notion. Check: servings", ingredients: [line("2 eggs", 2), line("1 lemon", 1, "To serve")], steps: [{ text: "Whisk." }, { text: "Fry at 180°C." }]
  };
  it("uses the servings and units on screen", () => {
    expect(cardText(recipeCard(recipe, "as_written", 2))).toBe(
      "Pancakes\nServes 4 · Prep 5 min\n\nINGREDIENTS\n• 4 eggs\nTo serve:\n• 2 lemon\n\nMETHOD\n1. Whisk.\n2. Fry at 180°C.\n\nNOTES\nGood with lemon.\n\nFrom: https://example.com/p"
    );
  });
});
