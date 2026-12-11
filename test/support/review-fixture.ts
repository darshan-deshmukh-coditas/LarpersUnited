/** Reviewer fixtures (M11): the seeded diff as an M03 `Diff`, and its recorded fake-LLM answers. */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Card } from "../../src/core/schemas.js";
import type { ChangedFile, Diff } from "../../src/orchestrator/git.js";
import { REPO_ROOT } from "./paths.js";

export const SEEDED_DIR = path.join(REPO_ROOT, "test", "fixtures", "review", "seeded");

export const seededText = (name: string): string => readFileSync(path.join(SEEDED_DIR, name), "utf8");

/** A unified diff of added/modified files as an M03 `Diff`, with new-file line numbers. */
export function diffFromPatch(patch: string): Diff {
  const files: ChangedFile[] = [];
  let current: ChangedFile | undefined;
  let line = 0;
  for (const raw of patch.split(/\r?\n/)) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw);
    if (head?.[2] !== undefined) {
      current = { path: head[2], status: "M", added: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (raw.startsWith("new file mode")) current.status = "A";
    else if (raw.startsWith("deleted file mode")) current.status = "D";
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk?.[1] !== undefined) {
      line = Number(hunk[1]);
      continue;
    }
    if (raw.startsWith("+++") || raw.startsWith("---")) continue;
    if (raw.startsWith("+")) {
      current.added.push({ line, text: raw.slice(1) });
      line += 1;
    } else if (raw.startsWith(" ")) line += 1;
  }
  return { files, patch };
}

export const seededDiff = (): Diff => diffFromPatch(seededText("diff.patch"));

export const seededCard = (): Card => ({
  id: "C-USERS-1",
  title: "GET /users/:id returns one user",
  kind: "build",
  criteria: ["AC-USERS-1"],
  layers: ["route", "test"],
  allowedFiles: ["src/routes/users.ts", "src/routes/users.test.ts"],
  targetSymbols: [],
  ruleIds: [],
  testCommand: "npx vitest run src/routes/users.test.ts",
  dependsOn: [],
  priority: 1,
  contextTier: "S",
});
