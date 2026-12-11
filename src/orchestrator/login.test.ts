import { describe, expect, it } from "vitest";
import type { LoginOutcome } from "../harness/login.spec.js";
import { loginFailures, loginPaths, screensDirOf } from "./login.js";

const failed = (n: number, observed: string): LoginOutcome => ({
  n,
  name: `test ${String(n)}`,
  rules: ["AUTH-03"],
  ok: false,
  failure: { rule: "AUTH-03", expected: "a 401", observed },
});

describe("loginPaths", () => {
  it("uses the spec's sign-in routes, start first and callback second", () => {
    expect(
      loginPaths({ api: { needsLogin: true, loginRoutes: ["/sso/start", "/sso/back"], routes: [] } }),
    ).toEqual({
      loginStartPath: "/sso/start",
      callbackPath: "/sso/back",
    });
  });

  it("falls back to /auth/login and /auth/callback", () => {
    expect(loginPaths({ api: { needsLogin: true, loginRoutes: [], routes: [] } })).toEqual({
      loginStartPath: "/auth/login",
      callbackPath: "/auth/callback",
    });
    expect(loginPaths({ api: { needsLogin: true, loginRoutes: ["/only-start"], routes: [] } })).toEqual({
      loginStartPath: "/only-start",
      callbackPath: "/auth/callback",
    });
  });
});

describe("loginFailures", () => {
  it("makes one failure per failed test, with the criteria, and none for passes", () => {
    const outcomes: LoginOutcome[] = [{ n: 1, name: "ok", rules: ["AUTH-01"], ok: true }, failed(3, "a 200")];
    expect(loginFailures(outcomes, ["AC-2"])).toEqual([
      {
        source: "login",
        test: "sign-in test 3 (AUTH-03)",
        message: "Expected a 401; observed a 200.",
        criteria: ["AC-2"],
      },
    ]);
  });

  it("omits criteria when there are none, and keeps stack frames and secrets out of the message", () => {
    const [failure] = loginFailures([
      failed(5, "boom\n    at C:/x/login.spec.ts:10:3\nBearer abcdefgh12345678"),
    ]);
    expect(failure).not.toHaveProperty("criteria");
    expect(failure?.message).not.toContain("login.spec");
    expect(failure?.message).not.toContain("abcdefgh12345678");
  });
});

describe("screensDirOf", () => {
  it("is <run>/harness/screens", () => {
    expect(screensDirOf("/runs/r1").replaceAll("\\", "/")).toBe("/runs/r1/harness/screens");
  });
});
