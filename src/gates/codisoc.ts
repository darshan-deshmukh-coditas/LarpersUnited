/**
 * The Codisoc gate (M09.07, M09.08, spec §7e). It holds the Codisoc pack's static checkers and runs
 * only when the target is a Codisoc repo (`apps/backend` and `apps/frontend`); on any other target it
 * passes at once and says it was skipped (spec §10).
 *
 * On a card's diff it runs:
 * - the Codisoc Semgrep rules (raw SQL, `.strict()`, RTK tags, `data-slot`): through the built-in
 *   scanner, on lines the card added;
 * - the ESLint additions (`eslint.codisoc.mjs`): the syntactic ones, on lines the card added;
 * - `prettier --check`, with the target's own config, on files that were clean before the card;
 * - the permission-key match, when either permission file changed;
 * - dependency-cruiser module boundaries, against the violations the preflight baseline recorded.
 *
 * Only new problems fail a card, so the factory never has to fix legacy code to land a feature.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ESLint, type Linter } from "eslint";
import * as prettier from "prettier";
import { cruise, type ICruiseOptions, type IConfiguration } from "dependency-cruiser";
import type { Citation } from "../core/schemas.js";
import { git } from "../orchestrator/git.js";
import { register as registerBaselineSection } from "./baseline.js";
import { GateRegistry, gates, type Gate } from "./gate.js";
import { isCodisocTarget } from "../rules/load.js";
import { assertPermissionKeysMatch } from "./codisoc-permission-keys.js";
import { scanSource } from "./codisoc-scan.js";

export const CODISOC_SECTION = "codisoc" as const;
const RULES_DIR = path.resolve(import.meta.dirname, "..", "..", "rules", "codisoc", "checkers");

export const BACKEND_PERMISSIONS = "apps/backend/src/feature-modules/permission/permission.constants.ts";
export const FRONTEND_PERMISSIONS = "apps/frontend/src/config/permissions.ts";

export { isCodisocTarget };

export interface CruiseViolation {
  from: string;
  to: string;
  rule: string;
}

/** The dependency-cruiser violations in `apps/backend/src` of `dir`. */
export async function backendViolations(
  dir: string,
  known: readonly CruiseViolation[] = [],
): Promise<CruiseViolation[]> {
  const backend = path.join(dir, "apps", "backend");
  if (!existsSync(path.join(backend, "src"))) return [];
  const config = createRequire(import.meta.url)(path.join(RULES_DIR, "depcruise.cjs")) as IConfiguration;
  const options: ICruiseOptions = {
    ruleSet: config,
    baseDir: backend,
    validate: true,
    ignoreKnown: true,
    ...(known.length === 0
      ? {}
      : {
          knownViolations: known.map((v) => ({
            type: "dependency" as const,
            from: v.from,
            to: v.to,
            rule: { name: v.rule, severity: "error" as const },
          })),
        }),
  };
  const result = await cruise(["src"], options);
  const output = result.output as {
    summary: { violations: { from: string; to: string; rule: { name: string; severity: string } }[] };
  };
  return output.summary.violations
    .filter((violation) => violation.rule.severity !== "ignore")
    .map((violation) => ({ from: violation.from, to: violation.to, rule: violation.rule.name }));
}

/** The `codisoc` baseline section: the module-boundary violations already on the base branch. */
export async function captureCodisocBaseline(
  target: string,
): Promise<{ depcruise: CruiseViolation[] } | undefined> {
  if (!isCodisocTarget(target)) return undefined;
  return { depcruise: await backendViolations(target) };
}

/** Add the `codisoc` section to `baseline.capture`. Safe on any target: it records nothing off Codisoc. */
export function registerCodisocBaseline(): void {
  registerBaselineSection(CODISOC_SECTION, (target) => captureCodisocBaseline(target));
}

const LINTABLE = /\.(?:[cm]?[jt]sx?)$/;

async function eslintAddedLines(
  dir: string,
  file: string,
): Promise<{ line: number; ruleId: string; message: string }[]> {
  const { codisocConfig } = (await import(
    pathToFileURL(path.join(RULES_DIR, "eslint.codisoc.mjs")).href
  )) as {
    codisocConfig: (options: { typed: boolean; basePath: string }) => Linter.Config[];
  };
  const eslint = new ESLint({
    cwd: dir,
    overrideConfigFile: true,
    overrideConfig: [
      ...codisocConfig({ typed: false, basePath: dir }),
      { linterOptions: { reportUnusedDisableDirectives: "off" } },
    ],
    ignore: false,
  });
  const [result] = await eslint.lintFiles([file]);
  return (result?.messages ?? []).flatMap((m) =>
    m.ruleId === null || m.fatal === true ? [] : [{ line: m.line, ruleId: m.ruleId, message: m.message }],
  );
}

