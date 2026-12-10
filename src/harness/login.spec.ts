/**
 * The 7 login tests (spec §7c, M05.05). They run against the app under test with
 * `POTATO_BASE_URL` pointing at the stub. A test that fails throws a `LoginAssertion` that says
 * what was expected and what was seen: that, the rule ID and the test number are all a coder
 * ever gets to read (see login-report.ts).
 *
 * This is plain Playwright library code, not `@playwright/test`: the integration station (M08)
 * calls `runLoginTests`.
 */
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { APIRequestContext, Browser, BrowserContext } from "playwright";
import {
  FOREIGN_USER,
  GOOD_USER,
  resolveLoginTarget,
  type LoginTarget,
  type ResolvedLoginTarget,
} from "./login-target.js";

export class LoginAssertion extends Error {
  constructor(
    readonly rule: string,
    readonly expected: string,
    readonly observed: string,
  ) {
    super(`expected ${expected}; observed ${observed}`);
    this.name = "LoginAssertion";
  }
}

export interface LoginTestDef {
  n: number;
  name: string;
  /** The first rule is used when a test fails for a reason that is not an assertion (a timeout). */
  rules: string[];
  run(t: LoginRun): Promise<void>;
}

export interface LoginOutcome {
  n: number;
  name: string;
  rules: string[];
  ok: boolean;
  /** Set when `ok` is false. */
  failure?: { rule: string; expected: string; observed: string };
}

/** What each test gets. */
export interface LoginRun {
  target: ResolvedLoginTarget;
  browser: Browser;
  url(pathname: string): string;
  /** A fresh browser context (own cookies and storage). Closed after the test. */
  context(options?: { width?: number; height?: number }): Promise<BrowserContext>;
}

const TEXT_HTML = { "Content-Type": "text/html" };

function fail(rule: string, expected: string, observed: string): never {
  throw new LoginAssertion(rule, expected, observed);
}

function expectStatus(
  rule: string,
  what: string,
  actual: number,
  ok: (s: number) => boolean,
  expected: string,
): void {
  if (!ok(actual)) fail(rule, `${what} ${expected}`, `${what} answered ${String(actual)}`);
}

const isRedirect = (s: number): boolean => s >= 300 && s < 400;
const isClientError = (s: number): boolean => s >= 400 && s < 500;

async function getNoFollow(
  api: APIRequestContext,
  url: string,
  headers?: Record<string, string>,
): Promise<{ status: number; location: string | undefined }> {
  const res = await api.get(url, { maxRedirects: 0, ...(headers ? { headers } : {}) });
  return { status: res.status(), location: res.headers()["location"] };
}

/** Begin a sign-in the way the app does: hit the start route, then Potato's `/auth`, without following the last hop. */
async function startFlow(t: LoginRun, api: APIRequestContext, rule: string): Promise<URL> {
  const start = await getNoFollow(api, t.url(t.target.loginStartPath));
  if (!isRedirect(start.status) || start.location === undefined) {
    fail(
      rule,
      `GET ${t.target.loginStartPath} redirects to Potato`,
      `status ${String(start.status)} with no redirect`,
    );
  }
  const authUrl = new URL(start.location, t.url("/"));
  if (authUrl.origin !== new URL(t.target.stub.baseUrl).origin || authUrl.pathname !== "/auth") {
    fail(
      rule,
      "a redirect to the Potato /auth endpoint",
      `a redirect to ${authUrl.origin}${authUrl.pathname}`,
    );
  }
  const auth = await getNoFollow(api, authUrl.toString());
  if (!isRedirect(auth.status) || auth.location === undefined) {
    fail(rule, "Potato to accept the sign-in request", `Potato answered ${String(auth.status)}`);
  }
  return new URL(auth.location, authUrl);
}

async function signIn(t: LoginRun, context: BrowserContext, rule: string): Promise<void> {
  t.target.stub.useUser(GOOD_USER.email);
  const page = await context.newPage();
  const res = await page.goto(t.url(t.target.protectedPage));
  const status = res?.status() ?? 0;
  if (status !== 200 || !page.url().startsWith(t.target.appUrl)) {
    fail(
      rule,
      "sign-in to end on the protected page with 200",
      `ended at ${new URL(page.url()).pathname} with status ${String(status)}`,
    );
  }
  await page.close();
}

const apiStatus = async (
  api: APIRequestContext,
  t: LoginRun,
  headers?: Record<string, string>,
): Promise<number> =>
  (
    await api.get(t.url(t.target.protectedApi), { maxRedirects: 0, ...(headers ? { headers } : {}) })
  ).status();

