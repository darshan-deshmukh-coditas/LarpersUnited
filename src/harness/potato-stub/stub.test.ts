import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose";
import { REPO_ROOT } from "../../../test/support/paths.js";
import { startPotatoStub, type PotatoStub } from "./index.js";

const CLIENT_ID = "stub-client";
const CLIENT_SECRET = "stub-secret-value";
const REDIRECT = "http://localhost:9999/auth/callback";
const USERS = [
  { sub: "u-1", email: "dev@coditas.com", name: "Dev One", email_verified: true },
  { sub: "u-2", email: "guest@example.com", name: "Guest", email_verified: true, allowForeign: true },
  { sub: "u-3", email: "blocked@example.com", name: "Blocked", email_verified: true },
];

let stub: PotatoStub;
beforeAll(async () => {
  stub = await startPotatoStub({
    users: USERS,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUris: [REDIRECT],
  });
});
afterAll(async () => {
  await stub.stop();
});

const challengeOf = (verifier: string): string => createHash("sha256").update(verifier).digest("base64url");

function authUrl(overrides: Record<string, string | undefined> = {}): string {
  const params: Record<string, string | undefined> = {
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    scope: "openid profile email",
    code_challenge: "x",
    code_challenge_method: "S256",
    state: "st",
    ...overrides,
  };
  const url = new URL("/auth", stub.baseUrl);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  return url.toString();
}

async function getCode(verifier: string, state = "st"): Promise<string> {
  const res = await fetch(authUrl({ code_challenge: challengeOf(verifier), state }), { redirect: "manual" });
  expect(res.status).toBe(302);
  const code = new URL(res.headers.get("location") ?? "").searchParams.get("code");
  expect(code).toBeTruthy();
  return code ?? "";
}

