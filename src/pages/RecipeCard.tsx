import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cardText, recipeCard, type Card } from "../../shared/recipe-text";
import type { DisplayMode } from "../../shared/units";
import { photoUrl, type RecipeDetail } from "../api";

/** Print (or save as PDF) and share buttons for a recipe, using the units and servings on screen. */
export function PrintAndShare({ recipe, units, factor }: { recipe: RecipeDetail; units: DisplayMode; factor: number }) {
  const [note, setNote] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const card = recipeCard(recipe, units, factor);
  const hero = recipe.hero_photo_id;

  // Have the photo ready before Share is tapped: phones refuse to open the share menu after a wait.
  useEffect(() => {
    setPhoto(null);
    if (!hero || !navigator.canShare) return;
    let live = true;
    fetch(photoUrl(hero), { credentials: "same-origin" })
      .then(async (res) => {
        const blob = res.ok ? await res.blob() : null;
        if (live && blob?.type.startsWith("image/")) setPhoto(new File([blob], `recipe.${blob.type.split("/")[1]!.replace("jpeg", "jpg")}`, { type: blob.type }));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hero]);

  const share = async () => {
    setNote(null);
    const text = cardText(card);
    const plain: ShareData = { title: card.title, text };
    const full: ShareData = photo ? { ...plain, files: [photo] } : plain;
    try {
      if (navigator.share) {
        await navigator.share(photo && navigator.canShare(full) ? full : plain);
        return;
      }
      await navigator.clipboard.writeText(text);
      setNote("Copied. Paste it into a message or email.");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setNote("Couldn't share it from this browser.");
    }
  };

  return (
    <>
      <button className="button" onClick={() => window.print()}>Print</button>
      <button className="button" onClick={() => void share()}>Share</button>
      {note && <span className="muted small">{note}</span>}
      {createPortal(<PrintCard card={card} photo={hero ? photoUrl(hero) : null} />, document.body)}
    </>
  );
}

/** Only seen on paper: styles.css shows this instead of the app when printing. */
function PrintCard({ card, photo }: { card: Card; photo: string | null }) {
  return (
    <article className="print-card" aria-hidden="true">
      <header>
        <div>
          <h1>{card.title}</h1>
          {card.facts && <p className="facts">{card.facts}</p>}
          {card.summary && <p>{card.summary}</p>}
        </div>
        {photo && <img src={photo} alt="" />}
      </header>
      <div className="print-columns">
        <section>
          <h2>Ingredients</h2>
          {card.sections.map((s, i) => (
            <div key={i}>
              {s.heading && <h3>{s.heading}</h3>}
              <ul>
                {s.lines.map((l, n) => (
                  <li key={n}>{l}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
        <section>
          <h2>Method</h2>
          <ol>
            {card.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </section>
      </div>
      {card.notes && (
        <section>
          <h2>Notes</h2>
          <p className="pre">{card.notes}</p>
        </section>
      )}
      {card.source && <p className="source">From {card.source}</p>}
    </article>
  );
}
