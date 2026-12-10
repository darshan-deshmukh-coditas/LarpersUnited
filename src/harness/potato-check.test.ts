import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { checkPotatoCredentials, potatoEnvironment } from "./potato-check.js";
import { registeredChecks, resetRegistry } from "./registry.js";
import { registerLoginCheck } from "./login-report.js";
import { registerBundleSecretCheck } from "./bundle-secret.js";
import type { LoginTarget } from "./login-target.js";

const servers: http.Server[] = [];
afterEach(async () => {
  resetRegistry();
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function fake(status: number, body: unknown): Promise<string> {
  const server = http.createServer((_req, res) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

const creds = (base: string, extra: Record<string, string> = {}): Record<string, string> => ({
  POTATO_CLIENT_ID: "id",
  POTATO_CLIENT_SECRET: "super-secret-xyz",
  POTATO_BASE_URL: base,
  ...extra,
});

describe("M05.T17 checkPotatoCredentials", () => {
  it("returns ok:false with a clear error on a 401, and never throws", async () => {
    const result = await checkPotatoCredentials(
      creds(await fake(401, { error: "invalid_client" }), { ENV: "dev" }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/401/);
    expect(JSON.stringify(result)).not.toContain("super-secret-xyz");
  });

  it("returns ok:false when the server cannot be reached", async () => {
    const result = await checkPotatoCredentials(creds("http://127.0.0.1:1"), { timeoutMs: 2000 });
    expect(result).toMatchObject({ ok: false, checked: true });
    expect(result.error).toMatch(/Could not reach/);
  });

  it("returns ok:false when .env is missing a value", async () => {
    const result = await checkPotatoCredentials({ POTATO_BASE_URL: "http://x" });
    expect(result).toMatchObject({ ok: false, checked: false });
    expect(result.error).toContain("POTATO_CLIENT_ID");
  });

  it("returns ok:true and the environment from ENV when Potato answers with an access_token", async () => {
    const base = await fake(200, { access_token: "abc.def.ghi" });
    expect(await checkPotatoCredentials(creds(base, { ENV: "dev" }))).toEqual({
      ok: true,
      checked: true,
      environment: "non-production",
    });
    expect((await checkPotatoCredentials(creds(base))).environment).toBe("unknown");
  });

  it("refuses production credentials (AUTH-09) without calling Potato", async () => {
    const result = await checkPotatoCredentials(creds("http://127.0.0.1:1", { ENV: "prod" }));
    expect(result).toMatchObject({ ok: false, checked: false, environment: "production" });
  });

  it("maps ENV to an environment", () => {
    expect(potatoEnvironment({ ENV: "DEV" })).toBe("non-production");
    expect(potatoEnvironment({ ENV: "prod" })).toBe("production");
    expect(potatoEnvironment({ ENV: "staging" })).toBe("unknown");
    expect(potatoEnvironment({})).toBe("unknown");
  });
});

describe("M05.T19 services off and stub", () => {
  const target = {
    appUrl: "http://localhost:1",
    protectedPage: "/d",
    protectedApi: "/api",
  } as unknown as LoginTarget;

  it("with potato off no Potato check is registered", () => {
    registerLoginCheck("off", target);
    registerBundleSecretCheck("off", { dir: "." });
    expect(registeredChecks()).toEqual([]);
  });

  it("with stub the credential check is skipped and reported as not checked, not as a failure", async () => {
    const result = await checkPotatoCredentials({}, { mode: "stub" });
    expect(result).toMatchObject({ ok: true, checked: false });
    expect(result.note).toBe("not checked: no credentials");
    expect(result.error).toBeUndefined();
  });

  it("with off the check makes no call", async () => {
    expect(await checkPotatoCredentials(creds("http://127.0.0.1:1"), { mode: "off" })).toMatchObject({
      ok: true,
      checked: false,
    });
  });
});
