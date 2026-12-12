// Email and password sign-in next to Potato SSO in the login-good fixture (opt-in `emailLogin`).
// It lets a run with no Potato credentials still have a working sign-in. In-process, no browser.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginApp, hashPassword } from "../fixtures/login-good/app.js";

const fixture = { createLoginApp, hashPassword };

const EMAIL = "dev@coditas.com";
const PASSWORD = "correct horse battery staple";

let withEmail: Server;
let ssoOnly: Server;
let base: string;
let ssoBase: string;

const listen = (server: Server): Promise<string> =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    });
  });

const signIn = (email: string, password: string, origin = base): Promise<Response> =>
  fetch(`${origin}/auth/email`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email, password }),
  });

const sessionCookie = (res: Response): string => (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

beforeAll(async () => {
  withEmail = fixture.createLoginApp({
    emailLogin: { accounts: [{ email: EMAIL, name: "Dev", passwordHash: fixture.hashPassword(PASSWORD) }] },
  });
  ssoOnly = fixture.createLoginApp();
  [base, ssoBase] = await Promise.all([listen(withEmail), listen(ssoOnly)]);
});

afterAll(() => {
  withEmail.close();
  ssoOnly.close();
});

describe("email sign-in next to Potato SSO", () => {
  it("shows the email form and the Coditas SSO link on the sign-in page", async () => {
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain('action="/auth/email"');
    expect(html).toContain('type="password"');
    expect(html).toContain('href="/auth/login"');
  });

  it("signs in with the right password: a session cookie, then /dashboard and /api/me work", async () => {
    const res = await signIn(EMAIL, PASSWORD);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/dashboard");
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/);
    expect(res.headers.get("set-cookie")).toMatch(/SameSite=Lax/);
    const cookie = sessionCookie(res);

    const page = await fetch(`${base}/dashboard`, { headers: { Cookie: cookie }, redirect: "manual" });
    expect(page.status).toBe(200);
    const me = await fetch(`${base}/api/me`, { headers: { Cookie: cookie } });
    expect(await me.json()).toEqual({ email: EMAIL, name: "Dev" });
  });

  it("answers a wrong password and an unknown email the same way, without saying which was wrong", async () => {
    const wrong = await signIn(EMAIL, "not the password");
    const unknown = await signIn("nobody@coditas.com", PASSWORD);
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const wrongBody = await wrong.text();
    expect(wrongBody).toContain("Wrong email or password.");
    expect(await unknown.text()).toBe(wrongBody);
    expect(wrong.headers.get("set-cookie")).toBeNull();
  });

  it("keeps signed-out requests out: /api/me answers 401, /dashboard goes back to the sign-in page", async () => {
    expect((await fetch(`${base}/api/me`)).status).toBe(401);
    const page = await fetch(`${base}/dashboard`, { redirect: "manual" });
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/");
  });

  it("rejects a tampered session cookie", async () => {
    const cookie = sessionCookie(await signIn(EMAIL, PASSWORD));
    const [name, value = ""] = cookie.split("=");
    const [payload = ""] = decodeURIComponent(value).split(".");
    const forged = Buffer.from(JSON.stringify({ email: "boss@coditas.com", exp: 9_999_999_999 })).toString(
      "base64url",
    );
    expect(forged).not.toBe(payload);
    for (const bad of [
      `${forged}.${decodeURIComponent(value).split(".")[1] ?? ""}`,
      `${payload}.AAAA`,
      "junk",
    ]) {
      const res = await fetch(`${base}/api/me`, {
        headers: { Cookie: `${name ?? "es"}=${encodeURIComponent(bad)}` },
      });
      expect(res.status).toBe(401);
    }
  });

  it("signs out: POST /auth/logout clears the email session cookie", async () => {
    const res = await fetch(`${base}/auth/logout`, { method: "POST" });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/es=; .*Max-Age=0/);
  });

  it("locks an email for 15 minutes after five wrong passwords, even for the right one", async () => {
    const email = "locked@coditas.com";
    const server = fixture.createLoginApp({
      emailLogin: { accounts: [{ email, passwordHash: fixture.hashPassword(PASSWORD) }] },
    });
    const origin = await listen(server);
    try {
      for (let i = 0; i < 5; i++) expect((await signIn(email, "nope", origin)).status).toBe(401);
      const locked = await signIn(email, PASSWORD, origin);
      expect(locked.status).toBe(429);
      expect(locked.headers.get("retry-after")).toBe("900");
    } finally {
      server.close();
    }
  });

  it("is off unless asked for: the SSO-only app has no /auth/email and the old sign-in page", async () => {
    expect((await signIn(EMAIL, PASSWORD, ssoBase)).status).toBe(404);
    const html = await (await fetch(`${ssoBase}/`)).text();
    expect(html).not.toContain("/auth/email");
    expect(html).toContain("Login with Coditas");
    const page = await fetch(`${ssoBase}/dashboard`, { redirect: "manual" });
    expect(page.headers.get("location")).toBe("/auth/login");
  });

  it("stores passwords as salted scrypt hashes, never the password", () => {
    const a = fixture.hashPassword(PASSWORD);
    const b = fixture.hashPassword(PASSWORD);
    expect(a).toMatch(/^scrypt\$/);
    expect(a).not.toContain(PASSWORD);
    expect(a).not.toBe(b);
  });
});
