import type { FodmapRating, RecipeInput } from "../shared/types";
import type { DisplayMode } from "../shared/units";
import type { WebRecipe } from "../shared/web-recipe";
import type { Nutrition, RecipeDraft } from "../shared/ai-recipe";
import type { Aisle } from "../shared/shopping";
import type { Meal } from "../shared/plan";

export interface RecipeSummary {
  id: string;
  title: string;
  summary: string | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  fodmap_rating: FodmapRating | null;
  hero_photo_id: string | null;
  starred_at: string | null;
  net_carbs: number | null;
  rating: number | null;
  last_cooked: string | null;
  tags: string[];
}

export interface Tag {
  name: string;
  kind: "diet" | "course" | "cuisine" | "custom";
  /** Number of recipes with this tag. */
  count?: number;
}

export interface IngredientRow {
  id: string;
  position: number;
  section: string | null;
  quantity: number | null;
  quantity_max: number | null;
  unit: string | null;
  preparation: string | null;
  original_text: string;
  item_name: string | null;
  item_fodmap: FodmapRating | null;
  fodmap_fructans?: number;
  fodmap_gos?: number;
  fodmap_lactose?: number;
  fodmap_fructose?: number;
  fodmap_polyols?: number;
  item_fodmap_serving?: string | null;
  item_fodmap_swap?: string | null;
}

export interface StepRow {
  id: string;
  position: number;
  text: string;
  photo_id: string | null;
}

export interface RecipeDetail {
  id: string;
  starred_at: string | null;
  title: string;
  summary: string | null;
  servings: number | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  source_url: string | null;
  source_name: string | null;
  hero_photo_id: string | null;
  fodmap_rating: FodmapRating | null;
  fodmap_override: number;
  notes: string | null;
  ingredients: IngredientRow[];
  steps: StepRow[];
  tags: Tag[];
  photos: { id: string; kind: "hero" | "step" | "original_page" | "gallery" }[];
  nutrition: Nutrition | null;
  nutrition_at: string | null;
  updated_at: string;
  /** Set while the recipe is in the bin. */
  deleted_at: string | null;
  rating: number | null;
  log: CookLogEntry[];
}

export interface CookLogEntry {
  id: string;
  cooked_on: string;
  rating: number | null;
  note: string | null;
}

/** Fired when the Cloudflare Access sign-in is found to have expired (detail true) or to be fine (detail false). */
export const SIGN_IN_EVENT = "recipe-box:sign-in";
/** A real page load through the sign-in, which then comes back to the app. */
export const SIGN_IN_URL = "/api/signin";

/**
 * Fired with the time a saved copy was made (detail: ISO string, or "" if unknown)
 * when an answer came from this device instead of the server, and with detail
 * null when the server answers again. A saved recipe list can be missing recipes
 * added on other devices since, so the app says so.
 */
export const SAVED_COPY_EVENT = "recipe-box:saved-copy";
const announceSaved = (savedAt: string | null) =>
  window.dispatchEvent(new CustomEvent(SAVED_COPY_EVENT, { detail: savedAt }));

const announce = (expired: boolean) => window.dispatchEvent(new CustomEvent(SIGN_IN_EVENT, { detail: expired }));

export type Session = "ok" | "expired" | "unreachable";
let checking: Promise<Session> | null = null;

/**
 * Is the sign-in still good? Cloudflare Access answers an expired one with a
 * redirect to its sign-in page. A normal fetch reports that exactly like a lost
 * connection, so ask without following redirects, which tells the two apart.
 */
export function checkSession(): Promise<Session> {
  checking ??= (async (): Promise<Session> => {
    try {
      const res = await fetch("/api/health", {
        credentials: "same-origin",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(10_000)
      });
      const expired = res.type === "opaqueredirect" || res.status === 401;
      announce(expired);
      return expired ? "expired" : "ok";
    } catch {
      return "unreachable";
    }
  })().finally(() => (checking = null));
  return checking;
}

