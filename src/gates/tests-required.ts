/**
 * Tests-required gate (§7b "Every change has tests" [S12]):
 * - a diff that changes source files must add or change at least one test file;
 * - for every test file the card's run covered, the test count must not drop below that file's
 *   baseline count (per file, decided with the user: the card runs only its own tests).
 *
 * Runs after run-checks, whose `data.testsByFile` it reads.
 */
import type { Gate } from "./gate.js";
import { isSource, isTestFile } from "./paths.js";

export const testsRequiredGate: Gate = {
  name: "tests-required",
  run({ diff, baseline, previous }) {
    const changed = diff.files.filter((file) => file.status !== "D");
    const source = diff.files.filter((file) => isSource(file.path));
    const tests = changed.filter((file) => isTestFile(file.path));

    if (source.length > 0 && tests.length === 0) {
      return Promise.resolve({
        ok: false,
        log: [
          "tests-required: source changed but no test file was added or changed",
          `source: ${source.map((file) => file.path).join(", ")}`,
        ].join("\n"),
        evidence: { files: source.map((file) => file.path) },
      });
    }

    const checks = previous.find((result) => result.gate === "run-checks");
    const counts = checks?.data?.testsByFile as Record<string, number> | undefined;
    if (!counts || checks?.data?.counted === false) {
      return Promise.resolve({
        ok: true,
        log: "tests-required: test change present; per-file counts not available, so not compared",
        evidence: { files: tests.map((file) => file.path) },
      });
    }

    const dropped = Object.entries(counts)
      .map(([file, n]) => ({ file, now: n, before: baseline.testsByFile[file] ?? 0 }))
      .filter((entry) => entry.now < entry.before);
    if (dropped.length > 0) {
      return Promise.resolve({
        ok: false,
        log: [
          "tests-required: test count dropped below the baseline",
          ...dropped.map((d) => `${d.file}: ${String(d.now)} test(s), baseline ${String(d.before)}`),
        ].join("\n"),
        evidence: { files: dropped.map((d) => d.file) },
      });
    }
    return Promise.resolve({
      ok: true,
      log: `tests-required: ${String(tests.length)} test file(s) changed; no file below its baseline count`,
      evidence: { files: tests.map((file) => file.path) },
    });
  },
};
