/**
 * Sealed tests (M08, spec §1 idea 2, §2 stations 2 and 6): the vault, the runner and the red check.
 *
 * The test author writes acceptance tests from `SPEC.md` before any code exists. They live in
 * `var/vault/<runId>/`, outside the target repo, so no coder can read them. Every file's sha256 is
 * in `manifest.json` and is checked before each integration run. The coder only ever sees failure
 * *messages* (see `orchestrator/integration.ts`).
 */
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FACTORY_ROOT } from "../core/config.js";
import type { PotatoMode } from "../core/services.js";
import { createWorktree, git, removeWorktree } from "../orchestrator/git.js";
import { exec } from "./exec.js";

export const DEFAULT_VAULT_ROOT = path.join(FACTORY_ROOT, "var", "vault");
const TEMPLATES = path.join(FACTORY_ROOT, "src", "gates", "templates");
const SEALED_DIR = ".sealed";
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;
const LOGIN_FILE = path.join(FACTORY_ROOT, "src", "harness", "login.spec.ts");

export const VaultFileSchema = z.object({
  path: z.string().min(1),
  sha256: z.string().length(64),
  criteria: z.array(z.string()),
  source: z.enum(["sealed", "login"]),
});
export type VaultEntry = z.infer<typeof VaultFileSchema>;

export const ManifestSchema = z.object({
  files: z.array(VaultFileSchema),
  redCheckedAt: z.string().optional(),
  /** Run-report notes, e.g. "login: off". */
  notes: z.array(z.string()).default([]),
});
export type Manifest = z.infer<typeof ManifestSchema>;

/** A test file the author wants in the vault. */
export interface VaultInput {
  /** Vault-relative, forward slashes: `api/<name>.test.ts`, `ui/<name>.spec.ts` or `login/<name>`. */
  path: string;
  content: string;
  criteria: string[];
  source?: "sealed" | "login";
}

export interface VaultOptions {
  /** Default `<factory>/var/vault`. */
  root?: string;
}

export function vaultDir(runId: string, options: VaultOptions = {}): string {
  if (!SAFE_SEGMENT.test(runId)) throw new Error(`Bad run id: ${runId}`);
  return path.join(options.root ?? DEFAULT_VAULT_ROOT, runId);
}

const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

function checkRelative(file: string): string[] {
  const segments = file.split("/");
  if (
    file.includes("\\") ||
    path.isAbsolute(file) ||
    segments.some((s) => !SAFE_SEGMENT.test(s) || s === "." || s === "..") ||
    segments.length < 2
  ) {
    throw new Error(`Not a safe vault path: ${file}`);
  }
  return segments;
}

const lock = (file: string): void => {
  chmodSync(file, 0o444);
};
const unlock = (file: string): void => {
  if (existsSync(file)) chmodSync(file, 0o644);
};

export function readManifest(dir: string): Manifest {
  const file = path.join(dir, "manifest.json");
  if (!existsSync(file)) return { files: [], notes: [] };
  return ManifestSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

function saveManifest(dir: string, manifest: Manifest): void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "manifest.json");
  unlock(file);
  writeFileSync(file, `${JSON.stringify(ManifestSchema.parse(manifest), null, 2)}\n`);
  lock(file);
}

/**
 * Write files into `var/vault/<runId>/` (merging with what is there, by path) and record their
 * sha256 and criteria in `manifest.json`. The files are read-only afterwards. Returns the vault dir.
 */
export function writeVault(runId: string, files: readonly VaultInput[], options: VaultOptions = {}): string {
  const dir = vaultDir(runId, options);
  mkdirSync(dir, { recursive: true });
  const manifest = readManifest(dir);
  for (const input of files) {
    checkRelative(input.path);
    const target = path.join(dir, ...input.path.split("/"));
    mkdirSync(path.dirname(target), { recursive: true });
    unlock(target);
    writeFileSync(target, input.content);
    lock(target);
    const entry: VaultEntry = {
      path: input.path,
      sha256: sha256(input.content),
      criteria: [...new Set(input.criteria)],
      source: input.source ?? "sealed",
    };
    manifest.files = [...manifest.files.filter((f) => f.path !== input.path), entry];
  }
  saveManifest(dir, manifest);
  return dir;
}

/** Delete files from the vault and the manifest. */
export function removeFromVault(dir: string, paths: readonly string[]): void {
  const manifest = readManifest(dir);
  for (const rel of paths) {
    checkRelative(rel);
    const target = path.join(dir, ...rel.split("/"));
    unlock(target);
    rmSync(target, { force: true });
  }
  manifest.files = manifest.files.filter((f) => !paths.includes(f.path));
  saveManifest(dir, manifest);
}

/** Add a run-report note to the manifest (once). */
export function addVaultNote(dir: string, note: string): void {
  const manifest = readManifest(dir);
  if (!manifest.notes.includes(note)) manifest.notes.push(note);
  saveManifest(dir, manifest);
}