function token(form: Record<string, string>): Promise<Response> {
  return fetch(`${stub.baseUrl}/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
}

async function signIn(): Promise<{ access_token: string; id_token: string; refresh_token: string }> {
  const verifier = randomBytes(32).toString("base64url");
  const code = await getCode(verifier);
  const res = await token({
    grant_type: "authorization_code",
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    code,
    code_verifier: verifier,
    redirect_uri: REDIRECT,
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { access_token: string; id_token: string; refresh_token: string };
}

describe("M05.T01 GET /auth", () => {
  it("returns 400 without code_challenge or with a method other than S256", async () => {
    expect((await fetch(authUrl({ code_challenge: undefined }), { redirect: "manual" })).status).toBe(400);
    expect((await fetch(authUrl({ code_challenge_method: "plain" }), { redirect: "manual" })).status).toBe(
      400,
    );
    expect((await fetch(authUrl({ code_challenge_method: undefined }), { redirect: "manual" })).status).toBe(
      400,
    );
  });

  it("also requires state, a registered redirect_uri, response_type=code and the openid scope", async () => {
    for (const bad of [
      { state: undefined },
      { redirect_uri: "http://evil.example/cb" },
      { response_type: "token" },
      { scope: "profile" },
      { client_id: "other" },
    ]) {
      expect((await fetch(authUrl(bad), { redirect: "manual" })).status).toBe(400);
    }
  });

  it("redirects a good request to redirect_uri with code and the same state", async () => {
    const res = await fetch(authUrl({ state: "abc" }), { redirect: "manual" });
    const location = new URL(res.headers.get("location") ?? "");
    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect(location.searchParams.get("state")).toBe("abc");
    expect(location.searchParams.get("code")).toBeTruthy();
  });

  it("sends a foreign user back with access_denied unless the user is flagged allowForeign", async () => {
    stub.useUser("blocked@example.com");
    const denied = new URL((await fetch(authUrl(), { redirect: "manual" })).headers.get("location") ?? "");
    expect(denied.searchParams.get("error")).toBe("access_denied");
    expect(denied.searchParams.get("code")).toBeNull();
    stub.useUser("guest@example.com");
    const allowed = new URL((await fetch(authUrl(), { redirect: "manual" })).headers.get("location") ?? "");
    expect(allowed.searchParams.get("code")).toBeTruthy();
    stub.useUser("dev@coditas.com");
  });
});

describe("M05.T02 authorization_code exchange", () => {
  it("returns an access token, an ID token (RS256, 7 days) and an opaque refresh token", async () => {
    const tokens = await signIn();
    for (const jwt of [tokens.access_token, tokens.id_token]) {
      expect(decodeProtectedHeader(jwt).alg).toBe("RS256");
      const { payload } = await jwtVerify(jwt, createLocalJWKSet(stub.jwks), { issuer: stub.issuer });
      expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(7 * 24 * 3600);
      expect(payload.email).toBe("dev@coditas.com");
    }
    expect(tokens.refresh_token.split(".")).toHaveLength(1);
  });
});

describe("M05.T03 bad exchanges", () => {
  it("rejects a wrong code_verifier with 400 and a wrong client_secret with 401", async () => {
    const verifier = randomBytes(32).toString("base64url");
    const code = await getCode(verifier);
    const base = { grant_type: "authorization_code", client_id: CLIENT_ID, redirect_uri: REDIRECT, code };
    const badSecret = await token({ ...base, client_secret: "nope", code_verifier: verifier });
    expect(badSecret.status).toBe(401);
    const badVerifier = await token({
      ...base,
      client_secret: CLIENT_SECRET,
      code_verifier: "wrong-verifier",
    });
    expect(badVerifier.status).toBe(400);
    expect(((await badVerifier.json()) as { error: string }).error).toBe("invalid_grant");
  });

  it("makes a code single use", async () => {
    const verifier = randomBytes(32).toString("base64url");
    const code = await getCode(verifier);
    const form = {
      grant_type: "authorization_code",
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code,
      code_verifier: verifier,
    };
    expect((await token(form)).status).toBe(200);
    expect((await token(form)).status).toBe(400);
  });
});

describe("M05.T04 refresh rotation", () => {
  it("gives a new refresh token and rejects a replay of the old one", async () => {
    const first = await signIn();
    const form = { grant_type: "refresh_token", client_id: CLIENT_ID, client_secret: CLIENT_SECRET };
    const refreshed = await token({ ...form, refresh_token: first.refresh_token });
    expect(refreshed.status).toBe(200);
    const second = (await refreshed.json()) as { refresh_token: string };
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(stub.rejectReplayedRefresh).toBe(true);
    const replay = await token({ ...form, refresh_token: first.refresh_token });
    expect(replay.status).toBe(400);
    expect(((await replay.json()) as { error: string }).error).toBe("invalid_grant");
    expect((await token({ ...form, refresh_token: second.refresh_token })).status).toBe(200);
  });
});

describe("M05.T05 client_credentials", () => {
  it("returns a token with no user sub", async () => {
    const res = await token({
      grant_type: "client_credentials",
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { access_token: string; refresh_token?: string };
    const { payload } = await jwtVerify(body.access_token, createLocalJWKSet(stub.jwks), {
      issuer: stub.issuer,
    });
    expect(payload.sub).toBeUndefined();
    expect(payload.email).toBeUndefined();
    expect(body.refresh_token).toBeUndefined();
  });
});

const userinfo = (bearer?: string): Promise<Response> =>
  fetch(
    `${stub.baseUrl}/auth/userinfo`,
    bearer === undefined ? {} : { headers: { Authorization: `Bearer ${bearer}` } },
  );

describe("M05.T06 /auth/userinfo", () => {
  it("returns the profile for a valid token", async () => {
    const tokens = await signIn();
    const res = await userinfo(tokens.access_token);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      sub: "u-1",
      email: "dev@coditas.com",
      name: "Dev One",
      email_verified: true,
    });
  });

  it("returns 401 for no token, an expired, badly signed or revoked one", async () => {
    expect((await userinfo()).status).toBe(401);
    expect((await userinfo(stub.mintToken({ expired: true }))).status).toBe(401);
    expect((await userinfo(stub.mintToken({ wrongKey: true }))).status).toBe(401);
    expect((await userinfo(stub.mintToken({ issuer: "https://elsewhere.example" }))).status).toBe(401);
    const tokens = await signIn();
    await fetch(`${stub.baseUrl}/auth/logout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ refresh_token: tokens.refresh_token }),
    });
    expect((await userinfo(tokens.access_token)).status).toBe(401);
  });
});

