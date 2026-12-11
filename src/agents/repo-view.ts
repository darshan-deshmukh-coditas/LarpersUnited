/**
 * The repo view the planner reads (M07.05): `git ls-files` plus the first 20 lines of each module's
 * index file. M10's repo map exists (`src/context/repo-map.ts`) but the planner is not switched to it yet.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const LAYERS = [
  "route",
  "service",
  "repo",
  "schema",
  "migration",
  "page",
  "form",
  "table",
  "rtk-endpoint",
] as const;
export type Layer = (typeof LAYERS)[number];

/** Layers that live in the frontend. */
export const FRONTEND_LAYERS: readonly string[] = ["page", "form", "table", "rtk-endpoint"];

const SKIP_DIRS = new Set(["node_modules", ".git", ".factory", "dist", "dist-server", "coverage", "var"]);
const INDEX_FILE = /(^|\/)(index|main)\.(ts|tsx|js|jsx|mjs)$/;
const HEAD_LINES = 20;

/** Guess which layer a file belongs to from its path. Tests and unknown files give `undefined`. */
export function fileLayer(file: string): Layer | undefined {
  const f = file.replace(/\\/g, "/");
  if (/\.(test|spec)\.[a-z]+$/i.test(f) || /(^|\/)(__tests__|tests?)\//i.test(f)) return undefined;
  if (/migration/i.test(f)) return "migration";
  if (/(schema|model)s?(\.|\/)/i.test(f)) return "schema";
  if (/repo(sitory|sitories)?(\.|\/)/i.test(f)) return "repo";
  if (/service/i.test(f)) return "service";
  if (/(^|\/)([a-z]*api|endpoints?|rtk[a-z]*)\.(ts|tsx)$/i.test(f)) return "rtk-endpoint";
  if (/form/i.test(path.posix.basename(f))) return "form";
  if (/(table|columns)/i.test(path.posix.basename(f))) return "table";
  if (/(page|pages\/|screen)/i.test(f) && /\.(tsx|jsx)$/.test(f)) return "page";
  if (/(route|controller)/i.test(f) || /(^|\/)server\/(app|index)\.[a-z]+$/i.test(f)) return "route";
  return undefined;
}

export const isFrontendFile = (file: string): boolean => {
  const layer = fileLayer(file);
  return layer !== undefined && FRONTEND_LAYERS.includes(layer);
};

export interface RepoView {
  target: string;
  /** Repo-relative, forward slashes, sorted. */
  files: string[];
  /** First lines of each module's index file. */
  heads: { file: string; head: string }[];
  /** Command the planner uses when a card names none. */
  testCommand: string;
  has(file: string): boolean;
  size(file: string): number | undefined;
}

function listFiles(target: string): string[] {
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: target,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 32 * 1024 * 1024,
    });
    const files = out.split("\0").filter(Boolean);
    if (files.length > 0) return files.map((f) => f.replace(/\\/g, "/")).sort();
  } catch {
    /* not a git repo: walk instead */
  }
  const files: string[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
      else files.push(rel);
    }
  };
  walk(target, "");
  return files.sort();
}

export function repoView(target: string): RepoView {
  const files = listFiles(target).filter((f) => existsSync(path.join(target, f)));
  const heads = files
    .filter((f) => INDEX_FILE.test(f))
    .map((file) => ({
      file,
      head: readFileSync(path.join(target, file), "utf8").split(/\r?\n/).slice(0, HEAD_LINES).join("\n"),
    }));
  let testCommand = "npm test";
  try {
    const pkg = JSON.parse(readFileSync(path.join(target, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    if (pkg.scripts?.["test"] === undefined) testCommand = "npm run build";
  } catch {
    /* keep the default */
  }
  const set = new Set(files);
  return {
    target,
    files,
    heads,
    testCommand,
    has: (file) => set.has(file.replace(/\\/g, "/")),
    size: (file) => {
      try {
        return statSync(path.join(target, file)).size;
      } catch {
        return undefined;
      }
    },
  };
}

/** The view as text for a prompt. At most `maxFiles` file names. */
export function renderRepoView(view: RepoView, maxFiles = 300): string {
  const shown = view.files.slice(0, maxFiles);
  const more = view.files.length - shown.length;
  return [
    "Files:",
    ...shown.map((f) => {
      const layer = fileLayer(f);
      return layer ? `- ${f}  [${layer}]` : `- ${f}`;
    }),
    ...(more > 0 ? [`- ... and ${String(more)} more`] : []),
    "",
    `Default test command: ${view.testCommand}`,
    ...view.heads.flatMap((h) => ["", `Head of ${h.file}:`, "```", h.head, "```"]),
  ].join("\n");
}

/** A short description of the repo for the spec writers. */
export function repoSummary(target: string): string {
  return renderRepoView(repoView(target), 120);
}
