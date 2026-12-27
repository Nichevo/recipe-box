import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { addDays, MEALS, weekStart, type Meal } from "../../shared/plan";
import {
  addedNote, addNoteToPlan, addPlanShopping, addToPlan, getPlan, listRecipes, photoUrl, planShopping, removeFromPlan, updatePlan, whatCanIMake,
  setPantry, useItUp, type Makeable, type PlanEntry, type RecipeSummary, type UseUp
} from "../api";

/** Today in the device's time zone, as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString("en-CA");

export function dayLabel(d: string, long = false) {
  return new Date(`${d}T12:00:00`).toLocaleDateString(undefined, long ? { weekday: "long", day: "numeric", month: "short" } : { weekday: "short", day: "numeric", month: "short" });
}

/** The next 7 days, for "plan this for…" menus. */
export function nextDays(n = 7) {
  const t = today();
  return Array.from({ length: n }, (_, i) => addDays(t, i));
}

export function PlanPage({ tab }: { tab: "week" | "make" | "use" }) {
  return (
    <section className={`form${tab === "week" ? " plan-page" : ""}`}>
      <h1>{tab === "week" ? "Meal plan" : tab === "make" ? "What can I make?" : "Use it up"}</h1>
      <div className="segmented page-switch" role="tablist">
        <a role="tab" className={tab === "week" ? "on" : ""} href="#/plan">This week</a>
        <a role="tab" className={tab === "make" ? "on" : ""} href="#/plan/make">What can I make?</a>
        <a role="tab" className={tab === "use" ? "on" : ""} href="#/plan/use">Use it up</a>
      </div>
      {tab === "week" ? <Week /> : tab === "make" ? <Make /> : <UseItUp />}
    </section>
  );
}

const SERVINGS = [1, 2, 3, 4, 5, 6, 8, 10, 12];
const MEAL_NAMES: Record<Meal, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" };
/** One-tap typed meals, for when there's no recipe. */
const QUICK = ["Leftovers", "Out to dinner", "Takeaway", "Fruit", "Toast", "Salad"];

