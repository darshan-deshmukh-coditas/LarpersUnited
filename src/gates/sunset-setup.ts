/**
 * Sunset setup check (M06.02, spec §7d "The setup check"). It reads files, not screens, and runs
 * both in the code gate and at preflight, so the two always agree.
 *
 * It checks that `package.json` pins the exact Sunset version and has the peers, `.npmrc` has the
 * scope line and no token, `styles.css` and `base.css` are each imported once at the app entry,
 * no theme file is imported, no changed file sets `data-sunset-base="off"`, the provider sets
 * `contrast="aa"`, and the Jest transform line is there when the repo uses Jest.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Card } from "../core/schemas.js";
import type { Gate, GateInput, GateResult } from "./gate.js";
import { readSunsetBaseline } from "./sunset-baseline-schema.js";

export const SUNSET_PACKAGE = "@coditas-ai/sunset-ui";
export const SUNSET_SCOPE_LINE = "@coditas-ai:registry=https://npm.therixai.com/";

export type SetupCheckName =
  | "pinned-version"
  | "npmrc"
  | "css-imports"
  | "theme-file"
  | "base-off"
  | "contrast-aa"
  | "peers"
  | "jest-transform";

export interface SetupIssue {
  check: SetupCheckName;
  file: string;
  detail: string;
}

export interface SetupResult {
  /** The app does not depend on Sunset at all (spec §7d "If the codebase doesn't use Sunset yet"). */
  notInstalled: boolean;
  issues: SetupIssue[];
}

export interface SetupOptions {
  /** Files a card changed (repo-relative). Without it, every source file counts for `data-sunset-base`. */
  changedFiles?: readonly string[] | undefined;
  /** The exact version from `templates/sunset-version.txt`. */
  pinned?: string | undefined;
}

/** The version the factory pins, or `undefined` when `templates/sunset-version.txt` is missing. */
export function readPinnedVersion(
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."),
): string | undefined {
  const file = path.join(root, "templates", "sunset-version.txt");
  if (!existsSync(file)) return undefined;
  const version = readFileSync(file, "utf8").trim();
  return version === "" ? undefined : version;
}

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  jest?: unknown;
}

const SOURCE_DIRS = ["src", "app", "pages", "components"];
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|css|html)$/;
const ENTRY_CANDIDATES = [
  "src/main.tsx",
  "src/main.jsx",
  "src/main.ts",
  "src/main.js",
  "src/index.tsx",
  "src/index.jsx",
  "src/index.ts",
  "src/index.js",
  "app/layout.tsx",
  "app/layout.jsx",
  "src/app/layout.tsx",
  "src/app/layout.jsx",
  "pages/_app.tsx",
  "pages/_app.jsx",
];
const STYLES = `${SUNSET_PACKAGE}/styles.css`;
const BASE = `${SUNSET_PACKAGE}/base.css`;

function readText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

function walk(root: string, dir: string, out: string[]): void {
  let names: string[];
  try {
    names = readdirSync(path.join(root, dir));
  } catch {
    return;
  }
  for (const name of names) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const rel = `${dir}/${name}`;
    if (statSync(path.join(root, rel)).isDirectory()) walk(root, rel, out);
    else if (SOURCE_FILE.test(name)) out.push(rel);
  }
}

/** The app's source files (repo-relative, forward slashes), plus `index.html`. */
function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const dir of SOURCE_DIRS) walk(root, dir, files);
  if (existsSync(path.join(root, "index.html"))) files.push("index.html");
  return files;
}

/** The app entry: the script `index.html` loads, else the first well-known entry file. */
function findEntry(root: string): string | undefined {
  const html = readText(path.join(root, "index.html"));
  const script = html === undefined ? undefined : /<script[^>]*\bsrc=["']([^"']+)["']/i.exec(html)?.[1];
  if (script !== undefined) {
    const rel = script.replace(/^\/+/, "");
    const withTs = [rel, rel.replace(/\.js$/, ".tsx"), rel.replace(/\.js$/, ".ts")];
    const found = withTs.find((candidate) => existsSync(path.join(root, candidate)));
    if (found !== undefined) return found;
  }
  return ENTRY_CANDIDATES.find((candidate) => existsSync(path.join(root, candidate)));
}

