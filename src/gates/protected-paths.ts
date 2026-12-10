/**
 * Protected-paths gate (§5 guards). Fails when the diff:
 * - changes or deletes a protected file (lint/type/test-runner config, `.factory/`, `rules/`, `AGENTS.md`);
 * - changes or deletes an existing test file, unless the card names that exact file in `allowedFiles`;
 * - creates a test file outside `allowedFiles`.
 * A new test file inside `allowedFiles` is fine: that's the card writing its own tests.
 */
import type { Gate } from "./gate.js";
import { isProtected, isTestFile, matcher } from "./paths.js";

export const protectedPathsGate: Gate = {
  name: "protected-paths",
  run({ card, diff }) {
    const allowed = matcher(card.allowedFiles);
    const named = new Set(card.allowedFiles);
    const problems: { file: string; why: string }[] = [];

    for (const file of diff.files) {
      for (const p of file.from === undefined ? [file.path] : [file.path, file.from]) {
        if (isProtected(p)) problems.push({ file: p, why: "protected file" });
      }
      const existing = file.status === "R" ? file.from : file.status === "A" ? undefined : file.path;
      if (existing !== undefined && isTestFile(existing) && !named.has(existing)) {
        problems.push({ file: existing, why: "existing test the card didn't create" });
      }
      if (file.status !== "D" && isTestFile(file.path) && !allowed(file.path)) {
        problems.push({ file: file.path, why: "new test file outside allowedFiles" });
      }
    }

    if (problems.length === 0) {
      return Promise.resolve({
        ok: true,
        log: "protected-paths: no protected file touched",
        evidence: { files: [] },
      });
    }
    const files = [...new Set(problems.map((problem) => problem.file))];
    return Promise.resolve({
      ok: false,
      log: [
        `protected-paths: ${String(files.length)} protected path(s) touched`,
        ...problems.map((problem) => `${problem.file}: ${problem.why}`),
      ].join("\n"),
      evidence: { files },
    });
  },
};
