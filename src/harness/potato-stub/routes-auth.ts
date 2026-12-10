/** `GET /auth`: validates the request and "signs in" the configured test user (M05.02). */
import { randomBytes } from "node:crypto";
import { oauthError, type Handler, type StubContext } from "./types.js";

export const CODITAS_DOMAIN = "@coditas.com";

export function authorizeHandler(ctx: StubContext): Handler {
  return (_req, res, url) => {
    const q = url.searchParams;
    const need = (name: string): string | undefined => q.get(name) ?? undefined;

    if (need("response_type") !== "code") {
      oauthError(res, 400, "unsupported_response_type", "response_type must be code.");
      return;
    }
    if (need("client_id") !== ctx.options.clientId) {
      oauthError(res, 400, "invalid_client", "Unknown client_id.");
      return;
    }
    const redirectUri = need("redirect_uri");
    if (redirectUri === undefined || !ctx.options.redirectUris.includes(redirectUri)) {
      oauthError(res, 400, "invalid_request", "redirect_uri is not registered.");
      return;
    }
    const challenge = need("code_challenge");
    if (challenge === undefined || challenge === "") {
      oauthError(res, 400, "invalid_request", "code_challenge is required (PKCE).");
      return;
    }
    if (need("code_challenge_method") !== "S256") {
      oauthError(res, 400, "invalid_request", "code_challenge_method must be S256.");
      return;
    }
    const scopes = (need("scope") ?? "").split(/\s+/);
    if (!scopes.includes("openid")) {
      oauthError(res, 400, "invalid_scope", "scope must include openid.");
      return;
    }
    const state = need("state");
    if (state === undefined || state === "") {
      oauthError(res, 400, "invalid_request", "state is required.");
      return;
    }

    const target = new URL(redirectUri);
    const user = ctx.currentUser;
    if (!user.email.endsWith(CODITAS_DOMAIN) && user.allowForeign !== true) {
      target.searchParams.set("error", "access_denied");
      target.searchParams.set("state", state);
    } else {
      const code = randomBytes(24).toString("base64url");
      ctx.codes.set(code, { user, challenge, redirectUri, used: false });
      target.searchParams.set("code", code);
      target.searchParams.set("state", state);
    }
    res.writeHead(302, { Location: target.toString(), "Cache-Control": "no-store" });
    res.end();
  };
}
