/** Shopping list lines that add up amounts from several recipes, and which aisle they're in. */
import { itemKey } from "./grocery";
import { parseIngredient } from "./ingredients";
import { combineShopping } from "./plan";

/** One amount behind a shopping list line, already scaled for the servings wanted. */
export interface ShoppingPart {
  /** Where it came from: a recipe page, one meal in the plan, or typed in. */
  source: "recipe" | "plan" | "manual";
  recipe_id: string | null;
  /** The meal plan entry, when source is "plan". */
  plan_id: string | null;
  recipe: string | null;
  /** The amount as a person would write it, e.g. "2 cans tomatoes". */
  text: string;
  quantity: number | null;
  unit: string | null;
  metric_amount: number | null;
  metric_unit: string | null;
}

/** Work out the amount from a line of text. */
export function partFromText(text: string, from: Pick<ShoppingPart, "source" | "recipe_id" | "recipe"> & { plan_id?: string | null }): ShoppingPart {
  const p = parseIngredient(text);
  return {
    source: from.source, recipe_id: from.recipe_id, plan_id: from.plan_id ?? null, recipe: from.recipe, text,
    quantity: p.quantity, unit: p.unit, metric_amount: p.metricAmount, metric_unit: p.metricUnit
  };
}

const sameSource = (a: ShoppingPart, b: ShoppingPart) =>
  a.source !== "manual" && a.source === b.source && (a.source === "plan" ? a.plan_id === b.plan_id : a.recipe_id === b.recipe_id);

const plain = (p: ShoppingPart, name: string) => p.quantity === null && itemKey(p.text) === itemKey(name);

/**
 * Add amounts to a line, without counting the same meal twice:
 * - adding a recipe or a planned meal again replaces what it added before;
 * - a planned meal replaces the same recipe added from its own page, and a
 *   recipe that's already there from the plan isn't added again;
 * - a typed name with no amount ("butter") adds nothing to a line that's there.
 */
export function mergeParts(name: string, existing: ShoppingPart[], incoming: ShoppingPart[]): ShoppingPart[] {
  const planned = new Set(existing.filter((p) => p.source === "plan").map((p) => p.recipe_id));
  const add = incoming.filter((p) => !(p.source === "recipe" && planned.has(p.recipe_id)) && !(existing.length && p.source === "manual" && plain(p, name)));
  const keep = existing.filter(
    (e) => !add.some((a) => sameSource(a, e) || (a.source === "plan" && e.source === "recipe" && a.recipe_id === e.recipe_id))
  );
  return [...keep, ...add];
}

/** What to write on the list: the line as it was given, or the total when there's more than one amount. */
export function lineText(name: string, parts: ShoppingPart[]): string {
  // "butter" typed by hand says nothing extra once there's an amount.
  const useful = parts.some((p) => !plain(p, name)) ? parts.filter((p) => !plain(p, name)) : parts.slice(0, 1);
  if (useful.length === 1) return useful[0]!.text;
  return combineShopping(useful.map((p) => ({ ...p, key: name, label: name, original_text: p.text, factor: 1, recipe: p.recipe ?? "" })))[0]!.text;
}

// ---------------------------------------------------------------------------
// Aisles, in the order you'd usually walk a supermarket

export const AISLES = [
  "Fruit & veg", "Bakery", "Meat & fish", "Dairy & eggs", "Pantry", "Baking", "Herbs & spices", "Snacks", "Drinks", "Frozen", "Household", "Other"
] as const;
export type Aisle = (typeof AISLES)[number];

