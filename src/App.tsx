import { useEffect, useState } from "react";
import { ErrorBoundary } from "./ErrorBoundary";
import type { DisplayMode } from "../shared/units";
import { checkSession, getSettings, putSettings, SAVED_COPY_EVENT, SIGN_IN_EVENT, SIGN_IN_URL } from "./api";
import { AddChooser } from "./pages/AddChooser";
import { Browse } from "./pages/Browse";
import { EditRecipe } from "./pages/EditRecipe";
import { ImportNotion } from "./pages/ImportNotion";
import { AddLink } from "./pages/AddLink";
import { AddScan } from "./pages/AddScan";
import { AddDraft } from "./pages/AddDraft";
import { Settings } from "./pages/Settings";
import { PantryPage } from "./pages/Pantry";
import { FridgeScan } from "./pages/FridgeScan";
import { Links } from "./pages/Links";
import { RecipePage } from "./pages/RecipePage";
import { PlanPage } from "./pages/Plan";
import { FindOnline } from "./pages/FindOnline";
import { Fodmap } from "./pages/Fodmap";
import { Tidy } from "./pages/Tidy";
import { Bin } from "./pages/Bin";
import { takeShareTarget, useRoute } from "./router";
import { sendPending } from "./ticks";

takeShareTarget();

const UNITS_KEY = "units.display";
/** How long to trust the last sign-in check when the app is brought back to the front. */
const CHECK_EVERY = 5 * 60_000;

function readLocalUnits(): DisplayMode {
  try {
    const v = localStorage.getItem(UNITS_KEY);
    if (v === "metric" || v === "imperial" || v === "as_written") return v;
  } catch {
    /* storage unavailable */
  }
  return "as_written";
}

export function App() {
  const route = useRoute();
  const [units, setUnits] = useState<DisplayMode>(readLocalUnits);
  const [signIn, setSignIn] = useState(false);
  const [savedCopy, setSavedCopy] = useState<string | null>(null);

  useEffect(() => {
    const show = (e: Event) => setSavedCopy((e as CustomEvent<string | null>).detail);
    window.addEventListener(SAVED_COPY_EVENT, show);
    return () => window.removeEventListener(SAVED_COPY_EVENT, show);
  }, []);

  useEffect(() => {
    const show = (e: Event) => setSignIn((e as CustomEvent<boolean>).detail);
    window.addEventListener(SIGN_IN_EVENT, show);
    // The app opens from its saved copy, so nothing would mention an expired sign-in
    // until a save failed. Check on opening, and on coming back after a while.
    let last = 0;
    const check = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine || Date.now() - last < CHECK_EVERY) return;
      last = Date.now();
      void checkSession().then((s) => {
        if (s === "unreachable") last = 0;
        if (s === "ok") void sendPending();
      });
    };
    const online = () => {
      last = 0;
      check();
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener(SIGN_IN_EVENT, show);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", online);
    };
  }, []);

  useEffect(() => {
    getSettings()
      .then((s) => {
        const v = s[UNITS_KEY];
        if (v === "metric" || v === "imperial" || v === "as_written") setUnits(v);
      })
      .catch(() => {});
  }, []);

  const changeUnits = (m: DisplayMode) => {
    setUnits(m);
    try {
      localStorage.setItem(UNITS_KEY, m);
    } catch {
      /* ignore */
    }
    putSettings({ [UNITS_KEY]: m }).catch(() => {});
  };

  const tab =
    route.page === "pantry" || route.page === "fridge"
      ? "pantry"
      : route.page === "plan"
        ? "plan"
        : ["add", "new", "import", "link", "scan", "draft", "settings", "links", "find", "fodmap", "tidy"].includes(route.page)
          ? "add"
          : "browse";

  return (
    <div className="app">
      {signIn && (
        <div className="signin-bar" role="alert">
          <span>
            Your sign-in has expired
            {savedCopy !== null ? ", so this is the copy saved on this device and may be missing new recipes" : ""}. Recipe
            edits are kept.
          </span>
          <a className="button" href={`${SIGN_IN_URL}?to=${encodeURIComponent(location.hash)}`}>
            Sign in again
          </a>
        </div>
      )}
      {savedCopy !== null && !signIn && (
        <div className="signin-bar" role="status">
          <span>
            Showing the copy saved on this device{savedCopy ? ` (${savedWhen(savedCopy)})` : ""}. Recipes added on
            other devices since then won't show here until the app reaches the server again.
          </span>
          <button type="button" className="button" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      )}
      <main className="content">
        <ErrorBoundary key={JSON.stringify(route)}>
          {route.page === "browse" && <Browse />}
          {route.page === "recipe" && <RecipePage key={route.id} id={route.id} units={units} onUnits={changeUnits} />}
          {route.page === "edit" && <EditRecipe key={route.id} id={route.id} />}
          {route.page === "new" && <EditRecipe key="new" />}
          {route.page === "add" && <AddChooser />}
          {route.page === "import" && <ImportNotion />}
          {route.page === "link" && <AddLink key={route.url ?? ""} initial={route.url} />}
          {route.page === "scan" && <AddScan />}
          {route.page === "draft" && <AddDraft />}
          {route.page === "settings" && <Settings />}
          {route.page === "pantry" && <PantryPage key={route.tab} tab={route.tab} />}
          {route.page === "fridge" && <FridgeScan />}
          {route.page === "links" && <Links />}
          {route.page === "fodmap" && <Fodmap />}
          {route.page === "tidy" && <Tidy />}
          {route.page === "bin" && <Bin />}
          {route.page === "plan" && <PlanPage key={route.tab} tab={route.tab} />}
          {route.page === "find" && <FindOnline key={route.query ?? ""} initial={route.query} />}
        </ErrorBoundary>
      </main>
      <nav className="tabs" aria-label="Main">
        <a className={tab === "browse" ? "active" : ""} href="#/">Browse</a>
        <a className={tab === "plan" ? "active" : ""} href="#/plan">Plan</a>
        <a className={tab === "pantry" ? "active" : ""} href="#/pantry">Pantry</a>
        <a className={tab === "add" ? "active" : ""} href="#/add">Add</a>
      </nav>
    </div>
  );
}

function savedWhen(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? `from ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} today`
    : `from ${d.toLocaleDateString([], { month: "short", day: "numeric" })}`;
}
