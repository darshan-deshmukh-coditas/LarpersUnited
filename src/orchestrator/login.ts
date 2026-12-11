/**
 * Sign-in tests inside the integration station (M05 wired in by M14, spec §7c).
 *
 * The vault holds M05's 7 login tests when the spec touches sign-in and Potato is `stub` or `full`.
 * They run against the app copy with `POTATO_*` pointing at a local stub, so the stub must exist before
 * the app starts: its redirect URI names the app's own port. This file holds the pieces the station
 * needs: where the sign-in routes are, how to run the tests, and how a failure becomes a `Failure`.
 */
import path from "node:path";
import { DEFAULT_LOGIN_ROUTES, type SpecDoc } from "../agents/spec-doc.js";
import { launchBrowser } from "../harness/browser.js";
import { toLoginFailures } from "../harness/login-report.js";
import { runLoginTests, type LoginOutcome } from "../harness/login.spec.js";
import { startLoginStub, type LoginStub, type LoginTarget } from "../harness/login-target.js";
import type { Failure } from "./integration.js";

/** A page and an API route that need a signed-in user, when the spec does not name any. */
export const DEFAULT_PROTECTED = { page: "/dashboard", api: "/api/me" } as const;

export interface LoginPaths {
  loginStartPath: string;
  callbackPath: string;
}

/** The sign-in start and callback routes from SPEC.md's API contract (default `/auth/login`, `/auth/callback`). */
export function loginPaths(spec: Pick<SpecDoc, "api">): LoginPaths {
  const routes = spec.api.loginRoutes.length > 0 ? spec.api.loginRoutes : DEFAULT_LOGIN_ROUTES;
  return {
    loginStartPath: routes.at(0) ?? DEFAULT_LOGIN_ROUTES[0],
    callbackPath: routes.at(1) ?? DEFAULT_LOGIN_ROUTES[1],
  };
}

export interface LoginRunInput {
  baseUrl: string;
  stub: LoginStub;
  paths: LoginPaths;
  /** `<run>/harness/screens/`: the sign-in page screenshots. */
  screensDir: string;
}

/** What the station needs to run the login tests. Tests pass fakes; `defaultLogin` is the real one. */
export interface LoginDeps {
  /** Start the Potato stub for an app that will listen on `appUrl`. */
  startStub(appUrl: string, paths: LoginPaths): Promise<LoginStub>;
  run(input: LoginRunInput): Promise<LoginOutcome[]>;
}

export const defaultLogin: LoginDeps = {
  startStub: (appUrl, paths) => startLoginStub(appUrl, paths.callbackPath),
  async run(input) {
    const target: LoginTarget = {
      appUrl: input.baseUrl,
      protectedPage: DEFAULT_PROTECTED.page,
      protectedApi: DEFAULT_PROTECTED.api,
      ...input.paths,
      stub: input.stub.stub,
      screensDir: input.screensDir,
    };
    const browser = await launchBrowser();
    try {
      return await runLoginTests(target, browser);
    } finally {
      await browser.close().catch(() => undefined);
    }
  },
};

/** Failed login tests as integration failures: the test number, the rule and what was seen, never the test source. */
export function loginFailures(
  outcomes: readonly LoginOutcome[],
  criteria: readonly string[] = [],
): Failure[] {
  return toLoginFailures(outcomes).map((f) => ({
    source: "login",
    test: `sign-in test ${String(f.test)} (${f.rule})`,
    message: `Expected ${f.expected}; observed ${f.observed}.`,
    ...(criteria.length > 0 ? { criteria: [...criteria] } : {}),
  }));
}

export const screensDirOf = (runDir: string): string => path.join(runDir, "harness", "screens");
