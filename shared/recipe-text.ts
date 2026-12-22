/** A recipe as plain text, for sharing in a message or email. */
import { formatQuantity } from "./ingredients";
import { formatIngredientLine, type IngredientLine } from "./scale";
import { convertTemperaturesInText, type DisplayMode } from "./units";

export interface CardRecipe {
  title: string;
  summary: string | null;
  servings: number | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  notes: string | null;
  source_url: string | null;
  source_name: string | null;
  ingredients: (IngredientLine & { section: string | null })[];
  steps: { text: string }[];
}

export interface Card {
  title: string;
  summary: string | null;
  facts: string;
  /** Ingredient lines under their heading ("For the sauce"), or null for none. */
  sections: { heading: string | null; lines: string[] }[];
  steps: string[];
  notes: string | null;
  source: string | null;
}

/** The recipe as shown on screen: in the chosen units, scaled for the chosen servings. */
export function recipeCard(r: CardRecipe, units: DisplayMode, factor: number): Card {
  const sections: Card["sections"] = [];
  for (const i of r.ingredients) {
    const line = formatIngredientLine(i, units, factor);
    const last = sections.at(-1);
    if (last && last.heading === i.section) last.lines.push(line);
    else sections.push({ heading: i.section, lines: [line] });
  }
  const facts = [
    r.servings ? `Serves ${formatQuantity(r.servings * factor)}` : factor !== 1 ? `Makes ${formatQuantity(factor)}× the recipe` : null,
    r.prep_minutes ? `Prep ${r.prep_minutes} min` : null,
    r.cook_minutes ? `Cook ${r.cook_minutes} min` : null
  ];
  return {
    title: r.title,
    summary: r.summary,
    facts: facts.filter(Boolean).join(" · "),
    sections,
    steps: r.steps.map((s) => s.text.trim()).filter(Boolean).map((t) => (units === "as_written" ? t : convertTemperaturesInText(t, units === "metric" ? "C" : "F"))),
    // The importer's own reminders are of no use to anyone else.
    notes: r.notes?.replace(/^Imported from Notion\. Check:.*$/gm, "").trim() || null,
    source: r.source_url ?? r.source_name
  };
}

export function cardText(c: Card): string {
  const blocks = [
    [c.title, c.facts].filter(Boolean).join("\n"),
    c.summary,
    c.sections.length ? ["INGREDIENTS", ...c.sections.map((s) => [s.heading && `${s.heading}:`, ...s.lines.map((l) => `• ${l}`)].filter(Boolean).join("\n"))].join("\n") : null,
    c.steps.length ? ["METHOD", ...c.steps.map((s, i) => `${i + 1}. ${s}`)].join("\n") : null,
    c.notes && `NOTES\n${c.notes}`,
    c.source && `From: ${c.source}`
  ];
  return blocks.filter(Boolean).join("\n\n");
}