function countOf(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/** The lowest `major.minor` a range allows, e.g. `^19.2.0` -> [19, 2]. */
function minimum(range: string): [number, number] | undefined {
  const match = /(\d+)\.(\d+)/.exec(range);
  return match === null ? undefined : [Number(match[1]), Number(match[2])];
}

function atLeast(range: string | undefined, major: number, minor: number): boolean {
  const min = range === undefined ? undefined : minimum(range);
  return min !== undefined && (min[0] > major || (min[0] === major && min[1] >= minor));
}

export function checkSunsetSetup(repoDir: string, options: SetupOptions = {}): SetupResult {
  const pkgText = readText(path.join(repoDir, "package.json"));
  if (pkgText === undefined) return { notInstalled: true, issues: [] };
  const pkg = JSON.parse(pkgText) as PackageJson;
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  const version = deps[SUNSET_PACKAGE];
  if (version === undefined) return { notInstalled: true, issues: [] };

  const issues: SetupIssue[] = [];
  const add = (check: SetupCheckName, file: string, detail: string): void => {
    issues.push({ check, file, detail });
  };

  // pinned-version (UI-19)
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version)) {
    add(
      "pinned-version",
      "package.json",
      `${SUNSET_PACKAGE} is "${version}": pin an exact version (no ^ or ~).`,
    );
  } else if (options.pinned !== undefined && version !== options.pinned) {
    add(
      "pinned-version",
      "package.json",
      `${SUNSET_PACKAGE} is ${version}, but the run pins ${options.pinned}.`,
    );
  }

  // peers
  const checks: [string, number, number][] = [
    ["react", 19, 2],
    ["react-dom", 19, 2],
    ["recharts", 3, 8],
  ];
  for (const [name, major, minor] of checks) {
    if (!atLeast(deps[name], major, minor)) {
      add(
        "peers",
        "package.json",
        `${name} must be ${String(major)}.${String(minor)} or newer (found ${deps[name] ?? "nothing"}).`,
      );
    }
  }

  // npmrc (UI-19)
  const npmrc = readText(path.join(repoDir, ".npmrc"));
  if (npmrc === undefined || !npmrc.split(/\r?\n/).some((line) => line.trim() === SUNSET_SCOPE_LINE)) {
    add("npmrc", ".npmrc", `.npmrc must contain the line ${SUNSET_SCOPE_LINE}`);
  }
  if (npmrc?.includes("_authToken") === true) {
    add("npmrc", ".npmrc", "The project .npmrc must not hold an _authToken: tokens belong in ~/.npmrc.");
  }

  // css imports, theme files, base-off (UI-02)
  const files = sourceFiles(repoDir);
  const texts = new Map<string, string>();
  for (const file of files) texts.set(file, readText(path.join(repoDir, file)) ?? "");
  const entry = findEntry(repoDir);
  const entryText =
    entry === undefined ? "" : (texts.get(entry) ?? readText(path.join(repoDir, entry)) ?? "");

  for (const css of [STYLES, BASE]) {
    const inEntry = countOf(entryText, css);
    const elsewhere = [...texts].filter(([file, text]) => file !== entry && text.includes(css));
    if (inEntry !== 1) {
      add(
        "css-imports",
        entry ?? "(no app entry found)",
        `${css} is imported ${String(inEntry)} times at the app entry; it must be once.`,
      );
    }
    for (const [file] of elsewhere)
      add("css-imports", file, `${css} is also imported outside the app entry.`);
  }

  const theme = new RegExp(
    `${SUNSET_PACKAGE.replace("/", "\\/")}\\/[^"'\\s)]*(?:lime|outfit|violet)[^"'\\s)]*`,
    "i",
  );
  for (const [file, text] of texts) {
    const hit = theme.exec(text);
    if (hit !== null)
      add("theme-file", file, `Theme file imported: ${hit[0]}. Only the default theme is allowed.`);
  }

  const baseOff = /data-sunset-base\s*=\s*\{?\s*["']off["']/;
  const scanned = options.changedFiles === undefined ? [...texts.keys()] : [...options.changedFiles];
  for (const file of scanned) {
    const text = texts.get(file) ?? readText(path.join(repoDir, file)) ?? "";
    if (baseOff.test(text)) add("base-off", file, 'data-sunset-base="off" is not allowed on new screens.');
  }

  // contrast-aa (UI-18)
  const providers = [...texts]
    .filter(([file]) => /\.[jt]sx$/.test(file))
    .flatMap(([file, text]) =>
      [...text.matchAll(/<SunsetProvider\b[^>]*>/g)].map((m) => ({ file, tag: m[0] })),
    );
  if (providers.length === 0) {
    add("contrast-aa", entry ?? "(no app entry found)", "No <SunsetProvider> found (UI-03, UI-18).");
  }
  for (const { file, tag } of providers) {
    if (!/contrast\s*=\s*\{?\s*["']aa["']/.test(tag))
      add("contrast-aa", file, '<SunsetProvider> must set contrast="aa".');
  }

  // jest-transform
  const jestConfig = ["jest.config.js", "jest.config.cjs", "jest.config.mjs", "jest.config.ts"].find((name) =>
    existsSync(path.join(repoDir, name)),
  );
  if (jestConfig !== undefined || deps.jest !== undefined || pkg.jest !== undefined) {
    const configText =
      jestConfig === undefined
        ? JSON.stringify(pkg.jest ?? {})
        : (readText(path.join(repoDir, jestConfig)) ?? "");
    if (!/transformIgnorePatterns/.test(configText) || !configText.includes("@coditas-ai/sunset-ui")) {
      add(
        "jest-transform",
        jestConfig ?? "package.json",
        "Jest needs transformIgnorePatterns that let @coditas-ai/sunset-ui and @shadcn/react through.",
      );
    }
  }

  return { notInstalled: false, issues };
}

/** Whether the app's provider uses `theme="system"` or `"dark"`, so the screen check also runs in dark mode. */
export function usesSystemOrDarkTheme(repoDir: string): boolean {
  return sourceFiles(repoDir)
    .filter((file) => /\.[jt]sx$/.test(file))
    .some((file) =>
      [...(readText(path.join(repoDir, file)) ?? "").matchAll(/<SunsetProvider\b[^>]*>/g)].some((m) =>
        /theme\s*=\s*\{?\s*["'](?:system|dark)["']/.test(m[0]),
      ),
    );
}

/** Layers that mean a card builds screens. */
const FRONTEND_LAYER = /^(?:page|screen|form|table|modal|component|ui|frontend|rtk|route-ui)/i;
export const isFrontendCard = (card: Card): boolean =>
  card.layers.some((layer) => FRONTEND_LAYER.test(layer));
/** The setup card may change `.npmrc` (spec §7d: package.json, lockfile, .npmrc, entry, test config). */
export const isSetupCard = (card: Card): boolean => card.allowedFiles.some((glob) => glob.endsWith(".npmrc"));

const keyOf = (check: string, file: string): string => `${check}|${file}`;

export const sunsetSetupGate: Gate = {
  name: "sunset-setup",
  service: "sunset",
  run: (input) => Promise.resolve(runSetupGate(input)),
};

function runSetupGate({ worktree, card, baseline, diff }: Omit<GateInput, "previous">): GateResult {
  const changedFiles = diff.files.filter((f) => f.status !== "D").map((f) => f.path);
  const result = checkSunsetSetup(worktree.dir, { changedFiles, pinned: readPinnedVersion() });

  if (result.notInstalled) {
    if (isFrontendCard(card) && !isSetupCard(card)) {
      return {
        ok: false,
        log: `sunset-setup: Sunset UI is not installed and card ${card.id} builds screens before the setup card. The setup card must come first.`,
        evidence: { files: ["package.json"] },
        data: { notInstalled: true, issues: [] },
      };
    }
    return {
      ok: true,
      log: "sunset-setup: Sunset UI is not installed; this card needs no Sunset setup",
      evidence: { files: [] },
      data: { notInstalled: true, issues: [] },
    };
  }

  const known = new Set(readSunsetBaseline(baseline).sunsetSetup.map((e) => keyOf(e.check, e.file)));
  const fresh = result.issues.filter((issue) => !known.has(keyOf(issue.check, issue.file)));
  const data = { notInstalled: false, issues: fresh, existing: result.issues.length - fresh.length };
  if (fresh.length === 0) {
    return {
      ok: true,
      log: `sunset-setup: ok (${String(data.existing)} problem(s) already on the base branch)`,
      evidence: { files: [] },
      data,
    };
  }
  return {
    ok: false,
    log: [
      `sunset-setup: ${String(fresh.length)} setup problem(s)`,
      ...fresh.map((i) => `${i.file} [${i.check}] ${i.detail}`),
    ].join("\n"),
    evidence: { files: [...new Set(fresh.map((i) => i.file))] },
    data,
  };
}
