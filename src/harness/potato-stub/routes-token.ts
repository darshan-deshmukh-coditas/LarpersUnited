/** `POST /auth/token` (three grants), `GET /auth/userinfo`, `POST /auth/logout` (M05.02, M05.03). */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { oauthError, sendJson, type Handler, type StubContext, type StubUser } from "./types.js";

const ACCESS_SECONDS = 7 * 24 * 3600;

function bearerOf(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (header === undefined) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1];
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** `client_secret_post` or HTTP Basic. */
function clientAuthorised(ctx: StubContext, req: IncomingMessage, body: Record<string, string>): boolean {
  let id = body.client_id;
  let secret = body.client_secret;
  const basic = /^Basic\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (basic !== undefined) {
    const [user = "", ...rest] = Buffer.from(basic, "base64").toString("utf8").split(":");
    id ??= user;
    secret ??= rest.join(":");
  }
  return id === ctx.options.clientId && secret !== undefined && same(secret, ctx.options.clientSecret);
}

function userTokens(
  ctx: StubContext,
  user: StubUser,
  record: (extra: { issuedRefreshToken: string }) => void,
): Record<string, unknown> {
  const access = ctx.signUserToken(user, "access");
  const id = ctx.signUserToken(user, "id");
  const refresh = randomBytes(32).toString("base64url");
  ctx.refreshTokens.set(refresh, { user, used: false, revoked: false });
  record({ issuedRefreshToken: refresh });
  return {
    access_token: access.token,
    id_token: id.token,
    refresh_token: refresh,
    token_type: "Bearer",
    expires_in: ACCESS_SECONDS,
    scope: "openid profile email",
  };
}

export function tokenHandler(ctx: StubContext): Handler {
  return (req, res, _url, body, record) => {
    if (!clientAuthorised(ctx, req, body)) {
      oauthError(res, 401, "invalid_client", "Bad client_id or client_secret.");
      return;
    }
    const grant = body.grant_type;

    if (grant === "authorization_code") {
      const entry = ctx.codes.get(body.code ?? "");
      if (entry === undefined || entry.used) {
        oauthError(res, 400, "invalid_grant", "The code is unknown or was already used.");
        return;
      }
      entry.used = true; // single use, even when the next check fails
      if (body.redirect_uri !== undefined && body.redirect_uri !== entry.redirectUri) {
        oauthError(res, 400, "invalid_grant", "redirect_uri does not match the authorization request.");
        return;
      }
      const verifier = body.code_verifier;
      const expected =
        verifier === undefined ? "" : createHash("sha256").update(verifier).digest("base64url");
      if (verifier === undefined || !same(expected, entry.challenge)) {
        oauthError(res, 400, "invalid_grant", "code_verifier does not match code_challenge.");
        return;
      }
      sendJson(res, 200, userTokens(ctx, entry.user, record));
      return;
    }

    if (grant === "refresh_token") {
      const entry = ctx.refreshTokens.get(body.refresh_token ?? "");
      if (entry?.user === undefined || entry.used || entry.revoked) {
        oauthError(res, 400, "invalid_grant", "The refresh token is unknown, already used or revoked.");
        return;
      }
      entry.used = true; // rotation: the old one is dead the moment it is exchanged
      sendJson(res, 200, userTokens(ctx, entry.user, record));
      return;
    }

    if (grant === "client_credentials") {
      sendJson(res, 200, {
        access_token: ctx.signClientToken(),
        token_type: "Bearer",
        expires_in: ACCESS_SECONDS,
      });
      return;
    }

    oauthError(res, 400, "unsupported_grant_type", "Unsupported grant_type.");
  };
}

/** Verify an access token against the stub's own key, expiry, issuer and revocation list. */
export function verifyAccess(
  ctx: StubContext,
  token: string,
): { claims: Record<string, unknown> } | undefined {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  const [head = "", body = "", sig = ""] = parts;
  // Signature check: re-sign the same claims with the real key and compare.
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    JSON.parse(Buffer.from(head, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (ctx.keys.sign(claims).split(".")[2] !== sig) return undefined;
  const exp = typeof claims.exp === "number" ? claims.exp : 0;
  if (exp <= Math.floor(Date.now() / 1000)) return undefined;
  if (claims.iss !== ctx.baseUrl) return undefined;
  if (typeof claims.jti === "string" && ctx.revokedJti.has(claims.jti)) return undefined;
  return { claims };
}

export function userinfoHandler(ctx: StubContext): Handler {
  return (req, res) => {
    const token = bearerOf(req);
    const verified = token === undefined ? undefined : verifyAccess(ctx, token);
    const claims = verified?.claims;
    if (claims === undefined || typeof claims.sub !== "string") {
      sendJson(res, 401, { error: "invalid_token" }, { "WWW-Authenticate": 'Bearer error="invalid_token"' });
      return;
    }
    sendJson(res, 200, {
      sub: claims.sub,
      name: claims.name,
      email: claims.email,
      email_verified: claims.email_verified,
      picture: `${ctx.baseUrl}/avatar/${claims.sub}.png`,
    });
  };
}

export function logoutHandler(ctx: StubContext): Handler {
  return (req, res, _url, body) => {
    const token = bearerOf(req);
    const verified = token === undefined ? undefined : verifyAccess(ctx, token);
    if (verified === undefined) {
      sendJson(res, 401, { error: "invalid_token" });
      return;
    }
    if (typeof verified.claims.jti === "string") ctx.revokedJti.add(verified.claims.jti);
    const entry = ctx.refreshTokens.get(body.refresh_token ?? "");
    if (entry !== undefined) entry.revoked = true;
    sendJson(res, 200, { revoked: true });
  };
}
