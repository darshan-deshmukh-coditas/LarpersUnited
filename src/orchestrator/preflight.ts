/**
 * The preflight station, station 0, word "understand" (M14.03, spec §2 station 0, §7c, §0 rules).
 *
 * In order:
 *   1. services: `resolveServices`, written to `logs/services.json` and the head of `RUN_REPORT.md`;
 *      a non-empty `missing` list is a missing secret (case c);
 *   2. the Anthropic assert on `models.yaml` (before any model call) [S19];
 *   3. `probeModels()`: every pool needs a healthy model that calls tools;
 *   4. the gate tools: gitleaks, semgrep, opencode, Playwright's Chromium;
 *   5a. `seedIfEmpty`: an empty target (only `.git` / `.factory`) gets the starter app as its first commit;
 *   5. `npm-login.sh` then `npm ci --prefer-offline` (Sunset on), or a plain `npm ci` (off);
 *      a 401 or an unreachable registry is case (c);
 *   6. `checkPotatoCredentials()` when Potato is `full` (AUTH-09);
 *   7. `baseline.capture(target)` (tests, lint with Sunset, screens), written to `baseline.json`;
 *   8. `buildRepoMap(target)` (M10);
 *   9. `writeAgentsMd(baseWorktree)` (M10).
 *
 * Any case (c) problem asks the question and stops the run: nothing after preflight can proceed.
 * The plan lists the probes before the Anthropic assert; the assert runs first here so a forbidden
 * endpoint is refused before any model is called (M14.T02).
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { FACTORY_ROOT, type Config } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import {
  resolveServices,
  type PotatoMode,
  type Services,
  type SunsetMode,
  userNpmrcHasSunsetToken,
} from "../core/services.js";
import type { RunContext, Station, StationResult } from "../core/station.js";
import { capture } from "../gates/baseline.js";
import type { Baseline } from "../gates/baseline-schema.js";
import { checkPotatoCredentials, type PotatoCheckResult } from "../harness/potato-check.js";
import { DEFAULT_MODELS_FILE, ForbiddenProvider, loadModels, type ModelRegistry } from "../router/models.js";
import { probeModels, type ProbeRow } from "../router/probe.js";
import type { Router } from "../router/router.js";
import { ask } from "./questions.js";
import { buildRepoMap } from "../context/repo-map.js";
import { renderMapMd, summarizeModules } from "../context/module-summaries.js";
import { writeAgentsMd } from "../context/agents-md.js";
import { RUN_REPORT_FILE as REPORT_FILE } from "../status/run-report.js";
import { SERVICES_FILE } from "../status/trail.js";
import { seedIfEmpty, type SeedResult } from "./seed.js";

export const PREFLIGHT_STEPS = [
  "services",
  "anthropic",
  "probe",
  "tools",
  "seed",
  "install",
  "potato",
  "baseline",
  "repo-map",
  "agents-md",
] as const;
export type PreflightStep = (typeof PREFLIGHT_STEPS)[number];

export const REQUIRED_TOOLS = ["gitleaks", "semgrep", "opencode", "chromium"] as const;

export type InstallResult =
  | { ok: true; log: string }
  | { ok: false; problem: "registry 401" | "registry unreachable" | "npm ci failed"; log: string };

export interface PreflightDeps {
  /** The router, built only after the Anthropic assert. */
  router: () => Router;
  /** Check this models file for Anthropic endpoints. Default `models.yaml`. */
  modelsFile?: string;
  loadRegistry?: (file: string) => ModelRegistry;
  probe?: (router: Router, store: RunStore) => Promise<ProbeRow[]>;
  /** Gate tools that are not installed. */
  missingTools?: () => Promise<string[]>;
  /** Copy the starter app into an empty target and commit it. */
  seed?: (target: string) => Promise<SeedResult>;
  install?: (target: string, sunset: SunsetMode, config: Config) => Promise<InstallResult>;
  potato?: (config: Config, mode: PotatoMode) => Promise<PotatoCheckResult>;
  baseline?: (target: string, store: RunStore) => Promise<Baseline>;
  repoMap?: typeof buildRepoMap;
  agentsMd?: (worktree: string, baseline: Baseline) => string;
  /** `gh auth status` (non-fatal note). Default runs the real gh. */
  githubCheck?: () => Promise<{ ok: boolean; note: string }>;
  /** Where `AGENTS.md` goes. Default: the target itself. */
  baseWorktree?: (target: string) => string;
}

/** The POSIX bash: Git Bash on Windows (the `bash` on PATH may be WSL's). */
export function bashPath(): string {
  if (process.platform !== "win32") return "bash";
  const execPath = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
  return path.resolve(execPath, "..", "..", "..", "bin", "bash.exe");
}

function runCommand(
  file: string,
  args: readonly string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; shell?: boolean },
): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      [...args],
      { cwd: options.cwd, env: options.env, shell: options.shell ?? false, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
        resolve({ code, out: `${stdout}${stderr}` });
      },
    );
  });
}

