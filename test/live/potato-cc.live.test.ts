// M05.T18 (live): checkPotatoCredentials() with the real non-production credentials gives
// ok:true and environment "non-production" (AUTH-09). Skips until the credentials and ENV=dev
// are in .env (M00.06).
import { describe, expect, it } from "vitest";
import { checkPotatoCredentials } from "../../src/harness/potato-check.js";
import { loadFactoryEnv, missingEnv } from "../support/env.js";

loadFactoryEnv();
const ready = missingEnv(["POTATO_CLIENT_ID", "POTATO_CLIENT_SECRET", "POTATO_BASE_URL"]).length === 0;

describe.skipIf(!ready)("M05.T18 checkPotatoCredentials (live)", () => {
  it("returns ok:true and non-production for the real credentials", async () => {
    const result = await checkPotatoCredentials(process.env);
    expect(result.error).toBeUndefined();
    expect(result).toEqual({ ok: true, checked: true, environment: "non-production" });
  });
});