/** A failed request. `reached` is false when it never got to the app (no signal, or signed out). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly reached: boolean,
    readonly body: unknown = null
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", ...init }).catch(() => null);
  const body: unknown = res ? await res.json().catch(() => null) : null;
  if (res?.ok && body !== null) {
    if (res.headers.get("X-Saved-Copy")) {
      const date = new Date(res.headers.get("Date") ?? "");
      announceSaved(Number.isNaN(date.getTime()) ? "" : date.toISOString());
      // Find out why the server didn't answer, so an expired sign-in shows its bar.
      if (navigator.onLine) void checkSession();
    } else if (res.headers.get("Content-Type")?.includes("json")) {
      announceSaved(null);
    }
    return body as T;
  }
  if (res?.status === 401) {
    announce(true);
    throw new ApiError("Your sign-in has expired. Sign in again to keep going.", false, body);
  }
  // "unreachable" is the service worker's answer when there's no network and no saved copy.
  const failed = body as { error?: string; unreachable?: boolean } | null;
  if (res && !res.ok && !failed?.unreachable) throw new ApiError(failed?.error ?? `${res.status} ${res.statusText}`, true, body);

  const session = navigator.onLine ? await checkSession() : "unreachable";
  if (session === "expired") throw new ApiError("Your sign-in has expired. Sign in again to keep going.", false);
  // Only a blip: reading again is always safe.
  if (session === "ok" && !init?.method && !retried) return request<T>(path, init, true);
  if (session === "ok") throw new ApiError("That didn't go through. Please try again.", false);
  const where = navigator.onLine ? "Can't reach the app right now. Check your connection and try again." : "You're offline.";
  throw new ApiError(failed?.unreachable ? `${where} This isn't saved on this device yet.` : where, false);
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
});

export function listRecipes(params: { q?: string; tags?: string[]; fodmap?: string; maxNetCarbs?: string }) {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  for (const t of params.tags ?? []) sp.append("tag", t);
  if (params.fodmap) sp.set("fodmap", params.fodmap);
  if (params.maxNetCarbs) sp.set("max_net_carbs", params.maxNetCarbs);
  return request<RecipeSummary[]>(`/api/recipes?${sp}`);
}

export const listTags = () => request<Tag[]>("/api/tags");
export const getRecipe = (id: string) => request<RecipeDetail>(`/api/recipes/${encodeURIComponent(id)}`);
export const createRecipe = (r: RecipeInput) => request<{ id: string }>("/api/recipes", json("POST", r));
/** base_updated_at is the version that was edited: if someone has saved it since, this fails with `conflict`. */
export const updateRecipe = (id: string, r: RecipeInput & { base_updated_at?: string }) =>
  request<{ id: string }>(`/api/recipes/${encodeURIComponent(id)}`, json("PUT", r));
export const deleteRecipe = (id: string) =>
  request<{ ok: true }>(`/api/recipes/${encodeURIComponent(id)}`, { method: "DELETE" });

export interface BinnedRecipe {
  id: string;
  title: string;
  hero_photo_id: string | null;
  deleted_at: string;
  gone_at: string;
}
export const binnedRecipes = () => request<BinnedRecipe[]>("/api/recipes/bin");
export const restoreRecipe = (id: string) => request<{ ok: true }>(`/api/recipes/${encodeURIComponent(id)}/restore`, { method: "POST" });
export const deleteForever = (id: string) => request<{ ok: true }>(`/api/recipes/${encodeURIComponent(id)}/forever`, { method: "DELETE" });

export const starRecipe = (id: string, starred: boolean) =>
  request<{ ok: true }>(`/api/recipes/${encodeURIComponent(id)}/star`, json("PUT", { starred }));
export const logCook = (id: string, e: { cooked_on: string; rating: number | null; note: string | null }) =>
  request<{ id: string }>(`/api/recipes/${encodeURIComponent(id)}/log`, json("POST", e));
export const deleteCookLog = (id: string, logId: string) =>
  request<{ ok: true }>(`/api/recipes/${encodeURIComponent(id)}/log/${encodeURIComponent(logId)}`, { method: "DELETE" });
export const photoUrl = (id: string) => `/api/photos/${encodeURIComponent(id)}`;

export async function uploadPhoto(file: Blob, kind: string, width?: number, height?: number) {
  const form = new FormData();
  form.set("file", file, "photo");
  form.set("kind", kind);
  if (width) form.set("width", String(width));
  if (height) form.set("height", String(height));
  return request<{ id: string }>("/api/photos", { method: "POST", body: form });
}

export const photoFromUrl = (url: string, kind: string) =>
  request<{ id: string }>("/api/photos/from-url", json("POST", { url, kind }));
export const readLink = (url: string) =>
  request<{ recipe: WebRecipe; existing: { id: string; title: string } | null }>("/api/import/url", json("POST", { url }));
export const importedKeys = () => request<string[]>("/api/recipes/import-keys");

export interface Settings {
  "units.display"?: DisplayMode;
  [key: string]: string | undefined;
}
export const getSettings = () => request<Settings>("/api/settings");
export const putSettings = (s: Settings) => request<{ ok: true }>("/api/settings", json("PUT", s));

