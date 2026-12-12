// A tiny app with Potato login done the way the AUTH-POTATO rule card says (AUTH-01 to AUTH-07).
// Plain node:http and node:crypto only, so the fixture needs no install.
import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  scryptSync,
  timingSafeEqual,
  verify,
} from "node:crypto";
import http from "node:http";

const DOMAIN = "@coditas.com";

const MAX_FAILED_EMAIL_LOGINS = 5;
const EMAIL_LOCK_MS = 15 * 60_000;
const EMAIL_SESSION_SECONDS = 8 * 60 * 60;
const MAX_FORM_BYTES = 4096;

/** A password as `scrypt$<salt>$<hash>`, for the `emailLogin` accounts. Never store the password itself. */
export function hashPassword(password) {
  const salt = randomBytes(16).toString("base64url");
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString("base64url")}`;
}

function passwordMatches(password, stored) {
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = scryptSync(password, salt, expected.length);
  return timingSafeEqual(actual, expected);
}

/**
 * @param {{
 *   checkState?: boolean,
 *   emailLogin?: { accounts: { email: string, name?: string, passwordHash: string }[], secret?: string }
 * }} [options] `checkState: false` builds the broken copy used by login-no-state: the callback then
 *   accepts any `state`. `emailLogin` adds a normal email and password sign-in next to Potato SSO: the
 *   accounts are given up front (passwords hashed with `hashPassword`); without it the app is SSO only.
 */
export function createLoginApp(options = {}) {
  const checkState = options.checkState !== false;
  const emailLogin = options.emailLogin;
  const sessionSecret = emailLogin?.secret ?? randomBytes(32).toString("base64url");
  /** email -> { count, until }: five wrong passwords lock that email for 15 minutes. */
  const failures = new Map();
  const env = () => ({
    base: (process.env.POTATO_BASE_URL ?? "").replace(/\/$/, ""),
    clientId: process.env.POTATO_CLIENT_ID ?? "",
    clientSecret: process.env.POTATO_CLIENT_SECRET ?? "",
    redirectUri: process.env.POTATO_REDIRECT_URI ?? "",
  });
  /** sid -> { verifier, state }: kept on the server, never sent to the browser (AUTH-03). */
  const flows = new Map();
  let discovery;
  let jwks;

  const b64u = (buf) => Buffer.from(buf).toString("base64url");

  async function loadJwks(force) {
    if (!discovery || force) {
      discovery = await (await fetch(`${env().base}/.well-known/openid-configuration`)).json();
      jwks = await (await fetch(discovery.jwks_uri)).json();
    }
  }

  /** AUTH-05: RS256 signature (from the JWKS), issuer and expiry. Returns the claims or undefined. */
  async function verifyToken(token) {
    try {
      const [head, body, sig] = token.split(".");
      const header = JSON.parse(Buffer.from(head, "base64url").toString());
      if (header.alg !== "RS256") return undefined;
      await loadJwks(false);
      let jwk = jwks.keys.find((k) => k.kid === header.kid);
      if (!jwk) {
        await loadJwks(true);
        jwk = jwks.keys.find((k) => k.kid === header.kid);
      }
      if (!jwk) return undefined;
      const key = createPublicKey({ key: jwk, format: "jwk" });
      if (!verify("RSA-SHA256", Buffer.from(`${head}.${body}`), key, Buffer.from(sig, "base64url")))
        return undefined;
      const claims = JSON.parse(Buffer.from(body, "base64url").toString());
      if (claims.iss !== discovery.issuer) return undefined;
      if (typeof claims.exp !== "number" || claims.exp <= Date.now() / 1000) return undefined;
      return claims;
    } catch {
      return undefined;
    }
  }

  const sign = (payload) => createHmac("sha256", sessionSecret).update(payload).digest("base64url");

  /** The email session cookie: `<payload>.<hmac>`. Tampering or expiry makes it worthless. */
  function emailSession(email, name) {
    const payload = Buffer.from(
      JSON.stringify({ email, name, exp: Math.floor(Date.now() / 1000) + EMAIL_SESSION_SECONDS }),
    ).toString("base64url");
    return `${payload}.${sign(payload)}`;
  }

  function emailUser(req) {
    const [payload, mac] = (cookies(req).es ?? "").split(".");
    if (!emailLogin || !payload || !mac) return undefined;
    const good = Buffer.from(sign(payload));
    const given = Buffer.from(mac);
    if (good.length !== given.length || !timingSafeEqual(good, given)) return undefined;
    try {
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
      return typeof claims.exp === "number" && claims.exp > Date.now() / 1000 ? claims : undefined;
    } catch {
      return undefined;
    }
  }

  /** The signed-in user, from a bearer token or the `at` cookie. Foreign emails never pass (AUTH-05). */
  async function currentUser(req) {
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const token = bearer ?? cookies(req).at;
    if (!token) return emailUser(req);
    const claims = await verifyToken(token);
    if (!claims || typeof claims.email !== "string" || !claims.email.endsWith(DOMAIN)) return undefined;
    return claims;
  }

  function cookies(req) {
    const out = {};
    for (const part of (req.headers.cookie ?? "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
  }

  const set = (name, value, maxAge) =>
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${maxAge === undefined ? "" : `; Max-Age=${maxAge}`}`;

  async function tokenCall(form) {
    const e = env();
    const res = await fetch(`${e.base}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: e.clientId, client_secret: e.clientSecret, ...form }),
    });
    return res.ok ? await res.json() : undefined;
  }

  function sessionCookies(tokens) {
    return [set("at", tokens.access_token), set("rt", tokens.refresh_token)];
  }
  const clearCookies = () => [set("at", "", 0), set("rt", "", 0), set("flow", "", 0), set("es", "", 0)];

  async function readForm(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_FORM_BYTES) return undefined;
      chunks.push(chunk);
    }
    return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  }

  const escapeHtml = (text) =>
    text.replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );

  const signInPage = (error) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in</title></head><body><main><h1>Sign in</h1>${
      error ? `<p role="alert">${escapeHtml(error)}</p>` : ""
    }<form method="post" action="/auth/email"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required><button type="submit">Sign in with email</button></form><p><a href="/auth/login">Login with Coditas</a></p></main></body></html>`;

  /** Email and password sign-in. One generic error for every failure, so the form never says which email exists. */
  async function emailSignIn(req, res) {
    const form = await readForm(req);
    const email = (form?.get("email") ?? "").trim().toLowerCase();
    const password = form?.get("password") ?? "";
    const now = Date.now();
    const failed = failures.get(email);
    if (failed && failed.until > now && failed.count >= MAX_FAILED_EMAIL_LOGINS)
      return send(
        res,
        429,
        { "Content-Type": "text/html", "Retry-After": "900" },
        signInPage("Too many attempts. Try again later."),
      );
    const account = emailLogin.accounts.find((a) => a.email.toLowerCase() === email);
    // Hash against a dummy when the email is unknown, so timing does not give accounts away.
    const ok =
      passwordMatches(password, account?.passwordHash ?? "scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAA") && account;
    if (!ok) {
      const count = failed && failed.until > now ? failed.count + 1 : 1;
      failures.set(email, { count, until: now + EMAIL_LOCK_MS });
      return send(res, 401, { "Content-Type": "text/html" }, signInPage("Wrong email or password."));
    }
    failures.delete(email);
    return send(res, 302, {
      Location: "/dashboard",
      "Set-Cookie": set(
        "es",
        emailSession(account.email, account.name ?? account.email),
        EMAIL_SESSION_SECONDS,
      ),
    });
  }

  function send(res, status, headers = {}, body = "") {
    res.writeHead(status, { "Cache-Control": "no-store", ...headers });
    res.end(body);
  }
  const html = (title, text) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

  async function handle(req, res) {
    const url = new URL(req.url ?? "/", "http://app.local");
    const route = `${req.method} ${url.pathname}`;
    const e = env();

    if (route === "GET /" && emailLogin) {
      return send(res, 200, { "Content-Type": "text/html" }, signInPage());
    }

    if (route === "POST /auth/email" && emailLogin) return emailSignIn(req, res);

    if (route === "GET /") {
      return send(
        res,
        200,
        { "Content-Type": "text/html" },
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in</title></head><body><main><h1>Sign in</h1><a href="/auth/login">Login with Coditas</a></main></body></html>`,
      );
    }

    if (route === "GET /auth/login") {
      const verifier = b64u(randomBytes(32));
      const state = b64u(randomBytes(16));
      const sid = b64u(randomBytes(16));
      flows.set(sid, { verifier, state });
      const target = new URL(`${e.base}/auth`);
      target.search = new URLSearchParams({
        response_type: "code",
        client_id: e.clientId,
        redirect_uri: e.redirectUri,
        scope: "openid profile email",
        code_challenge: b64u(createHash("sha256").update(verifier).digest()),
        code_challenge_method: "S256",
        state,
      }).toString();
      return send(res, 302, { Location: target.toString(), "Set-Cookie": set("flow", sid) });
    }

    if (route === "GET /auth/callback") {
      const flow = flows.get(cookies(req).flow ?? "");
      flows.delete(cookies(req).flow ?? "");
      const code = url.searchParams.get("code");
      if (url.searchParams.get("error") || !code || !flow) return send(res, 403, {}, "Sign-in failed.");
      if (checkState && url.searchParams.get("state") !== flow.state)
        return send(res, 400, {}, "State mismatch.");
      const tokens = await tokenCall({
        grant_type: "authorization_code",
        code,
        code_verifier: flow.verifier,
        redirect_uri: e.redirectUri,
      });
      if (!tokens) return send(res, 401, {}, "Code exchange failed.");
      const claims = await verifyToken(tokens.access_token);
      if (!claims || typeof claims.email !== "string" || !claims.email.endsWith(DOMAIN)) {
        return send(res, 403, { "Set-Cookie": clearCookies() }, "Only @coditas.com accounts can sign in.");
      }
      return send(res, 302, { Location: "/dashboard", "Set-Cookie": sessionCookies(tokens) });
    }

    if (route === "POST /auth/refresh") {
      const rt = cookies(req).rt;
      const tokens = rt ? await tokenCall({ grant_type: "refresh_token", refresh_token: rt }) : undefined;
      if (!tokens) return send(res, 401, { "Set-Cookie": clearCookies() });
      return send(res, 204, { "Set-Cookie": sessionCookies(tokens) });
    }

    if (route === "POST /auth/logout") {
      const { at, rt } = cookies(req);
      if (at && rt) {
        await fetch(`${e.base}/auth/logout`, {
          method: "POST",
          headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ refresh_token: rt }),
        }).catch(() => undefined);
      }
      return send(res, 204, { "Set-Cookie": clearCookies() });
    }

    if (route === "GET /dashboard") {
      if (!(await currentUser(req))) return send(res, 302, { Location: emailLogin ? "/" : "/auth/login" });
      return send(res, 200, { "Content-Type": "text/html" }, html("Dashboard", "You are signed in."));
    }

    if (route === "GET /api/me") {
      const user = await currentUser(req);
      if (!user)
        return send(
          res,
          401,
          { "Content-Type": "application/json" },
          JSON.stringify({ error: "unauthorized" }),
        );
      return send(
        res,
        200,
        { "Content-Type": "application/json" },
        JSON.stringify({ email: user.email, name: user.name }),
      );
    }

    send(res, 404, {}, "Not found");
  }

  return http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, {}, "Server error");
      else res.end();
    });
  });
}