/**
 * Prettier says the file is not formatted, with the target's own prettier config. A file that was
 * already unformatted on the base commit is left alone, so a card never has to reformat legacy code.
 */
async function newlyUnformatted(dir: string, startCommit: string, file: string): Promise<boolean> {
  const full = path.join(dir, file);
  const ignorePath = path.join(dir, ".prettierignore");
  const info = await prettier.getFileInfo(full, existsSync(ignorePath) ? { ignorePath } : {});
  if (info.ignored || info.inferredParser === null) return false;
  const options = { ...(await prettier.resolveConfig(full)), filepath: full };
  if (await prettier.check(readFileSync(full, "utf8"), options)) return false;
  const before = await git(dir, ["show", `${startCommit}:${file}`]).catch(() => undefined);
  return before === undefined || (await prettier.check(before, options));
}

export const codisocGate: Gate = {
  name: "codisoc",
  async run({ worktree, diff, baseline }) {
    if (!isCodisocTarget(worktree.dir)) {
      return { ok: true, log: "codisoc: skipped, the target is not a Codisoc repo", evidence: { files: [] } };
    }
    const problems: { citation: Citation; checker: string; message: string }[] = [];
    const problem = (file: string, line: number, checker: string, message: string): void => {
      problems.push({ citation: { file, line }, checker, message });
    };

    for (const file of diff.files) {
      if (file.status === "D" || (!LINTABLE.test(file.path) && !/\.(?:css|scss)$/.test(file.path))) continue;
      const full = path.join(worktree.dir, file.path);
      if (!existsSync(full)) continue;
      const added = new Set(file.added.map((line) => line.line));
      for (const found of scanSource(file.path, readFileSync(full, "utf8"))) {
        if (added.has(found.line)) problem(file.path, found.line, found.checker, found.message);
      }
      if (LINTABLE.test(file.path)) {
        for (const found of await eslintAddedLines(worktree.dir, file.path)) {
          if (added.has(found.line)) problem(file.path, found.line, found.ruleId, found.message);
        }
      }
    }

    for (const file of diff.files) {
      if (file.status === "D" || !existsSync(path.join(worktree.dir, file.path))) continue;
      if (await newlyUnformatted(worktree.dir, worktree.startCommit, file.path)) {
        problem(
          file.path,
          1,
          "codisoc/prettier",
          "The file is not formatted: run prettier on it (frontend-standards, done gate).",
        );
      }
    }

    const changed = new Set(diff.files.map((file) => file.path));
    if (changed.has(BACKEND_PERMISSIONS) || changed.has(FRONTEND_PERMISSIONS)) {
      try {
        assertPermissionKeysMatch(
          path.join(worktree.dir, BACKEND_PERMISSIONS),
          path.join(worktree.dir, FRONTEND_PERMISSIONS),
        );
      } catch (error) {
        problem(
          changed.has(BACKEND_PERMISSIONS) ? BACKEND_PERMISSIONS : FRONTEND_PERMISSIONS,
          1,
          "codisoc/permission-keys",
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    const section = baseline.sections[CODISOC_SECTION] as { depcruise?: CruiseViolation[] } | undefined;
    let boundaries = "no module-boundary baseline recorded: skipped";
    if (section?.depcruise !== undefined) {
      const fresh = await backendViolations(worktree.dir, section.depcruise);
      boundaries = `${String(fresh.length)} new module-boundary violation${fresh.length === 1 ? "" : "s"}`;
      for (const violation of fresh) {
        problem(
          `apps/backend/${violation.from}`,
          1,
          "codisoc/depcruise",
          `${violation.from} imports ${violation.to}: use that module's service instead.`,
        );
      }
    }

    if (problems.length === 0) {
      return { ok: true, log: `codisoc: no new problems (${boundaries})`, evidence: { files: [] } };
    }
    return {
      ok: false,
      log: [
        `codisoc: ${String(problems.length)} new problem${problems.length === 1 ? "" : "s"}`,
        ...problems.map((p) => `${p.citation.file}:${String(p.citation.line)} [${p.checker}] ${p.message}`),
      ].join("\n"),
      evidence: {
        files: [...new Set(problems.map((p) => p.citation.file))],
        citations: problems.map((p) => p.citation),
      },
      data: { problems: problems.map((p) => ({ ...p.citation, checker: p.checker })) },
    };
  },
};

/** Add the Codisoc gate to `registry`, skipping it when already there. It skips itself off Codisoc targets. */
export function registerCodisocGate(registry: GateRegistry = gates): void {
  if (!registry.names().includes(codisocGate.name)) registry.register(codisocGate);
}