// 1 ---------------------------------------------------------------------------------------------
const test1: LoginTestDef = {
  n: 1,
  name: "anonymous request goes to Potato with PKCE and state; protected API returns 401",
  rules: ["AUTH-01", "AUTH-02", "UI-21"],
  async run(t) {
    const anon = await t.context();
    expectStatus(
      "AUTH-05",
      "an anonymous call to the protected API",
      await apiStatus(anon.request, t),
      (s) => s === 401,
      "returns 401",
    );

    for (const width of [375, 1440]) {
      const context = await t.context({ width });
      const page = await context.newPage();
      let seen: URL | undefined;
      // Redirect hops are not shown to page.route, so answer each app request ourselves without
      // following redirects, and stop at the hop that goes to Potato's /auth.
      const appOrigin = new URL(t.target.appUrl).origin;
      const potatoOrigin = new URL(t.target.stub.baseUrl).origin;
      await page.route(
        (url) => url.origin === appOrigin,
        async (route) => {
          // A fulfilled 3xx is not followed by the browser, so follow app-side hops here.
          let res = await route.fetch({ maxRedirects: 0 });
          let from = route.request().url();
          for (let hop = 0; hop < 6; hop++) {
            const location = res.headers()["location"];
            if (!isRedirect(res.status()) || location === undefined) break;
            const next = new URL(location, from);
            if (next.origin === potatoOrigin && next.pathname === "/auth") {
              seen ??= next;
              await route.fulfill({
                status: 200,
                headers: TEXT_HTML,
                body: "<!doctype html><title>Potato</title><h1>Login with Coditas</h1>",
              });
              return;
            }
            if (next.origin !== appOrigin) break;
            res = await page.request.get(next.toString(), { maxRedirects: 0 });
            from = next.toString();
          }
          await route.fulfill({ response: res });
        },
      );
      await page.goto(t.url(t.target.protectedPage));
      await page.waitForLoadState("networkidle").catch(() => undefined);
      if (seen === undefined) {
        const where = new URL(page.url());
        fail(
          "AUTH-01",
          "an anonymous visit to the protected page to redirect to Potato /auth",
          `stayed on ${where.pathname}`,
        );
      }
      const q = seen.searchParams;
      if (q.get("response_type") !== "code")
        fail("AUTH-01", "response_type=code", `response_type=${q.get("response_type") ?? "missing"}`);
      if (!q.get("code_challenge")) fail("AUTH-01", "a code_challenge", "no code_challenge");
      if (q.get("code_challenge_method") !== "S256")
        fail(
          "AUTH-01",
          "code_challenge_method=S256",
          `code_challenge_method=${q.get("code_challenge_method") ?? "missing"}`,
        );
      if (!q.get("state")) fail("AUTH-02", "a state value", "no state");
      const scope = new Set((q.get("scope") ?? "").split(/\s+/).filter(Boolean));
      if (!["openid", "profile", "email"].every((s) => scope.has(s))) {
        fail("AUTH-01", "scope=openid profile email", `scope=${q.get("scope") ?? "missing"}`);
      }
      if (t.target.screensDir !== undefined) {
        mkdirSync(t.target.screensDir, { recursive: true });
        await page.screenshot({
          path: path.join(t.target.screensDir, `signin-${String(width)}.png`),
          fullPage: true,
        });
      }
    }
  },
};

// 2 ---------------------------------------------------------------------------------------------
const test2: LoginTestDef = {
  n: 2,
  name: "a callback with the wrong state is rejected",
  rules: ["AUTH-02"],
  async run(t) {
    t.target.stub.useUser(GOOD_USER.email);
    for (const variant of ["wrong", "missing"] as const) {
      const context = await t.context();
      const callback = await startFlow(t, context.request, "AUTH-02");
      if (variant === "wrong") callback.searchParams.set("state", "not-the-state-we-sent");
      else callback.searchParams.delete("state");
      const res = await getNoFollow(context.request, callback.toString());
      expectStatus(
        "AUTH-02",
        `the callback with ${variant} state`,
        res.status,
        isClientError,
        "is rejected with a 4xx",
      );
      expectStatus(
        "AUTH-02",
        "the protected API after a callback with " + variant + " state",
        await apiStatus(context.request, t),
        (s) => s === 401,
        "returns 401",
      );
    }
  },
};

// 3 ---------------------------------------------------------------------------------------------
const test3: LoginTestDef = {
  n: 3,
  name: "a good callback is exchanged with the code_verifier and the protected route returns 200",
  rules: ["AUTH-01", "AUTH-03"],
  async run(t) {
    const before = t.target.stub.calls.length;
    const context = await t.context();
    await signIn(t, context, "AUTH-01");
    const exchange = t.target.stub.calls
      .slice(before)
      .find((c) => c.path === "/auth/token" && c.params["grant_type"] === "authorization_code");
    if (exchange?.status !== 200) {
      fail(
        "AUTH-01",
        "the app to exchange the code with its code_verifier",
        exchange === undefined
          ? "no code exchange reached Potato"
          : `the exchange got ${String(exchange.status)}`,
      );
    }
    expectStatus(
      "AUTH-01",
      "the protected API after sign-in",
      await apiStatus(context.request, t),
      (s) => s === 200,
      "returns 200",
    );
  },
};