/** Delete a whole vault (tests, and the end of a run). */
export function removeVault(dir: string): void {
  const manifest = readManifest(dir);
  for (const f of manifest.files) unlock(path.join(dir, ...f.path.split("/")));
  unlock(path.join(dir, "manifest.json"));
  rmSync(dir, { recursive: true, force: true });
}

export interface VaultCheck {
  ok: boolean;
  problems: string[];
}

/** Re-hash every vault file against `manifest.json`. */
export function verifyVault(dir: string): VaultCheck {
  const problems: string[] = [];
  if (!existsSync(path.join(dir, "manifest.json")))
    return { ok: false, problems: ["manifest.json is missing"] };
  const manifest = readManifest(dir);
  for (const entry of manifest.files) {
    const file = path.join(dir, ...entry.path.split("/"));
    if (!existsSync(file)) problems.push(`${entry.path} is missing`);
    else if (sha256(readFileSync(file)) !== entry.sha256)
      problems.push(`${entry.path} changed after it was sealed`);
  }
  return { ok: problems.length === 0, problems };
}

/** The vault's test source files as text, for the leak checks. */
export function vaultSources(dir: string): string[] {
  return readManifest(dir).files.map((f) => readFileSync(path.join(dir, ...f.path.split("/")), "utf8"));
}

// ---------- login tests (M08.06) ----------

const SIGN_IN = /\b(sign[- ]?in|log[- ]?in|login|logout|sign[- ]?out|protected|authenticat\w*|session)\b/i;

/** Criteria that touch sign-in. */
export function signInCriteria(criteria: readonly { id: string; text: string }[]): string[] {
  return criteria.filter((c) => SIGN_IN.test(c.text)).map((c) => c.id);
}

/**
 * Copy M05's 7 login tests into the vault (`source: "login"`) when the spec touches sign-in and Potato
 * is `stub` or `full`. With Potato off, no login entry is written and the manifest says "login: off".
 * Returns whether the login tests were added.
 */
export function addLoginTests(
  dir: string,
  spec: { criteria: readonly { id: string; text: string }[]; api: { needsLogin: boolean } },
  potato: PotatoMode,
  loginFile: string = LOGIN_FILE,
): boolean {
  const ids = signInCriteria(spec.criteria);
  if (!spec.api.needsLogin && ids.length === 0) return false;
  if (potato === "off") {
    addVaultNote(dir, "login: off");
    return false;
  }
  const runId = path.basename(dir);
  writeVault(
    runId,
    [
      {
        path: "login/login.spec.ts",
        content: readFileSync(loginFile, "utf8"),
        criteria: ids,
        source: "login",
      },
    ],
    { root: path.dirname(dir) },
  );
  return true;
}

// ---------- the runner (M08.03) ----------

export interface SealedResult {
  /** Vault-relative file. */
  file: string;
  /** Title path (`describe > it`); the file path for a file that did not load. */
  test: string;
  /** `broken`: the file did not load or hit a syntax, import or reference error. */
  status: "passed" | "failed" | "broken";
  message: string;
}

export interface SealedRun {
  results: SealedResult[];
  notes: string[];
}

export interface RunSealedOptions {
  /** Where the app answers, for the Playwright UI tests. Without it, UI tests are not run. */
  baseUrl?: string;
  timeoutMs?: number;
  /** Where to write the runners' JSON reports. Default: inside `dir`, under `.sealed/`. */
  scratch?: string;
}

const BROKEN =
  /Cannot find (?:module|package)|Failed to (?:resolve|load)|SyntaxError|ReferenceError|Transform failed|Unexpected token|is not defined|is not a function|is not a constructor|does not provide an export/i;

const classify = (message: string): "failed" | "broken" => (BROKEN.test(message) ? "broken" : "failed");

interface VitestJson {
  testResults?: {
    name: string;
    status?: string;
    message?: string;
    assertionResults?: {
      ancestorTitles?: string[];
      title?: string;
      fullName?: string;
      status: string;
      failureMessages?: string[];
    }[];
  }[];
}

const forward = (p: string): string => p.split(path.sep).join("/");

/** The vault-relative path of a test file inside `<copy>/.sealed/` (robust to Windows short and long path forms). */
function vaultRelative(file: string): string {
  const all = forward(path.resolve(file));
  const marker = `/${SEALED_DIR}/`;
  const at = all.lastIndexOf(marker);
  return at < 0 ? all : all.slice(at + marker.length);
}