describe("M05.T07 /auth/logout", () => {
  it("revokes the refresh token and records the call", async () => {
    const tokens = await signIn();
    const res = await fetch(`${stub.baseUrl}/auth/logout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ refresh_token: tokens.refresh_token }),
    });
    expect(res.status).toBe(200);
    const refresh = await token({
      grant_type: "refresh_token",
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: tokens.refresh_token,
    });
    expect(refresh.status).toBe(400);
    const logout = stub.calls.filter((c) => c.method === "POST" && c.path === "/auth/logout").at(-1);
    expect(logout?.bearer).toBe(tokens.access_token);
    expect(logout?.params.refresh_token).toBe(tokens.refresh_token);
  });

  it("answers 401 without a valid bearer token", async () => {
    const res = await fetch(`${stub.baseUrl}/auth/logout`, { method: "POST" });
    expect(res.status).toBe(401);
  });
});

describe("M05.T08 discovery and JWKS", () => {
  it("verifies tokens against the JWKS and lists the same issuer and endpoints", async () => {
    const config = (await (await fetch(`${stub.baseUrl}/.well-known/openid-configuration`)).json()) as Record<
      string,
      unknown
    >;
    expect(config.issuer).toBe(stub.issuer);
    expect(config.authorization_endpoint).toBe(`${stub.baseUrl}/auth`);
    expect(config.token_endpoint).toBe(`${stub.baseUrl}/auth/token`);
    expect(config.userinfo_endpoint).toBe(`${stub.baseUrl}/auth/userinfo`);
    expect(config.code_challenge_methods_supported).toEqual(["S256"]);
    const jwks = (await (await fetch(config.jwks_uri as string)).json()) as { keys: { kid: string }[] };
    expect(jwks.keys).toHaveLength(1);
    const { access_token } = await signIn();
    const { payload } = await jwtVerify(
      access_token,
      createLocalJWKSet(jwks as Parameters<typeof createLocalJWKSet>[0]),
      {
        issuer: config.issuer as string,
      },
    );
    expect(payload.sub).toBe("u-1");
  });
});

describe("M05.T09 mintToken", () => {
  const jwks = (): ReturnType<typeof createLocalJWKSet> => createLocalJWKSet(stub.jwks);

  it("makes a good token and each bad case", async () => {
    await expect(jwtVerify(stub.mintToken(), jwks(), { issuer: stub.issuer })).resolves.toBeTruthy();
    await expect(
      jwtVerify(stub.mintToken({ expired: true }), jwks(), { issuer: stub.issuer }),
    ).rejects.toThrow(/exp/);
    await expect(
      jwtVerify(stub.mintToken({ wrongKey: true }), jwks(), { issuer: stub.issuer }),
    ).rejects.toThrow(/signature/);
    await expect(
      jwtVerify(stub.mintToken({ issuer: "https://other.example" }), jwks(), { issuer: stub.issuer }),
    ).rejects.toThrow(/iss/);
  });

  it("makes a token for a foreign email", async () => {
    const { payload } = await jwtVerify(stub.mintToken({ email: "someone@gmail.com" }), jwks(), {
      issuer: stub.issuer,
    });
    expect(payload.email).toBe("someone@gmail.com");
  });
});

describe("M05.T10 test keys", () => {
  it("generates a different key for each stub start", async () => {
    const other = await startPotatoStub({
      users: USERS,
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      redirectUris: [REDIRECT],
    });
    try {
      const a = stub.jwks.keys[0] as { n: string; kid: string };
      const b = other.jwks.keys[0] as { n: string; kid: string };
      expect(a.n).not.toBe(b.n);
      expect(a.kid).not.toBe(b.kid);
    } finally {
      await other.stop();
    }
  });

  it("has no private key or key file in the repo", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    }).split("\n");
    expect(files.filter((f) => /\.(pem|key|p12|pfx)$/i.test(f))).toEqual([]);
    expect(stub.jwks.keys[0]).not.toHaveProperty("d");
  });
});
