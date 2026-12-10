import type { IncomingMessage, ServerResponse } from "node:http";
import type { StubKeys } from "./keys.js";

export interface StubUser {
  sub: string;
  email: string;
  name: string;
  email_verified: boolean;
  /** Issue codes to this user even though the email is not `@coditas.com` (login test 5). */
  allowForeign?: boolean;
}

export interface StubCall {
  method: string;
  path: string;
  /** Query string values (for `GET /auth`) or the form body (for `POST`). */
  params: Record<string, string>;
  /** The bearer token, when the request carried one. */
  bearer?: string;
  /** The status the stub answered with. */
  status: number;
  /** The refresh token the stub handed out, for rotation assertions. */
  issuedRefreshToken?: string;
}

export interface MintOptions {
  sub?: string;
  email?: string;
  name?: string;
  /** An already-expired token. */
  expired?: boolean;
  /** Signed with a different RSA key than the one in the JWKS. */
  wrongKey?: boolean;
  /** An `iss` other than this stub's. */
  issuer?: string;
  /** Seconds until expiry. Default 7 days. */
  expiresInSeconds?: number;
}

export interface StubOptions {
  port?: number;
  users: StubUser[];
  clientId: string;
  clientSecret: string;
  redirectUris: string[];
}

export interface AuthCode {
  user: StubUser;
  challenge: string;
  redirectUri: string;
  used: boolean;
}

export interface RefreshRecord {
  user: StubUser | undefined;
  used: boolean;
  revoked: boolean;
}

/** Everything the route handlers share. */
export interface StubContext {
  options: StubOptions;
  baseUrl: string;
  keys: StubKeys;
  codes: Map<string, AuthCode>;
  refreshTokens: Map<string, RefreshRecord>;
  /** `jti` of access tokens revoked by logout. */
  revokedJti: Set<string>;
  /** Which user `GET /auth` signs in. Starts as the first user. */
  currentUser: StubUser;
  signUserToken(user: StubUser, kind: "access" | "id"): { token: string; jti: string };
  signClientToken(): string;
  mint(options: MintOptions): string;
}

export type Handler = (
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  body: Record<string, string>,
  record: (extra: Partial<StubCall>) => void,
) => void;

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

export function oauthError(res: ServerResponse, status: number, error: string, description: string): void {
  sendJson(res, status, { error, error_description: description });
}
