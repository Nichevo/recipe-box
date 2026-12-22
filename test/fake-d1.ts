import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** A small D1 stand-in over SQLite, with the app's migrations applied. `queries` counts trips to the database. */
export function fakeD1() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(join("migrations", f), "utf8"));
  const count = { queries: 0 };
  const prep = (sql: string, args: unknown[] = []) => {
    const all = () => ({ results: db.prepare(sql).all(...(args as never[])) });
    return {
      bind: (...a: unknown[]) => prep(sql, a),
      all: async () => (count.queries++, all()),
      first: async () => (count.queries++, db.prepare(sql).get(...(args as never[])) ?? null),
      run: async () => (count.queries++, db.prepare(sql).run(...(args as never[]))),
      now: all
    };
  };
  const d1 = {
    prepare: (sql: string) => prep(sql),
    batch: async (stmts: { now: () => unknown }[]) => (count.queries++, stmts.map((s) => s.now()))
  };
  return { sqlite: db, count, d1: d1 as unknown as D1Database };
}
