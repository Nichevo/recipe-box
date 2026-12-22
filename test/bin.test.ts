import { describe, expect, it } from "vitest";
import { emptyOldFromBin } from "../worker/bin";
import type { Env } from "../worker/env";
import { plan } from "../worker/routes/plan";
import { recipes } from "../worker/routes/recipes";
import { fakeD1 } from "./fake-d1";

function setup() {
  const f = fakeD1();
  const removed: string[] = [];
  const env = { DB: f.d1, PHOTOS: { delete: async (keys: string[]) => void removed.push(...keys) } } as unknown as Env;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await recipes.request(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...f, env, removed, call };
}

describe("the bin", () => {
  it("hides a deleted recipe everywhere, and brings it back whole", async () => {
    const { sqlite, env, call } = setup();
    const id = (await call("POST", "/", { title: "Soup", ingredients_text: "1 onion", import_key: "k1" })).body.id as string;
    sqlite.prepare("INSERT INTO meal_plan (id, day, recipe_id) VALUES ('m', '2026-12-21', ?)").run(id);
    const meals = async () => ((await (await plan.request("/?from=2026-12-21&days=7", {}, env)).json()) as any).length ?? 0;
    await call("DELETE", `/${id}`);
    expect((await call("GET", "/")).body).toEqual([]);
    expect(await meals()).toBe(0);
    expect((await call("GET", "/bin")).body).toMatchObject([{ id, title: "Soup" }]);
    expect((await call("GET", `/${id}`)).body.deleted_at).toBeTruthy();
    expect((await call("PUT", `/${id}`, { title: "Soup 2" })).status).toBe(409);
    expect((await call("POST", `/${id}/restore`)).status).toBe(200);
    expect((await call("GET", "/")).body).toMatchObject([{ id }]);
    expect(await meals()).toBe(1);
    expect((await call("GET", "/bin")).body).toEqual([]);
    // Importing it again after deleting it brings it back too.
    await call("DELETE", `/${id}`);
    expect((await call("POST", "/", { title: "Soup", import_key: "k1" })).body).toEqual({ id, existing: true });
    expect((await call("GET", "/")).body).toHaveLength(1);
  });

  it("only removes for good what is in the bin, and at night only after 30 days", async () => {
    const { sqlite, env, removed, call } = setup();
    for (const [id, days] of [["live", null], ["new", 29], ["old", 31]] as const) {
      sqlite.exec(`INSERT INTO recipes (id, title, deleted_at) VALUES ('${id}', '${id}', ${days === null ? "NULL" : `strftime('%Y-%m-%dT%H:%M:%fZ','now','-${days} days')`})`);
      sqlite.exec(`INSERT INTO photos (id, recipe_id, r2_key, kind) VALUES ('p-${id}', '${id}', 'key-${id}', 'hero')`);
    }
    await call("DELETE", "/live/forever");
    await emptyOldFromBin(env);
    expect(sqlite.prepare("SELECT id FROM recipes ORDER BY id").all()).toEqual([{ id: "live" }, { id: "new" }]);
    expect(removed).toEqual(["key-old"]);
    await call("DELETE", "/new/forever");
    expect(sqlite.prepare("SELECT id FROM recipes").all()).toEqual([{ id: "live" }]);
    expect(removed).toEqual(["key-old", "key-new"]);
  });
});

describe("two people editing", () => {
  it("refuses a save based on an older version, unless it's meant", async () => {
    const { sqlite, call } = setup();
    const id = (await call("POST", "/", { title: "Cake" })).body.id as string;
    const base = (await call("GET", `/${id}`)).body.updated_at as string;
    expect((await call("PUT", `/${id}`, { title: "Mine", base_updated_at: base })).status).toBe(200);
    sqlite.exec("UPDATE recipes SET updated_at = '2099-01-01T00:00:00.000Z'");
    const late = await call("PUT", `/${id}`, { title: "Theirs", base_updated_at: base });
    expect(late).toMatchObject({ status: 409, body: { conflict: true } });
    expect((await call("GET", `/${id}`)).body.title).toBe("Mine");
    expect((await call("PUT", `/${id}`, { title: "Theirs" })).status).toBe(200);
  });
});
