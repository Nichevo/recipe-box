import { useEffect, useState } from "react";
import { addedNote, addShopping, restoreRecipe, aiScanRecipe, deleteRecipe, getRecipe, listTags, recipeKitchen, type RecipeKitchen, starRecipe, photoUrl, type IngredientRow, type RecipeDetail } from "../api";
import { formatQuantity } from "../../shared/ingredients";
import { formatIngredientLine } from "../../shared/scale";
import { convertTemperaturesInText, type DisplayMode } from "../../shared/units";
import { CookMode } from "./CookMode";
import { StepTimers } from "../timers";
import { STATE_LABEL } from "./Pantry";
import { FodmapBadge, Hearts, StarButton, UnitsToggle } from "../components";
import { CookLog } from "./CookLog";
import { go } from "../router";
import { draftToInput } from "../ai-draft";
import { setDraft } from "../draft";
import { totalTime } from "./Browse";
import { NutritionBox } from "./NutritionBox";
import { PrintAndShare } from "./RecipeCard";

import { GROUP_LABEL } from "../../shared/fodmap-guide";

import { tidyReasons } from "../../shared/tidy";
import { tidyRecipe } from "../tidy";
import { dayLabel, PlanThis } from "./Plan";

export function RecipePage({ id, units, onUnits }: { id: string; units: DisplayMode; onUnits: (m: DisplayMode) => void }) {
  const [recipe, setRecipe] = useState<RecipeDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [tidying, setTidying] = useState(false);
  const [tidyError, setTidyError] = useState<string | null>(null);
  const [serves, setServes] = useState<number | null>(null);
  const [multiplier, setMultiplier] = useState(1);
  const [cooking, setCooking] = useState(false);
  const [justCooked, setJustCooked] = useState(false);
  const [kitchen, setKitchen] = useState<RecipeKitchen | null>(null);
  const [listNote, setListNote] = useState<string | null>(null);

  useEffect(() => {
    getRecipe(id).then(setRecipe).catch((e: Error) => setError(e.message));
    recipeKitchen(id).then(setKitchen).catch(() => setKitchen(null));
  }, [id]);

  if (error) return <p className="muted">Couldn't load this recipe ({error}).</p>;
  if (!recipe) return <p className="muted">Loading…</p>;

  const remove = async () => {
    if (!confirm(`Move "${recipe.title}" to the bin? You can restore it for 30 days.`)) return;
    try {
      await deleteRecipe(recipe.id);
      go("#/");
    } catch (e) {
      setDeleteError((e as Error).message);
    }
  };

  const toggleStar = () => {
    const starred = !recipe.starred_at;
    setRecipe({ ...recipe, starred_at: starred ? new Date().toISOString() : null });
    starRecipe(recipe.id, starred).catch(() => setRecipe(recipe));
  };

  // Imported recipes that are only a photo: let the AI read the photo into ingredients and steps.
  const photoOnly = recipe.ingredients.length === 0 && recipe.photos.length > 0;
  const readFromPhoto = async () => {
    setReading(true);
    setReadError(null);
    try {
      const [res, known] = await Promise.all([aiScanRecipe(recipe.id), listTags().catch(() => [])]);
      if (!res.draft.ok) {
        setReadError(res.draft.problem || "No recipe found in the photo.");
        return;
      }
      setDraft({ ...draftToInput(res.draft, known), for_id: recipe.id });
      go(`#/edit/${encodeURIComponent(recipe.id)}`);
    } catch (e) {
      setReadError((e as Error).message);
    } finally {
      setReading(false);
    }
  };
  const reasons = tidyReasons({
    notes: recipe.notes,
    ingredients: recipe.ingredients,
    steps: recipe.steps.length,
    photos: recipe.photos.length
  });
  const tidy = async () => {
    setTidying(true);
    setTidyError(null);
    try {
      await tidyRecipe(recipe.id);
    } catch (e) {
      setTidyError((e as Error).message);
      setTidying(false);
    }
  };
  const originals = recipe.photos.filter((p) => p.kind === "original_page");

  // Scaling: by servings when the recipe says how many it serves, otherwise by a simple multiplier.
  const baseServes = recipe.servings && recipe.servings > 0 ? recipe.servings : null;
  const target = serves ?? baseServes;
  const factor = baseServes && target ? target / baseServes : multiplier;
  const stepServes = (d: number) => setServes(Math.max(1, Math.round((target ?? 1) + d)));

  if (cooking) {
    const close = (finished?: boolean) => {
      setCooking(false);
      if (finished) {
        setJustCooked(true);
        // Bring the "How did it go?" box into view once the page is back.
        setTimeout(() => document.getElementById("cook-log")?.scrollIntoView({ behavior: "smooth" }), 100);
      }
    };
    return <CookMode recipe={recipe} units={units} factor={factor} onClose={close} />;
  }

  const sections = groupBySection(recipe.ingredients);
  const stateOf = new Map((kitchen?.ingredients ?? []).map((k) => [k.id, k.state]));
  const named = (kitchen?.ingredients ?? []).filter((k) => k.name);
  const inKitchen = named.filter((k) => k.state === "have" || k.state === "likely" || k.state === "staple");
  const missing = named.filter((k) => k.state === "out" || k.state === "unknown");
  const addMissing = async () => {
    const byId = new Map(recipe.ingredients.map((i) => [i.id, i]));
    const res = await addShopping(
      missing.map((k) => ({ text: formatIngredientLine(byId.get(k.id)!, units, factor), name: k.grocery_item ?? k.name, recipe_id: recipe.id }))
    ).catch((e: Error) => {
      setListNote(e.message);
      return null;
    });
    if (res) setListNote(addedNote(res));
  };
  const time = totalTime(recipe.prep_minutes, recipe.cook_minutes);
  // Moderate and high ingredients, once each, worst first.
  const fodmapItems = [
    ...new Map(
      recipe.ingredients
        .filter((i) => i.item_name && (i.item_fodmap === "high" || i.item_fodmap === "moderate"))
        .sort((a, b) => (a.item_fodmap === b.item_fodmap ? 0 : a.item_fodmap === "high" ? -1 : 1))
        .map((i) => [i.item_name, i] as const)
    ).values()
  ];

  return (
    <article className="recipe">
      <a className="back" href="#/">← Recipes</a>
      {recipe.deleted_at && (
        <div className="notice binned">
          <p>This recipe is in the bin.</p>
          <button
            className="button"
            onClick={() =>
              void restoreRecipe(recipe.id)
                .then(() => setRecipe({ ...recipe, deleted_at: null }))
                .catch((e: Error) => setDeleteError(e.message))
            }
          >
            Restore
          </button>
        </div>
      )}
      {recipe.hero_photo_id && <img className="hero" src={photoUrl(recipe.hero_photo_id)} alt="" />}
      <div className="row between title-row">
        <h1>{recipe.title}</h1>
        <StarButton starred={!!recipe.starred_at} onToggle={toggleStar} />
      </div>
      {(recipe.rating || recipe.log.length > 0) && (
        <p className="small">
          {recipe.rating ? <Hearts value={recipe.rating} /> : null}{" "}
          <a href="#" onClick={(e) => { e.preventDefault(); document.getElementById("cook-log")?.scrollIntoView({ behavior: "smooth" }); }}>
            {recipe.log.length ? `Made ${recipe.log.length === 1 ? "once" : `${recipe.log.length} times`}, last ${dayLabel(recipe.log[0]!.cooked_on)}` : "Not made yet"}
          </a>
        </p>
      )}
      <div className="chips">
        {recipe.fodmap_rating && <FodmapBadge rating={recipe.fodmap_rating} />}
        {recipe.tags.map((t) => (
          <span key={t.name} className="chip static">{t.name}</span>
        ))}
      </div>
      {recipe.summary && <p>{recipe.summary}</p>}
      <p className="muted">
        {[
          recipe.servings ? `Serves ${formatQuantity(recipe.servings)}` : null,
          recipe.prep_minutes ? `Prep ${recipe.prep_minutes} min` : null,
          recipe.cook_minutes ? `Cook ${recipe.cook_minutes} min` : null,
          time && recipe.prep_minutes && recipe.cook_minutes ? `Total ${time}` : null
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>

      {!photoOnly && reasons.length > 0 && (
        <div className="notice">
          <p>This recipe needs checking: {reasons.join("; ")}.</p>
          <button className="button" disabled={tidying} onClick={() => void tidy()}>
            {tidying ? "Tidying… (up to a minute)" : "Tidy with AI"}
          </button>
          <span className="muted small"> You check the result before it's saved.</span>
          {tidyError && <p className="error">{tidyError}</p>}
        </div>
      )}

      {photoOnly && (
        <div className="notice">
          <p>This recipe is only a photo so far.</p>
          <button className="button" disabled={reading} onClick={readFromPhoto}>
            {reading ? "Reading the photo… (up to a minute)" : "Read recipe from photo"}
          </button>
          {readError && <p className="error">{readError}</p>}
        </div>
      )}

      <div className="row">
        {recipe.steps.length > 0 && (
          <button className="button primary cook-start" onClick={() => setCooking(true)}>
            Start cooking
          </button>
        )}
        {!recipe.deleted_at && <PlanThis recipeId={recipe.id} servings={serves} />}
      </div>

      <div className="row between">
        <h2>Ingredients</h2>
        <UnitsToggle mode={units} onChange={onUnits} />
      </div>
      {recipe.ingredients.length > 0 && (
        <div className="row scale-row">
          {baseServes ? (
            <>
              <span className="muted small">Serves</span>
              <button className="button round" aria-label="Fewer servings" onClick={() => stepServes(-1)} disabled={(target ?? 1) <= 1}>−</button>
              <strong>{formatQuantity(target!)}</strong>
              <button className="button round" aria-label="More servings" onClick={() => stepServes(1)}>+</button>
              {factor !== 1 && (
                <button className="link small" onClick={() => setServes(null)}>Reset</button>
              )}
            </>
          ) : (
            <>
              <span className="muted small">Make</span>
              <div className="segmented" role="group" aria-label="Recipe size">
                {[0.5, 1, 2, 3].map((m) => (
                  <button key={m} className={multiplier === m ? "on" : ""} onClick={() => setMultiplier(m)}>
                    {m === 0.5 ? "½×" : `${m}×`}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {sections.map(([section, items]) => (
        <div key={section ?? "_"}>
          {section && <h3>{section}</h3>}
          <ul className="ingredients">
            {items.map((i) => (
              <li key={i.id} className={i.item_fodmap === "high" ? "fodmap-flag" : undefined}>
                {stateOf.get(i.id) && stateOf.get(i.id) !== "unknown" && (
                  <span className={`state-dot ${stateOf.get(i.id)}`} title={STATE_LABEL[stateOf.get(i.id)!]} />
                )}
                {formatIngredientLine(i, units, factor)}
                {i.item_fodmap === "high" && <span className="badge fodmap-high small">High FODMAP</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {fodmapItems.length > 0 && (
        <div className="fodmap-box">
          <strong>FODMAP watch-outs</strong>
          <ul>
            {fodmapItems.map((i) => {
              const groups = (["fructans", "gos", "lactose", "fructose", "polyols"] as const).filter((g) => i[`fodmap_${g}`]);
              return (
                <li key={i.id}>
                  <span className="small">
                    <strong>{i.item_name}</strong> <FodmapBadge rating={i.item_fodmap!} />
                    {groups.length ? ` ${groups.map((g) => GROUP_LABEL[g]).join(", ")}.` : ""}
                    {i.item_fodmap_serving ? ` OK: ${i.item_fodmap_serving}.` : ""}
                    {i.item_fodmap_swap ? ` Swap: ${i.item_fodmap_swap}.` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="muted small">
            {recipe.fodmap_override ? "This recipe's rating was set by hand. " : ""}
            <a href="#/fodmap">Check or correct ratings</a>
          </p>
        </div>
      )}
      {kitchen && named.length > 0 && (
        <div className="kitchen-box">
          <p>
            <strong>
              You have {inKitchen.length} of {named.length}
            </strong>
            {kitchen.cost !== null && (
              <>
                {" "}· about <strong>${(kitchen.cost * factor).toFixed(2)}</strong> to make
                <span className="muted small"> ({kitchen.priced} of {kitchen.total} ingredients priced from your groceries)</span>
              </>
            )}
          </p>
          {missing.length > 0 && (
            <>
              <p className="small">Need: {missing.map((m) => m.name).join(", ")}</p>
              <button className="button" onClick={addMissing}>
                Add {missing.length} to shopping list
              </button>
            </>
          )}
          {listNote && (
            <p className="small muted">
              {listNote} <a href="#/pantry/shopping">See list</a>
            </p>
          )}
        </div>
      )}

      <NutritionBox
        recipeId={recipe.id}
        nutrition={recipe.nutrition}
        stale={!!recipe.nutrition_at && recipe.updated_at > recipe.nutrition_at}
        canWork={recipe.ingredients.length > 0}
      />

      <h2>Method</h2>
      <ol className="steps">
        {recipe.steps.map((s) => (
          <li key={s.id}>
            <p>{units === "as_written" ? s.text : convertTemperaturesInText(s.text, units === "metric" ? "C" : "F")}</p>
            <StepTimers text={s.text} />
            {s.photo_id && <img className="step-photo" src={photoUrl(s.photo_id)} alt="" loading="lazy" />}
          </li>
        ))}
      </ol>

      {recipe.notes && (
        <>
          <h2>Notes</h2>
          <p className="pre">{recipe.notes}</p>
        </>
      )}
      {originals.length > 0 && (
        <>
          <h2>Original page{originals.length > 1 ? "s" : ""}</h2>
          <div className="row wrap">
            {originals.map((p) => (
              <a key={p.id} href={photoUrl(p.id)} target="_blank" rel="noopener noreferrer">
                <img className="page-thumb" src={photoUrl(p.id)} alt="Original page" loading="lazy" />
              </a>
            ))}
          </div>
        </>
      )}
      {recipe.source_url && (
        <p className="muted small">
          Source:{" "}
          <a href={recipe.source_url} target="_blank" rel="noopener noreferrer">
            {recipe.source_name || hostOf(recipe.source_url)}
          </a>
        </p>
      )}

      <CookLog
        key={justCooked ? "asked" : "log"}
        recipeId={recipe.id}
        log={recipe.log}
        askNow={justCooked}
        onChange={() => {
          setJustCooked(false);
          getRecipe(recipe.id).then(setRecipe).catch(() => {});
        }}
      />

      <div className="row actions">
        {!recipe.deleted_at && <a className="button" href={`#/edit/${encodeURIComponent(recipe.id)}`}>Edit</a>}
        <PrintAndShare recipe={recipe} units={units} factor={factor} />
        {!photoOnly && reasons.length === 0 && (recipe.ingredients.length > 0 || recipe.steps.length > 0) && (
          <button className="button" disabled={tidying} onClick={() => void tidy()}>
            {tidying ? "Tidying…" : "Tidy with AI"}
          </button>
        )}
        {!recipe.deleted_at && <button className="button danger" onClick={remove}>Delete</button>}
      </div>
      {deleteError && <p className="error">That didn't work: {deleteError}</p>}
    </article>
  );
}

/** The website's name from its link, or the link itself if it isn't a proper one. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function groupBySection(rows: IngredientRow[]): [string | null, IngredientRow[]][] {
  const out: [string | null, IngredientRow[]][] = [];
  for (const r of rows) {
    const last = out.at(-1);
    if (last && last[0] === r.section) last[1].push(r);
    else out.push([r.section, [r]]);
  }
  return out;
}