/** True on an iPad or Mac sized screen, where the week shows as a grid. */
function useWide() {
  const query = "(min-width: 900px)";
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

type Sheet = { kind: "add"; day: string; meal: Meal } | { kind: "edit"; entry: PlanEntry } | null;

function Week() {
  const [from, setFrom] = useState(() => weekStart(today()));
  const [entries, setEntries] = useState<PlanEntry[] | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const wide = useWide();
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(from, i)), [from]);

  useEffect(() => {
    let live = true;
    getPlan(from)
      .then((e) => live && setEntries(e))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [from, version]);
  // A problem with one week shouldn't stay on screen for the next.
  useEffect(() => setError(null), [from]);
  const reload = () => setVersion((v) => v + 1);
  const fail = (e: Error) => setError(e.message);

  const addRecipe = async (day: string, meal: Meal, r: RecipeSummary) => {
    setSheet(null);
    await addToPlan(day, r.id, undefined, meal).catch(fail);
    reload();
  };
  const addNote = async (day: string, meal: Meal, note: string) => {
    setSheet(null);
    await addNoteToPlan(day, meal, note).catch(fail);
    reload();
  };
  const remove = async (e: PlanEntry) => {
    setSheet(null);
    setEntries((list) => list?.filter((x) => x.id !== e.id) ?? null);
    await removeFromPlan(e.id).catch(fail);
    reload();
  };
  const change = async (e: PlanEntry, p: { day?: string; meal?: Meal; servings?: number | null; note?: string }) => {
    // Show the change straight away, then load what was saved.
    setEntries((list) => list?.map((x) => (x.id === e.id ? { ...x, ...p, title: p.note ?? x.title } : x)) ?? null);
    setSheet((s) => (s?.kind === "edit" && s.entry.id === e.id ? { kind: "edit", entry: { ...s.entry, ...p, title: p.note ?? s.entry.title } } : s));
    await updatePlan(e.id, p).catch(fail);
    reload();
  };
  const drop = (day: string, meal: Meal) => {
    const e = entries?.find((x) => x.id === dragging);
    setDragging(null);
    if (e && (e.day !== day || e.meal !== meal)) void change(e, { day, meal });
  };

  const t = today();
  const at = (day: string, meal: Meal) => entries?.filter((e) => e.day === day && e.meal === meal) ?? [];
  const filled = entries ? new Set(entries.map((e) => `${e.day} ${e.meal}`)).size : 0;
  return (
    <>
      <div className="row between">
        <button className="button" onClick={() => setFrom(addDays(from, -7))}>← Previous</button>
        <span className="week-title">
          <strong>{from === weekStart(t) ? "This week" : `Week of ${dayLabel(from)}`}</strong>
          {entries && <span className="muted small">{filled} of {7 * MEALS.length} meals planned</span>}
        </span>
        <button className="button" onClick={() => setFrom(addDays(from, 7))}>Next →</button>
      </div>
      {error && <p className="error">{error}</p>}
      {!entries ? (
        <p className="muted">Loading…</p>
      ) : wide ? (
        <div className="plan-grid" role="grid" aria-label="Meal plan for the week">
          <div className="corner" />
          {days.map((d) => (
            <div key={d} className={`grid-day${d === t ? " today" : ""}`} role="columnheader">
              <span>{new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })}</span>
              <strong>{new Date(`${d}T12:00:00`).getDate()}</strong>
            </div>
          ))}
          {MEALS.map((meal) => (
            <Fragment key={meal}>
              <div className="grid-meal" role="rowheader">{MEAL_NAMES[meal]}</div>
              {days.map((d) => (
                <div
                  key={d}
                  className={`plan-cell${d === t ? " today" : ""}`}
                  onDragOver={(ev) => dragging && ev.preventDefault()}
                  onDrop={(ev) => {
                    ev.preventDefault();
                    drop(d, meal);
                  }}
                >
                  {at(d, meal).map((e) => (
                    <MealCard key={e.id} entry={e} onEdit={() => setSheet({ kind: "edit", entry: e })} onDrag={setDragging} />
                  ))}
                  <button
                    className="slot-add"
                    aria-label={`Add ${meal} on ${dayLabel(d)}`}
                    onClick={() => setSheet({ kind: "add", day: d, meal })}
                  >
                    +
                  </button>
                </div>
              ))}
            </Fragment>
          ))}
        </div>
      ) : (
        <ul className="week">
          {days.map((d) => {
            const meals = entries.filter((e) => e.day === d);
            return (
              <li key={d} className={d === t ? "today" : ""}>
                <div className="day-head">
                  <strong>{dayLabel(d, true)}</strong>
                  <button className="link" onClick={() => setSheet({ kind: "add", day: d, meal: "dinner" })}>+ Add</button>
                </div>
                {meals.length > 0 && (
                  <ul className="meals">
                    {meals.map((e) => (
                      <li key={e.id} className={`meal m-${e.meal}`}>
                        {e.hero_photo_id ? <img src={photoUrl(e.hero_photo_id)} alt="" loading="lazy" /> : <span className="thumb" />}
                        <span className="meal-name">
                          <span className="muted small">{MEAL_NAMES[e.meal]}</span>
                          {e.recipe_id ? (
                            <a className="title" href={`#/recipe/${encodeURIComponent(e.recipe_id)}`}>{e.title}</a>
                          ) : (
                            <span className="title">{e.title}</span>
                          )}
                        </span>
                        <button className="link more" aria-label={`Change ${e.title}`} onClick={() => setSheet({ kind: "edit", entry: e })}>⋯</button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {sheet?.kind === "add" && (
        <AddSheet
          days={days}
          day={sheet.day}
          meal={sheet.meal}
          onClose={() => setSheet(null)}
          onRecipe={(day, meal, r) => void addRecipe(day, meal, r)}
          onNote={(day, meal, note) => void addNote(day, meal, note)}
        />
      )}
      {sheet?.kind === "edit" && (
        <EditSheet
          key={sheet.entry.id}
          entry={sheet.entry}
          days={days}
          onClose={() => setSheet(null)}
          onChange={(p) => void change(sheet.entry, p)}
          onRemove={() => void remove(sheet.entry)}
        />
      )}
      {entries && entries.some((e) => e.recipe_id) && <WeekShopping from={from} version={version} />}
    </>
  );
}

/** A planned meal on the week grid: the recipe's photo and name, or what was typed. */
function MealCard({ entry: e, onEdit, onDrag }: { entry: PlanEntry; onEdit: () => void; onDrag: (id: string | null) => void }) {
  const serves = e.servings ?? e.recipe_servings;
  return (
    <div
      className={`plan-card m-${e.meal}${e.recipe_id ? "" : " typed"}`}
      draggable
      onDragStart={(ev) => {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", e.title);
        onDrag(e.id);
      }}
      onDragEnd={() => onDrag(null)}
    >
      {e.hero_photo_id && <img src={photoUrl(e.hero_photo_id)} alt="" loading="lazy" draggable={false} />}
      {e.recipe_id ? (
        <a className="title" href={`#/recipe/${encodeURIComponent(e.recipe_id)}`} draggable={false}>{e.title}</a>
      ) : (
        <span className="title">{e.title}</span>
      )}
      <div className="card-foot">
        {e.recipe_id && serves ? <span className="muted small">Serves {serves}</span> : <span />}
        <button className="link more" aria-label={`Change ${e.title}`} onClick={onEdit}>⋯</button>
      </div>
    </div>
  );
}

/** A panel over the page, closed with Escape or a tap outside it. */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="row between">
          <strong>{title}</strong>
          <button className="link" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function MealChoice({ value, onChange }: { value: Meal; onChange: (m: Meal) => void }) {
  return (
    <div className="chips tight" role="radiogroup" aria-label="Meal">
      {MEALS.map((m) => (
        <button key={m} role="radio" aria-checked={value === m} className={`chip${value === m ? " on" : ""}`} onClick={() => onChange(m)}>
          {MEAL_NAMES[m]}
        </button>
      ))}
    </div>
  );
}

/** Add to the plan: type anything ("Out to dinner"), or search for a recipe with the same words. */
function AddSheet(props: {
  days: string[];
  day: string;
  meal: Meal;
  onClose: () => void;
  onRecipe: (day: string, meal: Meal, r: RecipeSummary) => void;
  onNote: (day: string, meal: Meal, note: string) => void;
}) {
  const [day, setDay] = useState(props.day);
  const [meal, setMeal] = useState<Meal>(props.meal);
  const [text, setText] = useState("");
  const typed = text.replace(/\s+/g, " ").trim();
  return (
    <Sheet title={`Add to ${dayLabel(day, true)}`} onClose={props.onClose}>
      <MealChoice value={meal} onChange={setMeal} />
      <select aria-label="Day" value={day} onChange={(e) => setDay(e.target.value)}>
        {props.days.map((o) => (
          <option key={o} value={o}>{dayLabel(o, true)}</option>
        ))}
      </select>
      <form
        className="row nowrap"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed) props.onNote(day, meal, typed);
        }}
      >
        <input
          className="search grow"
          autoFocus
          value={text}
          maxLength={120}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type a meal or search recipes…"
        />
        <button className="button primary" disabled={!typed}>Add</button>
      </form>
      {typed ? (
        <p className="muted small">Add puts “{typed}” in the plan as written. Or pick a recipe below.</p>
      ) : (
        <div className="chips tight">
          {QUICK.map((q) => (
            <button key={q} className="chip" onClick={() => props.onNote(day, meal, q)}>{q}</button>
          ))}
        </div>
      )}
      <RecipeResults q={text} onPick={(r) => props.onRecipe(day, meal, r)} />
    </Sheet>
  );
}

/** Change a planned meal: its day, meal, servings or wording, or take it off. */
function EditSheet({ entry: e, days, onClose, onChange, onRemove }: {
  entry: PlanEntry;
  days: string[];
  onClose: () => void;
  onChange: (p: { day?: string; meal?: Meal; servings?: number | null; note?: string }) => void;
  onRemove: () => void;
}) {
  const [note, setNote] = useState(e.note ?? "");
  const clean = note.replace(/\s+/g, " ").trim();
  return (
    <Sheet title={e.title} onClose={onClose}>
      {e.recipe_id ? (
        <a href={`#/recipe/${encodeURIComponent(e.recipe_id)}`}>Open the recipe</a>
      ) : (
        <form
          className="row nowrap"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (clean && clean !== e.note) onChange({ note: clean });
          }}
        >
          <input className="grow" aria-label="What's planned" value={note} maxLength={120} onChange={(ev) => setNote(ev.target.value)} />
          <button className="button" disabled={!clean || clean === e.note}>Save</button>
        </form>
      )}
      <MealChoice value={e.meal} onChange={(meal) => onChange({ meal })} />
      <div className="row">
        <select aria-label="Move to day" value={e.day} onChange={(ev) => onChange({ day: ev.target.value })}>
          {days.map((o) => (
            <option key={o} value={o}>{dayLabel(o, true)}</option>
          ))}
        </select>
        {e.recipe_id && (
          <select
            aria-label="Servings"
            value={e.servings ?? ""}
            onChange={(ev) => onChange({ servings: ev.target.value ? Number(ev.target.value) : null })}
          >
            <option value="">{e.recipe_servings ? `Serves ${e.recipe_servings}` : "As written"}</option>
            {SERVINGS.map((n) => (
              <option key={n} value={n}>Serves {n}</option>
            ))}
          </select>
        )}
      </div>
      <button className="button danger" onClick={onRemove}>Remove from plan</button>
    </Sheet>
  );
}

/** Recipes matching the search (starred "make soon" ones first when there is none), to pick from. */
function RecipeResults({ q, onPick }: { q: string; onPick: (r: RecipeSummary) => void }) {
  const [list, setList] = useState<RecipeSummary[] | null>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      listRecipes({ q: q.trim() || undefined })
        .then((r) => {
          if (!live) return;
          const sorted = q.trim() ? r : [...r].sort((a, b) => (b.starred_at ?? "").localeCompare(a.starred_at ?? ""));
          setList(sorted.slice(0, 50));
        })
        .catch(() => live && setList([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  if (!list) return <p className="muted small">Loading…</p>;
  if (!list.length) return <p className="muted small">No recipes match.</p>;
  return (
    <div className="picker">
      <ul>
        {list.map((r) => (
          <li key={r.id}>
            <button onClick={() => onPick(r)}>
              {r.starred_at ? "★ " : ""}
              {r.title}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function WeekShopping({ from, version }: { from: string; version: number }) {
  const [lines, setLines] = useState<{ key: string; text: string; recipes: string[] }[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setNote(null);
    planShopping(from).then(setLines).catch(() => setLines([]));
  }, [from, version]);
  if (!lines) return null;
  const addAll = async () => {
    setBusy(true);
    try {
      const r = await addPlanShopping(from);
      setNote(addedNote(r));
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h2>To buy for this week</h2>
      {!lines.length ? (
        <p className="muted">Looks like you have everything (going by the pantry and recent shopping).</p>
      ) : (
        <>
          <ul className="check-list plain">
            {lines.map((l) => (
              <li key={l.key}>
                <span>
                  {l.text}
                  <span className="muted small"> · {l.recipes.join(", ")}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="button primary" disabled={busy} onClick={() => void addAll()}>
              Add {lines.length} to shopping list
            </button>
            {note && (
              <span className="muted small">
                {note} <a href="#/pantry/shopping">See list</a>
              </span>
            )}
          </div>
        </>
      )}
    </>
  );
}

function Make() {
  const [list, setList] = useState<Makeable[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    whatCanIMake().then(setList).catch((e: Error) => setError(e.message));
  }, []);
  if (!list) return <p className="muted">{error ?? "Checking the pantry…"}</p>;
  return (
    <>
      <p className="muted small">Ranked by how much is already in the kitchen, going by the pantry and recent shopping.</p>
      {error && <p className="error">{error}</p>}
      {!list.length && <p className="muted">Nothing to suggest yet. Sync groceries or mark what you have in the Pantry.</p>}
      <Suggestions list={list} />
    </>
  );
}

/** "today", "2 days left"... */
export function daysText(days: number): string {
  if (days < 0) return "past its usual time";
  if (days === 0) return "use today";
  return days === 1 ? "1 day left" : `${days} days left`;
}

/** Fresh food that's about to go off, and the recipes that use the most of it. */
function UseItUp() {
  const [data, setData] = useState<UseUp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const load = () => useItUp().then(setData).catch((e: Error) => setError(e.message));
  useEffect(() => void load(), []);
  if (!data) return <p className="muted">{error ?? "Checking the pantry…"}</p>;
  if (!data.items.length) {
    return <p className="muted">Nothing fresh looks close to going off, going by the pantry and recent shopping.</p>;
  }
  const item = data.items.find((i) => i.name === picked) ?? null;
  const recipes = item ? data.recipes.filter((r) => r.uses.includes(item.name.toLowerCase())) : data.recipes;
  const gone = async (name: string) => {
    setPicked(null);
    await setPantry([{ name, status: "out" }]).catch((e: Error) => setError(e.message));
    void load();
  };
  return (
    <>
      <p className="muted small">Fresh food you probably still have, by when it was bought and how long it usually keeps. Tap one to see just its recipes.</p>
      {error && <p className="error">{error}</p>}
      <div className="use-soon">
        {data.items.map((i) => (
          <button
            key={i.name}
            className={`chip${picked === i.name ? " on" : ""}${i.days <= 0 ? " now" : ""}`}
            aria-pressed={picked === i.name}
            onClick={() => setPicked(picked === i.name ? null : i.name)}
          >
            {i.name} <span className="muted small">{daysText(i.days)}</span>
          </button>
        ))}
      </div>
      {item && (
        <p className="small">
          Already gone?{" "}
          <button className="link small" onClick={() => void gone(item.name)}>
            Mark {item.name} as out
          </button>
        </p>
      )}
      {!recipes.length && <p className="muted">None of your recipes use {item ? item.name : "these"}.</p>}
      <Suggestions list={recipes} uses={(r) => (r as UseUp["recipes"][number]).uses} names={data.items.map((i) => i.name)} />
    </>
  );
}

/** Recipes to choose from, with how much of each is in the kitchen and a "Plan for…" menu. */
function Suggestions({ list, uses, names }: { list: Makeable[]; uses?: (r: Makeable) => string[]; names?: string[] }) {
  const [planned, setPlanned] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const plan = async (r: Makeable, day: string) => {
    if (!day) return;
    await addToPlan(day, r.id)
      .then(() => setPlanned((p) => ({ ...p, [r.id]: day })))
      .catch((e: Error) => setError(e.message));
  };
  const nameOf = (lower: string) => names?.find((n) => n.toLowerCase() === lower) ?? lower;
  return (
    <>
      {error && <p className="error">{error}</p>}
      <ul className="makeable">
        {list.map((r) => (
          <li key={r.id}>
            {r.hero_photo_id ? <img src={photoUrl(r.hero_photo_id)} alt="" loading="lazy" /> : <span className="thumb" />}
            <div className="body">
              <a href={`#/recipe/${encodeURIComponent(r.id)}`}>{r.starred_at ? "★ " : ""}{r.title}</a>
              {uses && <span className="small">Uses {uses(r).map(nameOf).join(", ")}</span>}
              <div className="meter" aria-hidden="true">
                <span style={{ width: `${Math.round((r.have / r.total) * 100)}%` }} />
              </div>
              <span className="small">
                {r.missing.length ? `Have ${r.have} of ${r.total}` : `Have all ${r.total}`}
                {r.cost !== null ? ` · about $${r.cost.toFixed(2)}` : ""}
              </span>
              {r.missing.length > 0 && <span className="muted small">Need: {r.missing.slice(0, 6).join(", ")}{r.missing.length > 6 ? "…" : ""}</span>}
              {planned[r.id] ? (
                <span className="small">Planned for {dayLabel(planned[r.id]!)} · <a href="#/plan">See plan</a></span>
              ) : (
                <select className="chip" value="" onChange={(e) => void plan(r, e.target.value)} aria-label={`Plan ${r.title}`}>
                  <option value="">Plan for…</option>
                  {nextDays().map((d) => (
                    <option key={d} value={d}>{dayLabel(d)}</option>
                  ))}
                </select>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** "Plan for…" menu on a recipe page. */
export function PlanThis({ recipeId, servings }: { recipeId: string; servings: number | null }) {
  const [planned, setPlanned] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (planned) {
    return (
      <span className="small">
        Planned for {dayLabel(planned)} · <a href="#/plan">See plan</a>
      </span>
    );
  }
  return (
    <>
      <select
        className="chip"
        value=""
        aria-label="Add to meal plan"
        onChange={(e) => {
          const day = e.target.value;
          if (day) addToPlan(day, recipeId, servings).then(() => setPlanned(day)).catch((err: Error) => setError(err.message));
        }}
      >
        <option value="">Add to plan…</option>
        {nextDays().map((d) => (
          <option key={d} value={d}>{dayLabel(d)}</option>
        ))}
      </select>
      {error && <span className="error small">{error}</span>}
    </>
  );
}
