/**
 * What the login tests need to know about the app under test (M05.05). The planner writes the
 * routes into the `login` block of the run config (M07); these are the defaults.
 */
import { randomBytes } from "node:crypto";
import { startPotatoStub, type PotatoStub, type StubUser } from "./potato-stub/index.js";

export interface LoginTarget {
  /** Origin of the app, no trailing slash. */
  appUrl: string;
  /** A page that needs a signed-in user (`/dashboard`). */
  protectedPage: string;
  /** An API route that needs a signed-in user and answers 401 otherwise (`/api/me`). */
  protectedApi: string;
  /** Where Potato sends the user back. Default `/auth/callback`. */
  callbackPath?: string;
  /** The route that makes the `code_verifier` and `state` and redirects to Potato. Default `/auth/login`. */
  loginStartPath?: string;
  /** `POST` here makes the app use its refresh token. Default `/auth/refresh`. */
  refreshPath?: string;
  /** `POST` here signs the user out. Default `/auth/logout`. */
  logoutPath?: string;
  /** The running stub the app's `POTATO_BASE_URL` points at. */
  stub: PotatoStub;
  /** Where `signin-375.png` and `signin-1440.png` go: `<run>/harness/screens/`. */
  screensDir?: string;
}

export const LOGIN_DEFAULTS = {
  callbackPath: "/auth/callback",
  loginStartPath: "/auth/login",
  refreshPath: "/auth/refresh",
  logoutPath: "/auth/logout",
} as const;

export type ResolvedLoginTarget = LoginTarget & Required<Pick<LoginTarget, keyof typeof LOGIN_DEFAULTS>>;

export function resolveLoginTarget(target: LoginTarget): ResolvedLoginTarget {
  return { ...LOGIN_DEFAULTS, ...target, appUrl: target.appUrl.replace(/\/$/, "") };
}

/** The user the stub signs in normally, and the one login test 5 uses. */
export const GOOD_USER: StubUser = {
  sub: "stub-user-1",
  email: "dev@coditas.com",
  name: "Stub Dev",
  email_verified: true,
};
export const FOREIGN_USER: StubUser = {
  sub: "stub-user-2",
  email: "outsider@example.com",
  name: "Outsider",
  email_verified: true,
  allowForeign: true,
};

export interface LoginStub {
  stub: PotatoStub;
  /** The values to give the app as `POTATO_*` env vars. */
  env: Record<
    "POTATO_CLIENT_ID" | "POTATO_CLIENT_SECRET" | "POTATO_REDIRECT_URI" | "POTATO_BASE_URL",
    string
  >;
}

/** Start a stub with the two test users and fresh client credentials, for an app that listens on `appUrl`. */
export async function startLoginStub(
  appUrl: string,
  callbackPath: string = LOGIN_DEFAULTS.callbackPath,
): Promise<LoginStub> {
  const clientId = `stub-${randomBytes(4).toString("hex")}`;
  const clientSecret = randomBytes(24).toString("base64url");
  const redirectUri = `${appUrl.replace(/\/$/, "")}${callbackPath}`;
  const stub = await startPotatoStub({
    users: [GOOD_USER, FOREIGN_USER],
    clientId,
    clientSecret,
    redirectUris: [redirectUri],
  });
  return {
    stub,
    env: {
      POTATO_CLIENT_ID: clientId,
      POTATO_CLIENT_SECRET: clientSecret,
      POTATO_REDIRECT_URI: redirectUri,
      POTATO_BASE_URL: stub.baseUrl,
    },
  };
}