/** `npm-login.sh` (the target's own when it has one) and `npm ci --prefer-offline`. */
export async function defaultInstall(
  target: string,
  sunset: SunsetMode,
  config: Config,
  options: { env?: NodeJS.ProcessEnv } = {},
): Promise<InstallResult> {
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env };
  for (const name of ["NPM_THERIXAI_USERNAME", "NPM_THERIXAI_PASSWORD"] as const) {
    const value = config.env[name];
    if (value !== undefined && env[name] === undefined) env[name] = value;
  }
  let log = "";
  // A token already in ~/.npmrc is enough: npm ci uses it, so the login (which needs the
  // username and password) is skipped.
  const hasAccount = env.NPM_THERIXAI_USERNAME !== undefined && env.NPM_THERIXAI_USERNAME !== "";
  if (sunset === "on" && (hasAccount || !userNpmrcHasSunsetToken())) {
    const own = path.join(target, "scripts", "npm-login.sh");
    const script = existsSync(own) ? own : path.join(FACTORY_ROOT, "scripts", "npm-login.sh");
    const login = await runCommand(bashPath(), [script], { cwd: target, env });
    log += login.out;
    if (login.code !== 0) {
      const problem = /registry 401/.test(login.out)
        ? "registry 401"
        : login.code === 2
          ? "registry unreachable"
          : "registry 401";
      return { ok: false, problem, log };
    }
  }
  // A pnpm repo (pnpm-lock.yaml): pnpm install, frozen first, then a plain install if the lock is stale.
  if (existsSync(path.join(target, "pnpm-lock.yaml"))) {
    const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
    const shell = process.platform === "win32";
    let res = await runCommand(pnpm, ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: target, env, shell });
    log += res.out;
    if (res.code !== 0) {
      res = await runCommand(pnpm, ["install", "--prefer-offline"], { cwd: target, env, shell });
      log += res.out;
    }
    if (res.code !== 0) {
      const problem = /\b401\b|E401|ERR_PNPM_FETCH_401/.test(res.out) ? "registry 401" : "npm ci failed";
      return { ok: false, problem, log };
    }
    return { ok: true, log };
  }
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  // No lockfile (a fresh GitHub repo): `npm ci` would refuse, so fall back to `npm install`.
  const hasLock = existsSync(path.join(target, "package-lock.json"));
  const verb = hasLock ? "ci" : "install";
  const args = sunset === "on" ? [verb, "--prefer-offline"] : [verb];
  const ci = await runCommand(npm, args, { cwd: target, env, shell: process.platform === "win32" });
  log += ci.out;
  if (ci.code !== 0) {
    const problem = /\b401\b|E401/.test(ci.out) ? "registry 401" : "npm ci failed";
    return { ok: false, problem, log };
  }
  return { ok: true, log };
}

/** `gh auth status`: logged in or not. Never throws. */
export async function defaultGithubCheck(): Promise<{ ok: boolean; note: string }> {
  const { ghAvailable } = await import("../github/index.js");
  const ok = await ghAvailable();
  return {
    ok,
    note: ok
      ? "gh is logged in: pushes and PRs on"
      : "gh is missing or not logged in: no PRs (run `gh auth login`)",
  };
}

