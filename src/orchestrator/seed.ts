/**
 * Seed an empty target with a starter app (preflight step "seed").
 *
 * The factory changes an existing npm project: preflight runs `npm ci` and measures the target's
 * tests and lint. A target folder with nothing in it (at most `.git` and the factory's own
 * `.factory`) cannot be measured, so the starter app (Express API + Vite React page, Vitest, ESLint,
 * every npm script the factory calls) is copied in and committed as the first commit. A folder that
 * holds anything else is never touched.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import { git } from "./git.js";

/** The starter copied into an empty target. */
export const STARTER_DIR = path.join(FACTORY_ROOT, "test", "fixtures", "sample-app");

/** Entries an "empty" target may still have. */
const IGNORED = new Set([".git", ".factory"]);
/** Never copied from the starter. */
const SKIP = new Set(["node_modules", "dist", "dist-server"]);

const IDENTITY = ["-c", "user.name=software-factory", "-c", "user.email=factory@localhost"];

export type SeedResult =
  { seeded: false } | { seeded: true; commit: string; files: number; gitInit: boolean };

/** True when the folder holds nothing but `.git` and `.factory`. */
export function isEmptyTarget(target: string): boolean {
  return readdirSync(target).every((name) => IGNORED.has(name));
}

/** Copy the starter into an empty target and commit it. No-op (seeded: false) otherwise. */
export async function seedIfEmpty(target: string, starter: string = STARTER_DIR): Promise<SeedResult> {
  if (!isEmptyTarget(target)) return { seeded: false };
  if (!existsSync(path.join(starter, "package.json"))) {
    throw new Error(`Starter app not found: ${starter}`);
  }
  const gitInit = !existsSync(path.join(target, ".git"));
  if (gitInit) execFileSync("git", ["init", "-q", "-b", "main"], { cwd: target, stdio: "ignore" });

  let files = 0;
  for (const name of readdirSync(starter)) {
    if (SKIP.has(name)) continue;
    cpSync(path.join(starter, name), path.join(target, name), {
      recursive: true,
      filter: (src) => !SKIP.has(path.basename(src)),
    });
    files++;
  }
  // The run folder lives in the target: keep it out of the commit even if git init just happened.
  const ignoreFile = path.join(target, ".gitignore");
  const ignore = existsSync(ignoreFile) ? readFileSync(ignoreFile, "utf8") : "";
  if (!ignore.split(/\r?\n/).includes(".factory/")) {
    writeFileSync(ignoreFile, `${ignore}${ignore === "" || ignore.endsWith("\n") ? "" : "\n"}.factory/\n`);
  }
  // The starter's package name becomes the folder's name.
  const pkgFile = path.join(target, "package.json");
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8")) as Record<string, unknown>;
  const name = path
    .basename(target)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  pkg.name = name === "" ? "app" : name;
  pkg.description = "Starter app seeded by the factory: Express API + Vite React page.";
  writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);

  await git(target, ["add", "-A"]);
  await git(target, [
    ...IDENTITY,
    "commit",
    "-q",
    "-m",
    "Starter app (seeded by the factory into an empty repo)",
  ]);
  const commit = (await git(target, ["rev-parse", "HEAD"])).trim();
  return { seeded: true, commit, files, gitInit };
}
