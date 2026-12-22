/**
 * Shows an ingredient line in the chosen units, scaled for a different number
 * of servings. Lines without a readable quantity are shown as written.
 */
import { formatQuantity, parseIngredient } from "./ingredients";
import { convertTo, displayQuantity, kitchenRound, type DisplayMode } from "./units";

export interface IngredientLine {
  quantity: number | null;
  quantity_max: number | null;
  unit: string | null;
  preparation: string | null;
  original_text: string;
}

/** Units read off a scale or jug, where a third isn't a useful amount. */
const METRIC = new Set(["g", "kg", "mg", "ml", "l"]);
const PARTS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1];
const SMALL_PARTS = [1 / 8, 3 / 8, 5 / 8, 7 / 8, ...PARTS];

/** Round cups, spoons and counts to a fraction there's a measure for: ⅓ cup, not 0.38. */
function roundFor(n: number, unit: string): number {
  if (n >= 10) return Math.round(n);
  if (n <= 0 || METRIC.has(unit)) return kitchenRound(n);
  const whole = Math.floor(n);
  const part = n - whole;
  const near = (whole ? [0, ...PARTS] : SMALL_PARTS).reduce((a, b) => (Math.abs(b - part) < Math.abs(a - part) ? b : a));
  return whole + near;
}

const PLURAL: Record<string, string> = {
  cup: "cups", can: "cans", tin: "tins", clove: "cloves", bunch: "bunches", slice: "slices", sprig: "sprigs",
  stick: "sticks", packet: "packets", pinch: "pinches", handful: "handfuls", pint: "pints", quart: "quarts"
};

export function formatIngredientLine(i: IngredientLine, mode: DisplayMode, factor = 1): string {
  const scaled = factor !== 1;
  if (i.quantity === null || (!i.unit && !scaled) || (mode === "as_written" && !scaled)) return i.original_text;
  const parsed = parseIngredient(i.original_text);
  const name = parsed.name; // keeps the original capitalisation
  const q = i.quantity * factor;
  const qMax = i.quantity_max !== null ? i.quantity_max * factor : null;

  let unit = i.unit ?? "";
  let qty: number;
  let max: number | null;
  if (i.unit && mode !== "as_written") {
    const d = displayQuantity(q, i.unit, mode);
    unit = d.unit;
    qty = d.quantity;
    // Both ends of a range in the same unit: "12–16 oz", not "12–1 lb".
    max = qMax !== null ? convertTo(qMax, i.unit, d.unit) : null;
    if (d.unit === i.unit) {
      // Not converted (e.g. cups in metric mode keep their unit): still round sensibly.
      qty = roundFor(q, unit);
      max = qMax !== null ? roundFor(qMax, unit) : null;
    }
  } else {
    qty = roundFor(q, unit);
    max = qMax !== null ? roundFor(qMax, unit) : null;
  }
  const top = max ?? qty;
  if (top > 1 && PLURAL[unit]) unit = PLURAL[unit]!;
  const amount = max !== null && max !== qty ? `${formatQuantity(qty)}–${formatQuantity(max)}` : formatQuantity(qty);
  return [[amount, unit, name].filter(Boolean).join(" "), i.preparation].filter(Boolean).join(", ");
}
