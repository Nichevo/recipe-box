/** Which food in the kitchen is about to go off. */
import { shelfLifeDays, type PantryFacts, type PantryState } from "./grocery";
import { aisleFor } from "./shopping";

/** Sold with the fresh food, but keeps for weeks. */
const KEEPS =
  /\b(onions?|shallots?|garlic|ginger|potato(es)?|kumara|kūmara|pumpkin|squash|carrots?|cabbage|beetroot|apples?|lemons?|limes?|oranges?|eggs?|butter|ghee|parmesan|long ?life|uht|salami|chorizo|jerky|bacon bits|dried)\b/i;
/** Only things that spoil within this many days are worth a nudge. */
const PERISHABLE_DAYS = 14;
/** Start nudging this many days before the end. */
const SOON_DAYS = 3;

const DAY = 86400000;

/**
 * Days left for something fresh that should be used soon (0 or less: past its
 * usual time but marked as still there), or null when there's no hurry.
 */
export function useSoonDays(name: string, state: PantryState, f: PantryFacts, today = new Date()): number | null {
  if (state !== "have" && state !== "likely") return null;
  const category = f.lastBought?.category ?? null;
  const aisle = aisleFor(name, category);
  if (!["Fruit & veg", "Meat & fish", "Dairy & eggs", "Bakery"].includes(aisle) || KEEPS.test(name)) return null;
  const life = f.shelfLife ?? shelfLifeDays(category ?? { "Fruit & veg": "fruit", "Meat & fish": "meat", "Dairy & eggs": "dairy", Bakery: "bread" }[aisle as string] ?? null);
  if (life > PERISHABLE_DAYS) return null;
  // Count from when it was bought; if that isn't known, from when it was marked as in.
  const from = f.lastBought ? Date.parse(`${f.lastBought.date}T12:00:00Z`) : f.manual ? Date.parse(f.manual.at) : NaN;
  if (Number.isNaN(from)) return null;
  let left = Math.round(life - (today.getTime() - from) / DAY);
  // Marked as in long after the last recorded purchase went off: it must be a newer one.
  if (left < -life && f.manual) left = Math.round(life - (today.getTime() - Date.parse(f.manual.at)) / DAY);
  return left <= SOON_DAYS ? left : null;
}