/** Per-test results from a Vitest (or Jest) JSON report. */
export function parseVitestJson(reportFile: string): SealedResult[] {
  if (!existsSync(reportFile)) return [];
  const data = JSON.parse(readFileSync(reportFile, "utf8")) as VitestJson;
  const out: SealedResult[] = [];
  for (const suite of data.testResults ?? []) {
    const file = vaultRelative(suite.name);
    const assertions = suite.assertionResults ?? [];
    if (assertions.length === 0 && suite.status === "failed") {
      out.push({
        file,
        test: file,
        status: "broken",
        message: suite.message ?? "the test file failed to load",
      });
      continue;
    }
    for (const a of assertions) {
      if (a.status === "skipped" || a.status === "pending" || a.status === "todo") continue;
      const test =
        [...(a.ancestorTitles ?? []), a.title ?? ""].filter(Boolean).join(" > ") || a.fullName || "?";
      if (a.status === "passed") out.push({ file, test, status: "passed", message: "" });
      else {
        const message = (a.failureMessages ?? []).join("\n");
        out.push({ file, test, status: classify(message), message });
      }
    }
  }
  return out;
}

interface PwSuite {
  title?: string;
  file?: string;
  suites?: PwSuite[];
  specs?: {
    title: string;
    file?: string;
    tests?: {
      results?: { status: string; error?: { message?: string }; errors?: { message?: string }[] }[];
    }[];
  }[];
}

/** Per-test results from a Playwright JSON report. */
export function parsePlaywrightJson(reportFile: string): SealedResult[] {
  if (!existsSync(reportFile)) return [];
  const data = JSON.parse(readFileSync(reportFile, "utf8")) as {
    suites?: PwSuite[];
    errors?: { message?: string }[];
  };
  const out: SealedResult[] = [];
  const walk = (suite: PwSuite, titles: string[], file: string): void => {
    for (const spec of suite.specs ?? []) {
      const results = spec.tests?.flatMap((t) => t.results ?? []) ?? [];
      const bad = results.find((r) => r.status !== "passed" && r.status !== "skipped");
      const message = bad ? (bad.error?.message ?? bad.errors?.[0]?.message ?? bad.status) : "";
      out.push({
        file,
        test: [...titles, spec.title].join(" > "),
        status: bad ? classify(message) : "passed",
        message,
      });
    }
    for (const inner of suite.suites ?? [])
      walk(inner, inner.file ? titles : [...titles, inner.title ?? ""], file);
  };
  for (const top of data.suites ?? []) {
    const file = `ui/${path.basename(top.file ?? top.title ?? "")}`;
    walk(top, [], file);
  }
  for (const error of data.errors ?? []) {
    out.push({ file: "ui", test: "ui", status: "broken", message: error.message ?? "playwright error" });
  }
  return out;
}

function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, dest);
    else {
      copyFileSync(source, dest);
      chmodSync(dest, 0o644); // the copy is throwaway; the vault stays read-only
    }
  }
}

const hasFiles = (vault: string, prefix: string): boolean =>
  readManifest(vault).files.some((f) => f.path.startsWith(prefix) && f.source === "sealed");

/** Make `playwright/test` resolvable from `.sealed/`: link the factory's copy when the target has none. */
function ensurePlaywright(dir: string): string {
  const own = path.join(dir, "node_modules", "playwright");
  const sealedModules = path.join(dir, SEALED_DIR, "node_modules");
  if (existsSync(own)) return path.join(own, "cli.js");
  const factory = path.join(FACTORY_ROOT, "node_modules", "playwright");
  mkdirSync(sealedModules, { recursive: true });
  const link = path.join(sealedModules, "playwright");
  if (!existsSync(link)) symlinkSync(factory, link, process.platform === "win32" ? "junction" : "dir");
  return path.join(factory, "cli.js");
}

/**
 * Copy the vault into `<dir>/.sealed/`, drop in the sealed runner configs, run Vitest (API tests) and
 * Playwright (UI tests, when `baseUrl` is given) with JSON reporters and parse per-test results.
 */
