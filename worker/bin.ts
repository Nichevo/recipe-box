import type { Env } from "./env";

/** Deleted recipes wait in the bin this long before they go for good. */
export const KEEP_DAYS = 30;

export async function binRecipe(db: D1Database, id: string) {
  await db.prepare("UPDATE recipes SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND deleted_at IS NULL").bind(id).run();
}

/** Returns false if there's no such recipe. */
export async function restoreRecipe(db: D1Database, id: string): Promise<boolean> {
  return !!(await db.prepare("UPDATE recipes SET deleted_at = NULL WHERE id = ? RETURNING id").bind(id).first());
}

/** Remove recipes and their photos completely. Only ever touches recipes that are in the bin. */
export async function deleteForGood(env: Env, ids: string[]) {
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const binned = `SELECT id FROM recipes WHERE deleted_at IS NOT NULL AND id IN (${part.map(() => "?").join(",")})`;
    const { results: photos } = await env.DB.prepare(`SELECT r2_key FROM photos WHERE recipe_id IN (${binned})`).bind(...part).all<{ r2_key: string }>();
    await env.DB.prepare(`DELETE FROM recipes WHERE id IN (${binned})`).bind(...part).run();
    for (let k = 0; k < photos.length; k += 1000) await env.PHOTOS.delete(photos.slice(k, k + 1000).map((p) => p.r2_key));
  }
}

/** Nightly: remove what has been in the bin for longer than KEEP_DAYS. */
export async function emptyOldFromBin(env: Env) {
  const { results } = await env.DB.prepare(`SELECT id FROM recipes WHERE deleted_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-${KEEP_DAYS} days')`).all<{ id: string }>();
  await deleteForGood(env, results.map((r) => r.id));
}