export interface AiStatus {
  /** How recipe search runs, or null when it can't. */
  search: "ollama+brave" | "claude" | "brave" | null;
  claude: { enabled: boolean; configured: boolean };
  ollama: { enabled: boolean; configured: boolean; model: string };
  fallbackToClaude: boolean;
  available: boolean;
}
export interface AiResult {
  draft: RecipeDraft;
  provider: "claude" | "ollama";
}
export const aiStatus = () => request<AiStatus>("/api/ai/status");
export function aiScan(pages: Blob[]) {
  const form = new FormData();
  pages.forEach((p, i) => form.append("file", p, `page-${i + 1}.jpg`));
  return request<AiResult & { photo_ids: string[] }>("/api/ai/scan", { method: "POST", body: form });
}
export const aiDraft = (prompt: string) => request<AiResult>("/api/ai/draft", json("POST", { prompt }));
export const aiNutrition = (id: string) => request<Nutrition>(`/api/ai/nutrition/${encodeURIComponent(id)}`, { method: "POST" });
export const withoutNutrition = () => request<{ id: string; title: string }[]>("/api/recipes/without-nutrition");
export const aiTidy = (id: string) => request<AiResult>(`/api/ai/tidy/${encodeURIComponent(id)}`, { method: "POST" });
export interface TidyCandidate {
  id: string;
  title: string;
  reasons: string[];
  source_url: string | null;
  ingredients: number;
  steps: number;
  photos: number;
}
export const needsTidy = () => request<TidyCandidate[]>("/api/recipes/needs-tidy");
export const aiScanRecipe = (id: string) =>
  request<AiResult>(`/api/ai/scan-recipe/${encodeURIComponent(id)}`, { method: "POST" });

// Groceries, pantry and shopping list
export type PantryState = "have" | "likely" | "out" | "staple" | "unknown";
export interface GroceryStatus {
  configured: boolean;
  purchases: number;
  latestPurchase: string | null;
  nextRow: number;
  syncedAt: string | null;
}
export interface PantryEntry {
  name: string;
  category: string | null;
  lastBought: string | null;
  state: PantryState;
  manual: "have" | "out" | "staple" | null;
  source: "manual" | "photo" | null;
}
export interface RecipeKitchen {
  ingredients: { id: string; name: string | null; grocery_item: string | null; state: PantryState; cost: number | null }[];
  cost: number | null;
  priced: number;
  total: number;
}
export interface ShoppingItem {
  id: string;
  text: string;
  name: string | null;
  done: number;
  aisle: Aisle;
  /** The recipes it's for. */
  recipes: string[];
}

export const groceryStatus = () => request<GroceryStatus>("/api/grocery/status");
export const grocerySync = (from: number) =>
  request<{ imported: number; next: number; done: boolean }>("/api/grocery/sync", json("POST", { from }));
export const groceryItems = () => request<{ item: string; category: string | null; last: string }[]>("/api/grocery/items");
export const linkIngredient = (ingredient: string, grocery_item: string | null | "auto") =>
  request<{ ok: true }>("/api/grocery/link", json("PUT", { ingredient, grocery_item }));

export const getPantry = () => request<PantryEntry[]>("/api/pantry");
export const setPantry = (items: { name: string; status: "have" | "out" | "staple" | null }[], source?: "photo") =>
  request<{ ok: true }>("/api/pantry", json("PUT", { items, source }));
export const recipeKitchen = (id: string) => request<RecipeKitchen>(`/api/pantry/recipe/${encodeURIComponent(id)}`);
export function scanPantry(photos: Blob[]) {
  const form = new FormData();
  photos.forEach((p, i) => form.append("file", p, `photo-${i + 1}.jpg`));
  return request<{ items: { name: string; known_name: string | null }[]; provider: string }>("/api/pantry/scan", { method: "POST", body: form });
}

/** New lines on the shopping list, and lines that had an amount added. */
export interface AddedToList {
  added: number;
  updated: number;
}
export function addedNote({ added, updated }: AddedToList): string {
  if (!added && !updated) return "Already on the shopping list.";
  const amounts = `the amount of ${updated} thing${updated === 1 ? "" : "s"} already there`;
  if (!updated) return `Added ${added} to the shopping list.`;
  return added ? `Added ${added} to the shopping list, and updated ${amounts}.` : `Updated ${amounts}.`;
}
export const getShopping = () => request<ShoppingItem[]>("/api/shopping");
export const addShopping = (items: { text: string; name?: string | null; recipe_id?: string }[]) =>
  request<AddedToList>("/api/shopping", json("POST", { items }));
export const tickShopping = (id: string, done: boolean) => request<{ ok: true }>(`/api/shopping/${encodeURIComponent(id)}`, json("PUT", { done }));
export const removeShopping = (id: string) => request<{ ok: true }>(`/api/shopping/${encodeURIComponent(id)}`, { method: "DELETE" });
export const clearShoppingDone = () => request<{ ok: true }>("/api/shopping/done", { method: "DELETE" });