export async function runSealed(
  vault: string,
  dir: string,
  options: RunSealedOptions = {},
): Promise<SealedRun> {
  const timeoutMs = options.timeoutMs ?? 5 * 60_000;
  const sealed = path.join(dir, SEALED_DIR);
  rmSync(sealed, { recursive: true, force: true });
  copyTree(vault, sealed);
  copyFileSync(path.join(TEMPLATES, "vitest.sealed.config.ts"), path.join(dir, "vitest.sealed.config.ts"));
  copyFileSync(
    path.join(TEMPLATES, "playwright.sealed.config.ts"),
    path.join(sealed, "playwright.sealed.config.ts"),
  );
  const scratch = options.scratch ?? sealed;
  mkdirSync(scratch, { recursive: true });

  const results: SealedResult[] = [];
  const notes: string[] = [];

  if (hasFiles(vault, "api/")) {
    const report = path.join(scratch, "vitest-report.json");
    const run = await exec(
      `npx vitest run --config vitest.sealed.config.ts --reporter=json --outputFile="${report}"`,
      dir,
      timeoutMs,
    );
    const parsed = parseVitestJson(report);
    if (parsed.length === 0)
      parsed.push(
        ...readManifest(vault)
          .files.filter((f) => f.path.startsWith("api/") && f.source === "sealed")
          .map<SealedResult>((f) => ({
            file: f.path,
            test: f.path,
            status: "broken",
            message: `vitest produced no report: ${run.output.slice(-600)}`,
          })),
      );
    results.push(...parsed);
  }

  if (hasFiles(vault, "ui/")) {
    if (options.baseUrl === undefined) {
      notes.push("UI tests not run: no app URL.");
    } else {
      const cli = ensurePlaywright(dir);
      const report = path.join(scratch, "playwright-report.json");
      const config = path.join(sealed, "playwright.sealed.config.ts");
      const run = await exec(`node "${cli}" test --config "${config}" --reporter=json`, dir, timeoutMs, {
        SEALED_BASE_URL: options.baseUrl,
        PLAYWRIGHT_JSON_OUTPUT_NAME: report,
      });
      const parsed = parsePlaywrightJson(report);
      if (parsed.length === 0) notes.push(`Playwright produced no report: ${run.output.slice(-400)}`);
      results.push(...parsed);
    }
  }
  return { results, notes };
}

// ---------- the red check (M08.04) ----------

export interface RedResult {
  /** Files with at least one assertion failure on the base commit: they stay. */
  kept: string[];
  /** Files whose tests all pass on the base commit: they prove nothing and are removed. */
  dropped: string[];
  /** Files that do not load, or fail on an import or syntax error: removed, and sent back to the author once. */
  broken: string[];
  /** The load or syntax message per broken file, for the author. */
  brokenMessages: Record<string, string>;
  /**
   * UI files that could not run because the red check had no app URL. They stay in the vault: the
   * integration step starts the app and runs them there. Deleting them left UI criteria with no test.
   */
  unchecked: string[];
}

export interface RedOptions {
  /** The base commit. Default: the target's HEAD. */
  base?: string;
  /** Where the throwaway copy goes. Default: `<factory>/var/integration/red-<vault name>`. */
  copyRoot?: string;
  baseUrl?: string;
  /** Called with `sealed.dropped` and the like. */
  emit?: (type: string, data: unknown) => void;
  now?: () => Date;
}

/**
 * Run every sealed test against the base commit in a throwaway copy. A file that fails on an
 * assertion is kept, one that passes is dropped ("proves nothing"), one that errors on import or
 * syntax is `broken`. The vault keeps only the kept files and the manifest is stamped `redCheckedAt`.
 */
export async function assertRed(vault: string, target: string, options: RedOptions = {}): Promise<RedResult> {
  const manifest = readManifest(vault);
  const sealedFiles = manifest.files.filter((f) => f.source === "sealed").map((f) => f.path);
  const root = options.copyRoot ?? path.join(FACTORY_ROOT, "var", "integration");
  const base = options.base ?? (await git(target, ["rev-parse", "HEAD"])).trim();
  const name = `red-${path.basename(vault)}`;
  const worktree = await createWorktree({ target, runId: name, cardId: "base", root, from: base });
  let run: SealedRun;
  try {
    run = await runSealed(vault, worktree.dir, {
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    });
  } finally {
    await removeWorktree({ target, dir: worktree.dir });
    rmSync(path.join(root, name), { recursive: true, force: true });
  }

  const kept: string[] = [];
  const dropped: string[] = [];
  const broken: string[] = [];
  const brokenMessages: Record<string, string> = {};
  const unchecked: string[] = [];
  for (const file of sealedFiles) {
    const mine = run.results.filter((r) => r.file === file);
    const bad = mine.find((r) => r.status === "broken");
    if (mine.length === 0 && file.startsWith("ui/") && options.baseUrl === undefined) {
      unchecked.push(file);
    } else if (mine.length === 0) {
      broken.push(file);
      brokenMessages[file] = run.notes.join(" ") || "no tests ran from this file";
    } else if (bad) {
      broken.push(file);
      brokenMessages[file] = bad.message;
    } else if (mine.some((r) => r.status === "failed")) kept.push(file);
    else dropped.push(file);
  }
  for (const file of dropped)
    options.emit?.("sealed.dropped", { file, why: "passes on the base commit: proves nothing" });
  for (const file of broken) options.emit?.("sealed.broken", { file });
  for (const file of unchecked)
    options.emit?.("sealed.unchecked", { file, why: "UI test kept: no app URL for the red check" });
  removeFromVault(vault, [...dropped, ...broken]);
  const stamped = readManifest(vault);
  stamped.redCheckedAt = (options.now?.() ?? new Date()).toISOString();
  saveManifest(vault, stamped);
  return { kept, dropped, broken, brokenMessages, unchecked };
}
