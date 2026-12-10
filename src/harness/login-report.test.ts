import { afterEach, describe, expect, it } from "vitest";
import {
  loginCheck,
  loginFindings,
  registerLoginCheck,
  stripSource,
  toLoginFailures,
} from "./login-report.js";
import { registeredChecks, resetRegistry } from "./registry.js";
import type { LoginOutcome } from "./login.spec.js";
import { LOGIN_TESTS } from "./login.spec.js";
import type { LoginTarget } from "./login-target.js";

afterEach(resetRegistry);

const failed: LoginOutcome = {
  n: 2,
  name: "a callback with the wrong state is rejected",
  rules: ["AUTH-02"],
  ok: false,
  failure: {
    rule: "AUTH-02",
    expected: "the callback with wrong state is rejected with a 4xx",
    observed:
      "the callback with wrong state answered 302\n    at run (C:/repo/src/harness/login.spec.ts:120:5)\n  > 120 | await expect(x)",
  },
};

describe("M05.T14 failure messages", () => {
  it("names the test number, the rule and expected vs observed", () => {
    const [finding] = loginFindings([failed]);
    expect(finding?.rule).toBe("AUTH-02");
    expect(finding?.message).toContain("Login test 2");
    expect(finding?.message).toContain("AUTH-02");
    expect(finding?.message).toContain("expected the callback with wrong state is rejected");
    expect(finding?.message).toContain("observed the callback with wrong state answered 302");
  });

  it("holds no test source or stack frame", () => {
    const text = JSON.stringify(toLoginFailures([failed]));
    expect(text).not.toMatch(/login\.spec/);
    expect(text).not.toMatch(/\bat run\b/);
    expect(text).not.toContain("await expect");
  });

  it("gives passing tests no finding, and one entry per failed test", () => {
    const passed: LoginOutcome = { n: 1, name: "x", rules: ["AUTH-01"], ok: true };
    expect(toLoginFailures([passed, failed]).map((f) => f.test)).toEqual([2]);
  });

  it("stripSource drops stack frames, code frames and mentions of the spec file", () => {
    const text =
      "Timeout 5000ms exceeded.\n    at Object.run (login.spec.ts:1:1)\n  12 | await page.click()\nreal detail";
    expect(stripSource(text)).toBe("Timeout 5000ms exceeded.\nreal detail");
  });

  it("covers every login test number once", () => {
    expect(LOGIN_TESTS.map((t) => t.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe("M05.T16 masking in messages", () => {
  it("masks the secrets it is given and token shapes", () => {
    const outcome: LoginOutcome = {
      ...failed,
      failure: {
        rule: "AUTH-07",
        expected: "no token",
        observed:
          "cookie held refresh_token=abc123def and Bearer eyJhbGciOi.payload.sig and s3cr3t-value-xyz",
      },
    };
    const text = JSON.stringify(loginFindings([outcome], ["s3cr3t-value-xyz"]));
    for (const leaked of ["abc123def", "eyJhbGciOi", "s3cr3t-value-xyz"]) expect(text).not.toContain(leaked);
  });
});

describe("harness registration (M05.06)", () => {
  const target = {
    appUrl: "http://localhost:1",
    protectedPage: "/d",
    protectedApi: "/api/me",
  } as unknown as LoginTarget;

  it("registers a section named login", () => {
    const unregister = registerLoginCheck("stub", target);
    expect(registeredChecks().map((c) => c.name)).toEqual(["login"]);
    unregister();
    expect(registeredChecks()).toEqual([]);
  });

  it("registers nothing when potato is off", () => {
    registerLoginCheck("off", target);
    expect(registeredChecks()).toEqual([]);
  });

  it("loginCheck is named login", () => {
    expect(loginCheck(target).name).toBe("login");
  });
});
