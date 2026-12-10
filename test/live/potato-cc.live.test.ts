// M00.T08 (live): a client_credentials call to real Potato returns an access_token.
// Skips until the non-production Potato app's credentials are in .env (M00.06).
import { describe, expect, it } from "vitest";
import { loadFactoryEnv, missingEnv } from "../support/env.js";

loadFactoryEnv();
const NAMES = ["POTATO_CLIENT_ID", "POTATO_CLIENT_SECRET", "POTATO_BASE_URL"] as const;
const ready = missingEnv(NAMES).length === 0;

function env(name: (typeof NAMES)[number]): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

describe.skipIf(!ready)("M00.T08 Potato client_credentials (live)", () => {
  it("POST /auth/token with grant_type=client_credentials returns access_token", async () => {
    const base = env("POTATO_BASE_URL").replace(/\/$/, "");
    const discovery = (await (await fetch(`${base}/.well-known/openid-configuration`)).json()) as {
      token_endpoint: string;
    };
    expect(discovery.token_endpoint).toBe(`${base}/auth/token`);

    // client_secret_post, as listed in token_endpoint_auth_methods_supported.
    const res = await fetch(discovery.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: env("POTATO_CLIENT_ID"),
        client_secret: env("POTATO_CLIENT_SECRET"),
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { access_token?: unknown };
    expect(typeof body.access_token).toBe("string");
    expect(body.access_token).not.toBe("");
  });
});