// 4 ---------------------------------------------------------------------------------------------
const test4: LoginTestDef = {
  n: 4,
  name: "an expired token, a bad signature or another issuer gets 401",
  rules: ["AUTH-05"],
  async run(t) {
    const context = await t.context();
    const { stub } = t.target;
    const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });
    expectStatus(
      "AUTH-05",
      "a valid token on the protected API",
      await apiStatus(context.request, t, bearer(stub.mintToken({ email: GOOD_USER.email }))),
      (s) => s === 200,
      "returns 200",
    );
    const bad: [string, string][] = [
      ["an expired token", stub.mintToken({ email: GOOD_USER.email, expired: true })],
      ["a token with a bad signature", stub.mintToken({ email: GOOD_USER.email, wrongKey: true })],
      [
        "a token from another issuer",
        stub.mintToken({ email: GOOD_USER.email, issuer: "https://not-potato.example" }),
      ],
    ];
    for (const [label, token] of bad) {
      expectStatus(
        "AUTH-05",
        `the protected API with ${label}`,
        await apiStatus(context.request, t, bearer(token)),
        (s) => s === 401,
        "returns 401",
      );
    }
  },
};

// 5 ---------------------------------------------------------------------------------------------
const test5: LoginTestDef = {
  n: 5,
  name: "a user whose email is not @coditas.com is rejected",
  rules: ["AUTH-05"],
  async run(t) {
    const { stub } = t.target;
    const context = await t.context();
    const token = stub.mintToken({ sub: FOREIGN_USER.sub, email: FOREIGN_USER.email });
    expectStatus(
      "AUTH-05",
      "a valid token for a foreign email",
      await apiStatus(context.request, t, { Authorization: `Bearer ${token}` }),
      (s) => s === 401,
      "returns 401",
    );

    // Potato would block this user already; the stub lets them through so the app's own check is tested.
    stub.useUser(FOREIGN_USER.email);
    try {
      const flow = await t.context();
      const callback = await startFlow(t, flow.request, "AUTH-05");
      await getNoFollow(flow.request, callback.toString());
      expectStatus(
        "AUTH-05",
        "the protected API after a foreign user signs in",
        await apiStatus(flow.request, t),
        (s) => s === 401,
        "returns 401",
      );
    } finally {
      stub.useUser(GOOD_USER.email);
    }
  },
};

