// M09.T17: the permission-key match, for the backend and frontend constants files.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertPermissionKeysMatch, comparePermissionKeys, permissionKeys } from "./permission-keys.js";

const BACKEND = `
export const M3_PERMISSIONS = {
  CREATE_RISK: 'risk:create',
  READ_RISK: 'risk:read',
  // DELETE_RISK: 'risk:delete',
} as const;
`;
const FRONTEND = `
export const PERMISSIONS = {
  CREATE_RISK: "risk:create",
  READ_RISK: "risk:read",
};
`;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function files(backend: string, frontend: string): [string, string] {
  const dir = mkdtempSync(path.join(tmpdir(), "perm-"));
  dirs.push(dir);
  writeFileSync(path.join(dir, "permission.constants.ts"), backend);
  writeFileSync(path.join(dir, "permissions.ts"), frontend);
  return [path.join(dir, "permission.constants.ts"), path.join(dir, "permissions.ts")];
}

describe("M09.T17 permission keys match 1:1", () => {
  it("reads NAME: 'value' entries and skips comments and quote style", () => {
    expect([...permissionKeys(BACKEND)].sort()).toEqual(["CREATE_RISK=risk:create", "READ_RISK=risk:read"]);
    expect(permissionKeys(FRONTEND)).toEqual(permissionKeys(BACKEND));
  });

  it("passes when both files hold the same keys", () => {
    expect(() => {
      assertPermissionKeysMatch(...files(BACKEND, FRONTEND));
    }).not.toThrow();
  });

  it("fails when the backend has a key the frontend lacks, and names it", () => {
    const backend = BACKEND.replace("} as const;", "  APPROVE_RISK: 'risk:approve',\n} as const;");
    const [b, f] = files(backend, FRONTEND);
    expect(comparePermissionKeys(backend, FRONTEND)).toEqual({
      onlyInBackend: ["APPROVE_RISK=risk:approve"],
      onlyInFrontend: [],
    });
    expect(() => {
      assertPermissionKeysMatch(b, f);
    }).toThrow(/only in .*permission\.constants\.ts: APPROVE_RISK=risk:approve/);
  });

  it("fails when a value differs, so a typo on one side shows on both lines", () => {
    const frontend = FRONTEND.replace("risk:read", "risk:view");
    expect(comparePermissionKeys(BACKEND, frontend)).toEqual({
      onlyInBackend: ["READ_RISK=risk:read"],
      onlyInFrontend: ["READ_RISK=risk:view"],
    });
  });

  it("fails when a file holds no keys at all, instead of passing on two empty sets", () => {
    const [b, f] = files(BACKEND, "export const nothing = 1;\n");
    expect(() => {
      assertPermissionKeysMatch(b, f);
    }).toThrow(/No permission keys found in .*permissions\.ts/);
  });
});