/** Sync the whole grocery sheet, chunk by chunk. */
export async function syncAllGroceries(onProgress?: (row: number) => void) {
  let from = 2;
  for (let i = 0; i < 100; i++) {
    const r = await grocerySync(from);
    onProgress?.(r.next);
    if (r.done) return r;
    from = r.next;
  }
  throw new Error("The sheet is larger than expected");
}
export const ingredientLinks = () =>
  request<{ name: string; grocery_item: string | null; manual: number; recipes: number }[]>("/api/grocery/links");

// Meal plan and "what can I make?"
export interface PlanEntry {
  id: string;
  day: string;
  meal: Meal;
  recipe_id: string | null; // null for a typed entry such as "Out to dinner"
  note: string | null;
  servings: number | null;
  title: string; // the recipe's title, or the typed note
  hero_photo_id: string | null;
  recipe_servings: number | null;
}
export interface Makeable {
  id: string;
  title: string;
  hero_photo_id: string | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  starred_at: string | null;
  have: number;
  total: number;
  missing: string[];
  cost: number | null;
}
export const getPlan = (from: string, days = 7) => request<PlanEntry[]>(`/api/plan?from=${from}&days=${days}`);
export const addToPlan = (day: string, recipe_id: string, servings?: number | null, meal?: Meal) =>
  request<{ id: string }>("/api/plan", json("POST", { day, recipe_id, servings, meal }));
/** A meal with no recipe: "Out to dinner", "Leftovers", "Fruit". */
export const addNoteToPlan = (day: string, meal: Meal, note: string) =>
  request<{ id: string }>("/api/plan", json("POST", { day, meal, note }));
export const updatePlan = (id: string, p: { day?: string; meal?: Meal; servings?: number | null; note?: string }) =>
  request<{ ok: true }>(`/api/plan/${encodeURIComponent(id)}`, json("PUT", p));
export const removeFromPlan = (id: string) => request<{ ok: true }>(`/api/plan/${encodeURIComponent(id)}`, { method: "DELETE" });
export const planShopping = (from: string, days = 7) =>
  request<{ key: string; text: string; recipes: string[] }[]>(`/api/plan/shopping?from=${from}&days=${days}`);
export const addPlanShopping = (from: string, days = 7) =>
  request<AddedToList>(`/api/plan/shopping?from=${from}&days=${days}`, { method: "POST" });
export interface UseUp {
  /** days left; 0 or less is past its usual time. */
  items: { name: string; days: number; lastBought: string | null }[];
  /** uses: lower-case names of the items each recipe uses. */
  recipes: (Makeable & { uses: string[] })[];
}
export const useItUp = () => request<UseUp>("/api/plan/use-up");
export const whatCanIMake = () => request<Makeable[]>("/api/plan/suggest");

// Finding recipes on the web
export interface FoundRecipe {
  title: string;
  url: string;
  site: string;
  summary: string;
  minutes: number | null;
}
export interface FindResult {
  options: FoundRecipe[];
  via?: "claude" | "ollama" | "brave";
  mine: { id: string; title: string }[];
}
/** Errors carry the matching saved recipes and a plain web search link to fall back on. */
export async function findRecipes(query: string): Promise<FindResult & { error?: string; searchUrl?: string }> {
  try {
    return await request<FindResult>("/api/ai/find", json("POST", { query }));
  } catch (e) {
    const body = (e instanceof ApiError ? e.body : null) as Partial<FindResult & { searchUrl: string }> | null;
    return { options: [], mine: body?.mine ?? [], error: (e as Error).message, searchUrl: body?.searchUrl };
  }
}

// Dropbox backup
export interface BackupStatus {
  configured: boolean;
  connected: boolean;
  lastRun: string | null;
  lastError: string | null;
  photosTotal: number;
  photosLeft: number;
  redirectUri: string;
}
export const backupStatus = () => request<BackupStatus>("/api/backup/status");
export const runBackup = (force = false) =>
  request<{ data: boolean; photos: number; photosLeft: number }>("/api/backup/run", json("POST", { force }));
export const disconnectDropbox = () => request<{ ok: true }>("/api/backup/dropbox/disconnect", { method: "POST" });
// FODMAP ratings of ingredients
export type FodmapGroup = "fructans" | "gos" | "lactose" | "fructose" | "polyols";
export interface FodmapItem {
  id: string;
  name: string;
  rating: FodmapRating | null;
  groups: FodmapGroup[];
  serving: string | null;
  swap: string | null;
  source: "guide" | "ai" | "manual" | null;
  recipes: number;
}
export const fodmapItems = () => request<FodmapItem[]>("/api/fodmap/items");
export const setFodmapItem = (id: string, rating: FodmapRating | null, swap?: string) =>
  request<{ ok: true }>(`/api/fodmap/item/${encodeURIComponent(id)}`, json("PUT", { rating, swap }));
export const fodmapAi = () => request<{ checked: number; rated: number }>("/api/fodmap/ai", { method: "POST" });