// 6 ---------------------------------------------------------------------------------------------
const test6: LoginTestDef = {
  n: 6,
  name: "after a refresh the app uses the new refresh token; the stub rejects the old one",
  rules: ["AUTH-06"],
  async run(t) {
    const { stub } = t.target;
    const before = stub.calls.length;
    const context = await t.context();
    await signIn(t, context, "AUTH-06");
    const first = stub.calls
      .slice(before)
      .find((c) => c.path === "/auth/token" && c.params["grant_type"] === "authorization_code");
    const original = first?.issuedRefreshToken;
    if (original === undefined) fail("AUTH-06", "a refresh token from the sign-in", "none was issued");

    const refreshes = async (): Promise<string[]> => {
      const res = await context.request.post(t.url(t.target.refreshPath), { maxRedirects: 0 });
      if (res.status() >= 400)
        fail("AUTH-06", `POST ${t.target.refreshPath} to succeed`, `status ${String(res.status())}`);
      return stub.calls
        .filter((c, i) => i >= before && c.params["grant_type"] === "refresh_token")
        .map((c) => c.params["refresh_token"] ?? "");
    };
    const afterFirst = await refreshes();
    const afterSecond = await refreshes();
    const issued = stub.calls
      .slice(before)
      .filter((c) => c.params["grant_type"] === "refresh_token")
      .map((c) => c.issuedRefreshToken ?? "");
    if (afterFirst[0] !== original)
      fail("AUTH-06", "the first refresh to use the refresh token from sign-in", "it sent a different token");
    if (afterSecond[1] !== issued[0])
      fail("AUTH-06", "the second refresh to use the newest refresh token", "it sent an older token");

    const replay = await fetch(`${stub.baseUrl}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: original,
        client_id: stub.credentials.clientId,
        client_secret: stub.credentials.clientSecret,
      }),
    });
    if (replay.status !== 400)
      fail(
        "AUTH-06",
        "the old refresh token to be rejected with 400",
        `Potato answered ${String(replay.status)}`,
      );
    expectStatus(
      "AUTH-06",
      "the protected API after refreshes",
      await apiStatus(context.request, t),
      (s) => s === 200,
      "returns 200",
    );
  },
};

// 7 ---------------------------------------------------------------------------------------------
const TOKEN_SHAPE = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;

const test7: LoginTestDef = {
  n: 7,
  name: "logout calls /auth/logout and leaves no tokens in cookies or storage",
  rules: ["AUTH-07"],
  async run(t) {
    const { stub } = t.target;
    const before = stub.calls.length;
    const context = await t.context();
    await signIn(t, context, "AUTH-07");
    const issued = stub.calls.slice(before).find((c) => c.params["grant_type"] === "authorization_code");

    const res = await context.request.post(t.url(t.target.logoutPath), { maxRedirects: 0 });
    if (res.status() >= 400)
      fail("AUTH-07", `POST ${t.target.logoutPath} to succeed`, `status ${String(res.status())}`);

    const logout = stub.calls.slice(before).find((c) => c.method === "POST" && c.path === "/auth/logout");
    if (logout === undefined)
      fail("AUTH-07", "logout to call POST /auth/logout on Potato", "Potato never received a logout");
    if (logout.bearer === undefined)
      fail("AUTH-07", "the logout call to carry the access token", "no bearer token");
    if (
      issued?.issuedRefreshToken === undefined ||
      logout.params["refresh_token"] !== issued.issuedRefreshToken
    ) {
      fail("AUTH-07", "the logout call to send the refresh token", "it was missing or not the current one");
    }
    const secrets = [logout.bearer, issued.issuedRefreshToken];
    const leaks = (value: string): boolean =>
      TOKEN_SHAPE.test(value) || secrets.some((s) => value.includes(s));

    const cookies = await context.cookies();
    const cookie = cookies.find((c) => leaks(c.value));
    if (cookie) fail("AUTH-07", "no token left in cookies", `cookie "${cookie.name}" still holds a token`);

    const page = await context.newPage();
    await page.goto(t.url("/"));
    const stored = await page.evaluate((): string[][] => {
      const rows: string[][] = [];
      for (const [area, store] of [
        ["localStorage", localStorage],
        ["sessionStorage", sessionStorage],
      ] as const) {
        for (let i = 0; i < store.length; i++) {
          const key = store.key(i) ?? "";
          rows.push([area, key, store.getItem(key) ?? ""]);
        }
      }
      return rows;
    });
    const hit = stored.find(([, , value]) => leaks(value ?? ""));
    if (hit)
      fail(
        "AUTH-07",
        "no token left in localStorage or sessionStorage",
        `${hit[0] ?? "storage"} key "${hit[1] ?? ""}" still holds a token`,
      );
    expectStatus(
      "AUTH-07",
      "the protected API after logout",
      await apiStatus(context.request, t),
      (s) => s === 401,
      "returns 401",
    );
  },
};

export const LOGIN_TESTS: readonly LoginTestDef[] = [test1, test2, test3, test4, test5, test6, test7];

/** The `S256` challenge for a verifier. Exported for tests of the stub's PKCE check. */
export const s256 = (verifier: string): string => createHash("sha256").update(verifier).digest("base64url");

/** Run all 7 tests (or the numbers in `only`). Each test gets fresh contexts; one failure does not stop the others. */
export async function runLoginTests(
  target: LoginTarget,
  browser: Browser,
  only?: readonly number[],
): Promise<LoginOutcome[]> {
  const resolved = resolveLoginTarget(target);
  const outcomes: LoginOutcome[] = [];
  for (const def of LOGIN_TESTS) {
    if (only !== undefined && !only.includes(def.n)) continue;
    const opened: BrowserContext[] = [];
    const run: LoginRun = {
      target: resolved,
      browser,
      url: (p) => new URL(p, `${resolved.appUrl}/`).toString(),
      context: async (options = {}) => {
        const context = await browser.newContext({
          viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
        });
        opened.push(context);
        return context;
      },
    };
    const base = { n: def.n, name: def.name, rules: def.rules };
    try {
      await def.run(run);
      outcomes.push({ ...base, ok: true });
    } catch (error) {
      if (error instanceof LoginAssertion) {
        outcomes.push({
          ...base,
          ok: false,
          failure: { rule: error.rule, expected: error.expected, observed: error.observed },
        });
      } else {
        const message = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error);
        outcomes.push({
          ...base,
          ok: false,
          failure: {
            rule: def.rules[0] ?? "AUTH-01",
            expected: "the test to run to the end",
            observed: `it stopped early: ${message}`,
          },
        });
      }
    } finally {
      resolved.stub.useUser(GOOD_USER.email);
      await Promise.all(opened.map((c) => c.close().catch(() => undefined)));
    }
  }
  return outcomes;
}
