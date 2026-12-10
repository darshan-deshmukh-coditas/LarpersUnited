/**
 * The Potato stub (M05): a local server that copies Potato's contract so the login tests can run
 * with no person and no Google SSO (spec §7c "Testing without a person"). Tokens are RS256 JWTs
 * signed with a key generated for this run.
 */
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { generateStubKeys } from "./keys.js";
import { authorizeHandler } from "./routes-auth.js";
import { logoutHandler, tokenHandler, userinfoHandler } from "./routes-token.js";
import {
  sendJson,
  type Handler,
  type MintOptions,
  type StubCall,
  type StubContext,
  type StubOptions,
  type StubUser,
} from "./types.js";

export type { MintOptions, StubCall, StubOptions, StubUser } from "./types.js";

const SEVEN_DAYS = 7 * 24 * 3600;

export interface PotatoStub {
  baseUrl: string;
  issuer: string;
  /** The client the stub accepts, so a test can call `/auth/token` itself. */
  credentials: { clientId: string; clientSecret: string };
  jwks: { keys: Record<string, unknown>[] };
  /** Always true: the stub rejects a replayed refresh token. Exposed so tests can assert it. */
  rejectReplayedRefresh: boolean;
  /** Every request the stub has seen, in order. */
  calls: StubCall[];
  /** Choose which user the next `GET /auth` signs in (by email). */
  useUser(email: string): void;
  /** Make a token for the bad cases in login tests 4 and 5. */
  mintToken(options?: MintOptions): string;
  stop(): Promise<void>;
}

async function readForm(req: http.IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (text === "") return {};
  if ((req.headers["content-type"] ?? "").includes("json")) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, String(v)]));
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

export async function startPotatoStub(options: StubOptions): Promise<PotatoStub> {
  const first = options.users[0];
  if (first === undefined) throw new Error("startPotatoStub needs at least one user.");
  const keys = await generateStubKeys();
  const calls: StubCall[] = [];

  // The port is only known after listen(), so the context is filled in afterwards.
  const ctx = {
    options,
    keys,
    currentUser: first,
    codes: new Map(),
    refreshTokens: new Map(),
    revokedJti: new Set(),
  } as unknown as StubContext;

  const claimsFor = (
    opts: MintOptions,
    kind: "access" | "id",
  ): { claims: Record<string, unknown>; jti: string } => {
    const now = Math.floor(Date.now() / 1000);
    const jti = randomBytes(8).toString("hex");
    const email = opts.email ?? first.email;
    const claims: Record<string, unknown> = {
      iss: opts.issuer ?? ctx.baseUrl,
      aud: options.clientId,
      sub: opts.sub ?? first.sub,
      email,
      email_verified: true,
      name: opts.name ?? first.name,
      iat: now,
      exp: opts.expired === true ? now - 60 : now + (opts.expiresInSeconds ?? SEVEN_DAYS),
      jti,
      token_use: kind,
    };
    return { claims, jti };
  };

  ctx.mint = (opts) => {
    const { claims } = claimsFor(opts, "access");
    return opts.wrongKey === true ? keys.signWithWrongKey(claims) : keys.sign(claims);
  };
  ctx.signUserToken = (user, kind) => {
    const { claims, jti } = claimsFor({ sub: user.sub, email: user.email, name: user.name }, kind);
    claims.email_verified = user.email_verified;
    return { token: keys.sign(claims), jti };
  };
  ctx.signClientToken = () => {
    const now = Math.floor(Date.now() / 1000);
    // No `sub` and no email: a client_credentials token belongs to the app, not a user (AUTH-08).
    return keys.sign({
      iss: ctx.baseUrl,
      aud: options.clientId,
      client_id: options.clientId,
      iat: now,
      exp: now + SEVEN_DAYS,
      jti: randomBytes(8).toString("hex"),
      token_use: "client",
    });
  };

  const routes = new Map<string, Handler>([
    ["GET /auth", authorizeHandler(ctx)],
    ["POST /auth/token", tokenHandler(ctx)],
    ["GET /auth/userinfo", userinfoHandler(ctx)],
    ["POST /auth/logout", logoutHandler(ctx)],
    [
      "GET /.well-known/jwks.json",
      (_req, res) => {
        sendJson(res, 200, { keys: [keys.publicJwk] });
      },
    ],
    [
      "GET /.well-known/openid-configuration",
      (_req, res) => {
        sendJson(res, 200, {
          issuer: ctx.baseUrl,
          authorization_endpoint: `${ctx.baseUrl}/auth`,
          token_endpoint: `${ctx.baseUrl}/auth/token`,
          userinfo_endpoint: `${ctx.baseUrl}/auth/userinfo`,
          jwks_uri: `${ctx.baseUrl}/.well-known/jwks.json`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token", "client_credentials"],
          code_challenge_methods_supported: ["S256"],
          id_token_signing_alg_values_supported: ["RS256"],
          token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
          scopes_supported: ["openid", "profile", "email"],
        });
      },
    ],
  ]);

  const server = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://stub.local");
      const body = req.method === "POST" ? await readForm(req) : {};
      const entry: StubCall = {
        method: req.method ?? "GET",
        path: url.pathname,
        params: { ...Object.fromEntries(url.searchParams), ...body },
        status: 0,
      };
      const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
      if (bearer !== undefined) entry.bearer = bearer;
      calls.push(entry);
      res.on("finish", () => {
        entry.status = res.statusCode;
      });
      const handler = routes.get(`${entry.method} ${url.pathname}`);
      if (handler === undefined) {
        sendJson(res, 404, { error: "not_found" });
        return;
      }
      handler(req, res, url, body, (extra) => {
        Object.assign(entry, extra);
      });
    })().catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: "server_error" });
      else res.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  ctx.baseUrl = `http://127.0.0.1:${String(port)}`;

  return {
    baseUrl: ctx.baseUrl,
    issuer: ctx.baseUrl,
    credentials: { clientId: options.clientId, clientSecret: options.clientSecret },
    jwks: { keys: [keys.publicJwk] },
    rejectReplayedRefresh: true,
    calls,
    useUser(email: string): void {
      const user: StubUser | undefined = options.users.find((u) => u.email === email);
      if (user === undefined) throw new Error(`The stub has no user with email ${email}.`);
      ctx.currentUser = user;
    },
    mintToken: (opts = {}) => ctx.mint(opts),
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
