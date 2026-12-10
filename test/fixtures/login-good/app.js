// A tiny app with Potato login done the way the AUTH-POTATO rule card says (AUTH-01 to AUTH-07).
// Plain node:http and node:crypto only, so the fixture needs no install.
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import http from "node:http";

const DOMAIN = "@coditas.com";

/**
 * @param {{ checkState?: boolean }} [options] `checkState: false` builds the broken copy used by
 *   login-no-state: the callback then accepts any `state`.
 */
export function createLoginApp(options = {}) {
  const checkState = options.checkState !== false;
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

  /** The signed-in user, from a bearer token or the `at` cookie. Foreign emails never pass (AUTH-05). */
  async function currentUser(req) {
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const token = bearer ?? cookies(req).at;
    if (!token) return undefined;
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
  const clearCookies = () => [set("at", "", 0), set("rt", "", 0), set("flow", "", 0)];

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
      if (!(await currentUser(req))) return send(res, 302, { Location: "/auth/login" });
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