// The first rule that fits wins, so "coconut milk" is settled before "milk" is looked for.
const RULES: [RegExp, Aisle][] = [
  [/\bfrozen\b|\bice ?cream\b|\bsorbet\b/, "Frozen"],
  [/\b(green|runner|broad|french) beans\b|\b(red|green|yellow|orange|bell) peppers?\b|\b(lemon|lime) (juice|zest)\b/, "Fruit & veg"],
  [/\b(toilet|tissues?|paper towels?|foil|cling ?(wrap|film)|baking paper|dishwash\w*|detergent|bin bags?|sponges?|soap|shampoo|toothpaste)\b/, "Household"],
  [/\b(baking (powder|soda)|cream of tartar|bicarb\w*|yeast|vanilla|cocoa|cornflour|corn ?starch|flour|sugar|icing|sweetener|erythritol|allulose|stevia|chocolate chips?|psyllium|xanthan|gelatine?|desiccated|almond meal|sprinkles|molasses|golden syrup|maple syrup)\b/, "Baking"],
  [/\b(stock|broth|bouillon|soy sauce|tamari|fish sauce|oyster sauce|vinegar|oil|mayo\w*|mustard|ketchup|tomato (paste|sauce|puree|passata)|passata|coconut (milk|cream)|peanut butter|almond butter|tahini|honey|jam|sauce|salsa|curry paste|miso|olives?|capers|gherkins?|pickles?|tins?|cans?|canned|tinned)\b/, "Pantry"],
  [/\b(rice|pasta|spaghetti|noodles?|penne|macaroni|lasagne|couscous|quinoa|oats?|lentils?|chickpeas?|beans?(?! sprouts)|cereal|breadcrumbs|panko|polenta|barley)\b/, "Pantry"],
  [/\b(garlic|onion|chilli|chili) (powder|flakes|salt|granules)\b|\bblack pepper\b|\bwhite pepper\b|\bpeppercorns?\b/, "Herbs & spices"],
  [/\b(cumin|paprika|turmeric|cinnamon|nutmeg|cardamom|cloves|allspice|cayenne|oregano|salt|pepper|five spice|garam masala|curry powder|ground (coriander|ginger)|dried (herbs?|thyme|basil|rosemary|oregano|parsley|dill)|bay lea(f|ves)|star anise|saffron|sumac|spices?|seasoning)\b/, "Herbs & spices"],
  [/\b(almond|oat|soy|rice) milk\b/, "Dairy & eggs"],
  [/\b(milk|cream|creme fraiche|butter|buttermilk|ghee|yogh?urt|cheese|cheddar|feta|parmesan|mozzarella|ricotta|halloumi|mascarpone|haloumi|brie|eggs?)\b/, "Dairy & eggs"],
  [/\b(chicken|beef|lamb|pork|mince|steak|bacon|ham|sausages?|salami|chorizo|prosciutto|turkey|duck|venison|veal|fish|salmon|tuna|snapper|prawns?|shrimp|mussels|squid|anchov(y|ies)|tofu|tempeh)\b/, "Meat & fish"],
  [/\b(bread|buns?|rolls?|bagels?|tortillas?|wraps?|pita|naan|croissants?|sourdough|baguette|ciabatta)\b/, "Bakery"],
  [/\b(crackers?|chips|crisps|biscuits?|nuts|almonds?|walnuts?|pecans?|cashews?|peanuts?|pistachios?|chocolate|popcorn|lollies|raisins|sultanas|dates|seeds)\b/, "Snacks"],
  [/\b(wine|beer|juice|coffee|tea|soda|sparkling water|cider|gin|vodka|rum|kombucha)\b/, "Drinks"],
  [/\b(lemons?|limes?|oranges?|apples?|bananas?|berr(y|ies)|strawberr(y|ies)|blueberr(y|ies)|raspberr(y|ies)|avocados?|tomato(es)?|potato(es)?|kumara|kūmara|onions?|shallots?|scallions?|leeks?|garlic|ginger|carrots?|celery|capsicums?|peppers?|chill?i(es|s)?|courgettes?|zucchinis?|eggplants?|aubergines?|cucumbers?|lettuce|spinach|kale|silverbeet|rocket|cabbage|broccoli|broccolini|cauliflower|mushrooms?|pumpkin|squash|peas|corn|beans|sprouts|herbs|basil|parsley|coriander|cilantro|mint|thyme|rosemary|dill|chives|sage|salad|fennel|beetroot|radish(es)?|asparagus|pears?|grapes|mangoe?s?|pineapple|peach(es)?|plums?|melon|kiwifruit|feijoas?)\b/, "Fruit & veg"]
];

/** The grocery sheet's own category, for things the words above don't settle. */
const CATEGORY_RULES: [RegExp, Aisle][] = [
  [/frozen/, "Frozen"],
  [/fruit|veg|produce/, "Fruit & veg"],
  [/meat|fish|seafood|deli/, "Meat & fish"],
  [/dairy|egg/, "Dairy & eggs"],
  [/bread|baker/, "Bakery"],
  [/baking/, "Baking"],
  [/spice|herb/, "Herbs & spices"],
  [/condiment|spread|pantry|carb|tin|can/, "Pantry"],
  [/snack|treat/, "Snacks"],
  [/drink|alcohol|wine|beer/, "Drinks"]
];

export function aisleFor(name: string, category?: string | null): Aisle {
  const n = name.toLowerCase();
  const c = (category ?? "").toLowerCase();
  return RULES.find(([re]) => re.test(n))?.[1] ?? CATEGORY_RULES.find(([re]) => re.test(c))?.[1] ?? "Other";
}
