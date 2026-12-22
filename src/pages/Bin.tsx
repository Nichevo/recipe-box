import { useEffect, useState } from "react";
import { binnedRecipes, deleteForever, photoUrl, restoreRecipe, type BinnedRecipe } from "../api";

/** Whole days until a deleted recipe goes for good. */
export function daysLeft(goneAt: string, now = Date.now()): string {
  const days = Math.ceil((Date.parse(goneAt) - now) / 86400_000);
  return days <= 1 ? "goes for good tonight" : `goes for good in ${days} days`;
}

/** Deleted recipes, to put back or remove for good. */
export function Bin() {
  const [list, setList] = useState<BinnedRecipe[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState<BinnedRecipe | null>(null);
  const load = () => binnedRecipes().then(setList).catch((e: Error) => setError(e.message));
  useEffect(() => void load(), []);

  const act = async (r: BinnedRecipe, run: (id: string) => Promise<unknown>) => {
    setError(null);
    try {
      await run(r.id);
      setRestored(run === restoreRecipe ? r : null);
    } catch (e) {
      setError((e as Error).message);
    }
    void load();
  };

  return (
    <section className="form">
      <a className="back" href="#/">← Recipes</a>
      <h1>Bin</h1>
      <p className="muted">Deleted recipes stay here for 30 days, with their photos and cook log, in case you change your mind.</p>
      {error && <p className="error">{error}</p>}
      {restored && (
        <p className="notice">
          <a href={`#/recipe/${encodeURIComponent(restored.id)}`}>{restored.title}</a> is back in your recipes.
        </p>
      )}
      {!list ? (
        !error && <p className="muted">Loading…</p>
      ) : !list.length ? (
        <p className="muted">The bin is empty.</p>
      ) : (
        <ul className="makeable">
          {list.map((r) => (
            <li key={r.id}>
              {r.hero_photo_id ? <img src={photoUrl(r.hero_photo_id)} alt="" loading="lazy" /> : <span className="thumb" />}
              <div className="body">
                <strong>{r.title}</strong>
                <span className="muted small">
                  Deleted {new Date(r.deleted_at).toLocaleDateString()}, {daysLeft(r.gone_at)}
                </span>
                <div className="row">
                  <button className="button" onClick={() => void act(r, restoreRecipe)}>Restore</button>
                  <button
                    className="link small"
                    onClick={() => {
                      if (confirm(`Delete "${r.title}" and its photos for good? This can't be undone.`)) void act(r, deleteForever);
                    }}
                  >
                    Delete for good
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
