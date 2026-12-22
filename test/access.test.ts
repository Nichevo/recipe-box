import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireAccess } from "../worker/access";
import type { Env } from "../worker/env";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
const app = new Hono<{ Bindings: Env }>().use("*", requireAccess).get("/", (c) => c.json({ ok: true }));

let n = 0;
/** Call the app with a token, on a fresh team so keys aren't cached between tests. */
async function call(expires: string, keys: () => Promise<Response>) {
  const team = `team${++n}.example.com`;
  const fetched = vi.fn(keys);
  vi.stubGlobal("fetch", fetched);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const token = await new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(`https://${team}`).setAudience("aud").setExpirationTime(expires).sign(privateKey);
  const res = await app.request("/", { headers: { "Cf-Access-Jwt-Assertion": token } }, { ACCESS_REQUIRED: "true", ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: "aud" } as Env);
  return { status: res.status, tries: fetched.mock.calls.length };
}
const good = async () => Response.json({ keys: [jwk] });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Access check", () => {
  it("lets a valid sign-in through and refuses an expired one", async () => {
    expect((await call("1h", good)).status).toBe(200);
    expect((await call("-1h", good)).status).toBe(401);
  });
  it("doesn't call it signed out when Cloudflare's keys can't be fetched", async () => {
    expect(await call("1h", async () => new Response("busy", { status: 500 }))).toEqual({ status: 503, tries: 2 });
    expect((await call("1h", async () => Promise.reject(new TypeError("network")))).status).toBe(503);
  });
  it("tries the keys again after one failure", async () => {
    let first = true;
    const res = await call("1h", async () => (first ? ((first = false), new Response("busy", { status: 500 })) : good()));
    expect(res).toEqual({ status: 200, tries: 2 });
  });
});
