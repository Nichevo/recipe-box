import { useEffect, useState } from "react";
import type { DisplayMode } from "../shared/units";
import { getSettings, putSettings, SIGN_IN_EVENT, SIGN_IN_URL } from "./api";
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
import { takeShareTarget, useRoute } from "./router";

takeShareTarget();

const UNITS_KEY = "units.display";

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

  useEffect(() => {
    const show = () => setSignIn(true);
    window.addEventListener(SIGN_IN_EVENT, show);
    return () => window.removeEventListener(SIGN_IN_EVENT, show);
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
          <span>Your sign-in has expired.</span>
          <a className="button" href={`${SIGN_IN_URL}?to=${encodeURIComponent(location.hash)}`}>
            Sign in again
          </a>
        </div>
      )}
      <main className="content">
        {route.page === "browse" && <Browse />}
        {route.page === "recipe" && <RecipePage id={route.id} units={units} onUnits={changeUnits} />}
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
        {route.page === "plan" && <PlanPage key={route.tab} tab={route.tab} />}
        {route.page === "find" && <FindOnline key={route.query ?? ""} initial={route.query} />}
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