function onPath(tool: string): boolean {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [tool], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function defaultMissingTools(): Promise<string[]> {
  const missing: string[] = [];
  for (const tool of ["gitleaks", "semgrep"]) if (!onPath(tool)) missing.push(tool);
  const localOpencode = path.join(FACTORY_ROOT, "node_modules", ".bin", "opencode");
  if (!existsSync(localOpencode) && !existsSync(`${localOpencode}.cmd`) && !onPath("opencode"))
    missing.push("opencode");
  try {
    if (!existsSync(chromium.executablePath())) missing.push("chromium");
  } catch {
    missing.push("chromium");
  }
  return Promise.resolve(missing);
}

/** Pools with no healthy model that can call tools (a pool whose models take no tools needs a healthy one). */
export function unhealthyPools(registry: ModelRegistry, rows: readonly ProbeRow[]): string[] {
  const byRef = new Map(rows.map((row) => [row.model, row]));
  const bad: string[] = [];
  for (const [pool, models] of registry.pools) {
    if (models.length === 0) continue;
    const ok = models.some((model) => {
      const row = byRef.get(model.ref);
      return row?.status === "healthy" && row.toolCall !== false;
    });
    if (!ok) bad.push(pool);
  }
  return bad;
}

export interface PreflightStation extends Station {
  /** The steps run by the last `run`, in order (M14.T01). */
  readonly ran: PreflightStep[];
}

export function createPreflightStation(deps: PreflightDeps): PreflightStation {
  const ran: PreflightStep[] = [];
  return {
    name: "understand",
    ran,
    async run(ctx: RunContext): Promise<StationResult> {
      ran.length = 0;
      const { store } = ctx;
      const target = store.target;
      const emit = (type: string, data: unknown) =>
        ctx.events.append({ runId: store.runId, station: "understand", type, data });
      const step = (name: PreflightStep, data: unknown = null) => {
        ran.push(name);
        emit("preflight.step", { step: name, ...(data === null ? {} : { data }) });
      };
      const stop = (text: string): StationResult => {
        ask(ctx, { case: "c", text, blocks: [], station: "understand" });
        store.writeLog("preflight.json", `${JSON.stringify({ ok: false, ran, stop: text }, null, 2)}\n`);
        return { ok: false, note: text };
      };
      const refuse = (text: string): StationResult => {
        emit("preflight.refused", { text });
        store.writeLog("preflight.json", `${JSON.stringify({ ok: false, ran, refused: text }, null, 2)}\n`);
        return { ok: false, note: text };
      };

      // 1. services
      const services: Services = resolveServices(ctx.config);
      store.writeText(SERVICES_FILE, `${JSON.stringify(services, null, 2)}\n`);
      store.writeText(
        REPORT_FILE,
        [
          `# Run report · ${store.runId}`,
          "",
          "## Services",
          "",
          ...services.notes.map((n) => `- ${n}`),
          "",
        ].join("\n"),
      );
      step("services", { potato: services.potato, sunset: services.sunset });
      if (services.missing.length > 0) {
        return stop(
          `missing secret: ${services.missing.join(", ")} (set them in .env or turn the service off)`,
        );
      }

      // 2. Anthropic assert, before any model call
      const modelsFile = deps.modelsFile ?? DEFAULT_MODELS_FILE;
      try {
        (deps.loadRegistry ?? loadModels)(modelsFile);
      } catch (error) {
        if (error instanceof ForbiddenProvider) return refuse(`models.yaml refused: ${error.message}`);
        throw error;
      }
      step("anthropic");

      // 3. probes
      const router = deps.router();
      const rows = await (deps.probe ?? ((r, s) => probeModels(r, { store: s })))(router, store);
      const bad = unhealthyPools(router.registry, rows);
      step("probe", { healthy: rows.filter((r) => r.status === "healthy").length, of: rows.length });
      if (bad.length > 0) return stop(`no healthy tool-calling model in pool(s): ${bad.join(", ")}`);

      // 4. tools
      const missingTools = await (deps.missingTools ?? defaultMissingTools)();
      step("tools", { missing: missingTools });
      if (missingTools.length > 0) return stop(`missing tool(s): ${missingTools.join(", ")}`);

      // 5a. an empty target (only .git / .factory) gets the starter app as its first commit
      let seeded: SeedResult;
      try {
        seeded = await (deps.seed ?? seedIfEmpty)(target);
      } catch (error) {
        step("seed", { seeded: false, error: (error as Error).message });
        return stop(`could not seed the empty target with the starter app: ${(error as Error).message}`);
      }
      step("seed", seeded);
      if (seeded.seeded) emit("target.seeded", seeded);

      // 5. registry login and install
      const installed = await (deps.install ?? defaultInstall)(target, services.sunset, ctx.config);
      store.writeLog("install.log", installed.log);
      step("install", { ok: installed.ok, sunset: services.sunset });
      if (!installed.ok) return stop(installed.problem);

      // 5b. GitHub: a non-fatal note on whether gh is logged in (pushes and PRs fail soft without it)
      const gh = await (deps.githubCheck ?? defaultGithubCheck)().catch((error: unknown) => ({
        ok: false,
        note: `gh check failed: ${(error as Error).message}`,
      }));
      emit("preflight.github", gh);
      store.writeLog(
        "github.json",
        `${JSON.stringify(gh, null, 2)}
`,
      );
      store.writeText(
        REPORT_FILE,
        `- GitHub: ${gh.note}
`,
        { append: true },
      );

      // 6. Potato client_credentials, only when full
      if (services.potato === "full") {
        const potato = await (
          deps.potato ?? ((config: Config, mode: PotatoMode) => checkPotatoCredentials(config.env, { mode }))
        )(ctx.config, services.potato);
        step("potato", { ok: potato.ok, environment: potato.environment });
        if (!potato.ok) return stop(`Potato credentials: ${potato.error ?? "check failed"}`);
      }

      // 7. baselines
      const baseline = await (deps.baseline ?? ((t, s) => capture(t, { store: s, install: "if-missing" })))(
        target,
        store,
      );
      if (!existsSync(path.join(store.dir, "baseline.json"))) {
        store.writeText("baseline.json", `${JSON.stringify(baseline, null, 2)}\n`);
      }
      step("baseline", { testCount: baseline.testCount, lintCount: baseline.lintCount });

      // 8. repo map, 9. AGENTS.md
      const map = await (deps.repoMap ?? buildRepoMap)(target);
      const summaries = await summarizeModules(map, { router });
      store.writeText("map.md", renderMapMd(map, summaries));
      step("repo-map");
      const agentsFile = (deps.agentsMd ?? ((w: string, b: Baseline) => writeAgentsMd(w, b)))(
        (deps.baseWorktree ?? ((t: string) => t))(target),
        baseline,
      );
      step("agents-md", { file: path.basename(agentsFile) });

      store.writeLog("preflight.json", `${JSON.stringify({ ok: true, ran }, null, 2)}\n`);
      return { ok: true, note: `preflight passed (${String(ran.length)} steps)` };
    },
  };
}
