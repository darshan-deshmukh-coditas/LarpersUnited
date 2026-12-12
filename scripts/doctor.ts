/**
 * `npm run doctor`: is this machine ready for a live `factory run`?
 *
 * Prints a checklist (OK / WARN / FAIL) with a fix hint per item. It never prints a secret value:
 * env vars are reported by NAME and "set" / "not set" only.
 *
 *   npm run doctor                         # offline checks only, no model calls
 *   npm run doctor -- --target <dir>       # also check a prepared demo target repo
 *   npm run doctor -- --probe              # also run preflight's model probe (one tiny call per keyed model)
 *
 * Config-dependent checks load the BUILT factory (`dist/`), so run `npm run build` first; the doctor
 * reads `.env` and `factory.config.yaml` exactly the way `factory run` does (src/core/config.ts).
 * The pure helpers are exported for scripts/doctor.test.ts.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import dotenv from "dotenv";

type ConfigModule = typeof import("../src/core/config.js");
type ServicesModule = typeof import("../src/core/services.js");
type ModelsModule = typeof import("../src/router/models.js");
type RouterModule = typeof import("../src/router/router.js");
type BudgetsModule = typeof import("../src/router/budgets.js");
type ProbeModule = typeof import("../src/router/probe.js");
type PreflightModule = typeof import("../src/orchestrator/preflight.js");
type ModelRegistry = import("../src/router/models.js").ModelRegistry;

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MIN_NODE: readonly [number, number] = [22, 12];

// ---------- pure helpers ----------

export type Status = "ok" | "warn" | "fail" | "info";

export interface Check {
  group: string;
  name: string;
  status: Status;
  detail: string;
  /** What to do about a WARN or FAIL. */
  fix?: string;
}

/** Is `version` (e.g. `v22.12.0`) at least `min`? */
export function nodeVersionOk(version: string, min: readonly [number, number] = MIN_NODE): boolean {
  const match = /^v?(\d+)\.(\d+)/.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > min[0] || (major === min[0] && minor >= min[1]);
}

/** Where a var's value comes from, the app's way: a non-empty process value wins over `.env`. */
export type EnvSource = "process" | "file" | "none";

export function envSource(
  name: string,
  fileValues: Readonly<Record<string, string | undefined>>,
  processEnv: Readonly<Record<string, string | undefined>>,
): EnvSource {
  const proc = processEnv[name];
  if (proc !== undefined && proc !== "") return "process";
  const file = fileValues[name];
  if (file !== undefined && file !== "") return "file";
  return "none";
}

export interface PoolInput {
  /** Pool name -> model refs (`id@provider`). */
  pools: Readonly<Record<string, readonly string[]>>;
  /** Provider name -> the env var holding its key. */
  keyEnv: Readonly<Record<string, string>>;
  isSet: (name: string) => boolean;
  /** Providers whose free models need no key (OpenCode Zen): they count as keyed. */
  anonymous?: ReadonlySet<string>;
}

export interface PoolCoverage {
  pool: string;
  /** Models in the pool whose provider has a key. */
  keyed: string[];
  /** Key env vars that would unlock more of this pool. */
  missingKeys: string[];
}

/** For each pool: which models have a key. Preflight stops when a pool has no healthy model. */
export function poolCoverage(input: PoolInput): PoolCoverage[] {
  return Object.entries(input.pools).map(([pool, refs]) => {
    const keyed: string[] = [];
    const missing = new Set<string>();
    for (const ref of refs) {
      const provider = ref.slice(ref.lastIndexOf("@") + 1);
      const env = input.keyEnv[provider];
      if (input.anonymous?.has(provider) === true || (env !== undefined && input.isSet(env))) keyed.push(ref);
      else if (env !== undefined) missing.add(env);
    }
    return { pool, keyed, missingKeys: [...missing] };
  });
}

/** True when `child` is `parent` or inside it (case-insensitive on Windows). */
export function isInside(
  parent: string,
  child: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const norm = (p: string) => {
    const resolved = path.resolve(p);
    return platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const rel = path.relative(norm(parent), norm(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Same folder, after resolving 8.3 short names and links. */
export function samePath(a: string, b: string): boolean {
  const real = (p: string) => {
    try {
      return realpathSync.native(p).toLowerCase();
    } catch {
      return path.resolve(p).toLowerCase();
    }
  };
  return real(a) === real(b);
}

const LABEL: Record<Status, string> = { ok: "[ OK ]", warn: "[WARN]", fail: "[FAIL]", info: "[INFO]" };
const COLOR: Record<Status, string> = {
  ok: "\x1b[32m",
  warn: "\x1b[33m",
  fail: "\x1b[31m",
  info: "\x1b[36m",
};

export function renderChecklist(checks: readonly Check[], color: boolean): string {
  const paint = (status: Status, text: string) => (color ? `${COLOR[status]}${text}\x1b[0m` : text);
  const lines: string[] = [];
  let group = "";
  for (const check of checks) {
    if (check.group !== group) {
      group = check.group;
      lines.push("", color ? `\x1b[1m${group}\x1b[0m` : group);
    }
    lines.push(`  ${paint(check.status, LABEL[check.status])} ${check.name}: ${check.detail}`);
    if (check.fix && (check.status === "warn" || check.status === "fail"))
      lines.push(`         fix: ${check.fix}`);
  }
  const count = (s: Status) => checks.filter((c) => c.status === s).length;
  lines.push(
    "",
    `${paint("ok", `${String(count("ok"))} ok`)}, ${paint("warn", `${String(count("warn"))} warn`)}, ${paint("fail", `${String(count("fail"))} fail`)}`,
  );
  lines.push(
    count("fail") === 0
      ? "Ready for a live run (see docs/LIVE_RUN.md)."
      : "Not ready: fix every FAIL above (see docs/LIVE_RUN.md, Troubleshooting).",
  );
  return `${lines.join("\n")}\n`;
}

export function exitCodeFor(checks: readonly Check[]): number {
  return checks.some((c) => c.status === "fail") ? 1 : 0;
}

// ---------- probes of the machine ----------

function onPath(tool: string): string | undefined {
  try {
    const out = execFileSync(process.platform === "win32" ? "where" : "which", [tool], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split(/\r?\n/)[0]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

function tryRun(file: string, args: readonly string[], cwd = ROOT): string | undefined {
  try {
    return execFileSync(file, [...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32" && file.endsWith(".cmd"),
      timeout: 30_000,
    }).trim();
  } catch {
    return undefined;
  }
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => {
      resolve(false);
    });
    server.listen(port, () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}

async function importDist<T>(relative: string): Promise<T> {
  return (await import(pathToFileURL(path.join(ROOT, "dist", relative)).href)) as T;
}

interface Options {
  probe: boolean;
  target?: string;
}

export function parseArgs(argv: readonly string[]): Options {
  const options: Options = { probe: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--probe") options.probe = true;
    else if (arg === "--target") {
      const value = argv[i + 1];
      if (value !== undefined) options.target = value;
      i += 1;
    }
  }
  return options;
}

// ---------- the checklist ----------

/** The code-S providers' keys under the names OpenCode itself reads (it inherits the process env only). */
const OPENCODE_ENV: Readonly<Record<string, readonly string[]>> = {
  "opencode-zen": ["OPENCODE_API_KEY"],
  nvidia: ["NVIDIA_API_KEY"],
  zai: ["ZHIPU_API_KEY"],
  google: ["GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  groq: ["GROQ_API_KEY"],
};

export async function collect(options: Options): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (check: Check) => checks.push(check);

  // --- runtime
  let G = "Runtime";
  add(
    nodeVersionOk(process.version)
      ? { group: G, name: "node", status: "ok", detail: process.version }
      : {
          group: G,
          name: "node",
          status: "fail",
          detail: `${process.version} (needs >= 22.12)`,
          fix: "nvm use 22 (see .nvmrc)",
        },
  );
  const gitVersion = tryRun("git", ["--version"]);
  add(
    gitVersion
      ? { group: G, name: "git", status: "ok", detail: gitVersion }
      : {
          group: G,
          name: "git",
          status: "fail",
          detail: "not on PATH",
          fix: "install Git for Windows (it also brings Git Bash)",
        },
  );
  if (process.platform === "win32" && gitVersion) {
    const execPath = tryRun("git", ["--exec-path"]) ?? "";
    const bash = path.resolve(execPath, "..", "..", "..", "bin", "bash.exe");
    add(
      existsSync(bash)
        ? { group: G, name: "Git Bash", status: "ok", detail: bash }
        : {
            group: G,
            name: "Git Bash",
            status: "fail",
            detail: `not at ${bash}`,
            fix: "reinstall Git for Windows with Git Bash",
          },
    );
  }
  add(
    existsSync(path.join(ROOT, "node_modules"))
      ? { group: G, name: "factory node_modules", status: "ok", detail: "installed" }
      : {
          group: G,
          name: "factory node_modules",
          status: "fail",
          detail: "missing",
          fix: "npm ci (in the factory repo)",
        },
  );
  const distOk = existsSync(path.join(ROOT, "dist", "cli.js"));
  add(
    distOk
      ? { group: G, name: "build (dist/cli.js)", status: "ok", detail: "present" }
      : { group: G, name: "build (dist/cli.js)", status: "fail", detail: "missing", fix: "npm run build" },
  );

  // --- tools preflight requires (REQUIRED_TOOLS in src/orchestrator/preflight.ts)
  G = "Tools (preflight step 4 stops the run on any missing one)";
  const localOpencode = path.join(
    ROOT,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "opencode.cmd" : "opencode",
  );
  const opencodeBin = existsSync(localOpencode) ? localOpencode : onPath("opencode");
  const opencodeVersion = opencodeBin ? tryRun(opencodeBin, ["--version"]) : undefined;
  add(
    opencodeBin
      ? {
          group: G,
          name: "opencode",
          status: "ok",
          detail: `${opencodeVersion ?? "version unknown"} (${opencodeBin === localOpencode ? "pinned local" : "PATH"})`,
        }
      : {
          group: G,
          name: "opencode",
          status: "fail",
          detail: "not found",
          fix: "npm ci in the factory repo (devDependency opencode-ai)",
        },
  );
  const gitleaks = onPath("gitleaks");
  add(
    gitleaks
      ? { group: G, name: "gitleaks", status: "ok", detail: gitleaks }
      : {
          group: G,
          name: "gitleaks",
          status: "fail",
          detail: "not on PATH",
          fix: "winget install Gitleaks.Gitleaks (or download gitleaks_windows_x64.zip from GitHub releases and put gitleaks.exe on PATH)",
        },
  );
  const semgrep = onPath("semgrep");
  add(
    semgrep
      ? { group: G, name: "semgrep", status: "ok", detail: semgrep }
      : {
          group: G,
          name: "semgrep",
          status: "fail",
          detail: "not on PATH",
          fix: "pip install semgrep (Python 3.9+), then make sure the pip Scripts folder is on PATH",
        },
  );
  try {
    const { chromium } = await import("playwright");
    const exe = chromium.executablePath();
    add(
      existsSync(exe)
        ? { group: G, name: "chromium (Playwright)", status: "ok", detail: "installed" }
        : {
            group: G,
            name: "chromium (Playwright)",
            status: "fail",
            detail: "browser not downloaded",
            fix: "npx playwright install chromium",
          },
    );
  } catch {
    add({
      group: G,
      name: "chromium (Playwright)",
      status: "fail",
      detail: "playwright not importable",
      fix: "npm ci, then npx playwright install chromium",
    });
  }

  // --- env, the app's way
  G = "Environment (.env names only, values never printed)";
  const envFile = path.join(ROOT, ".env");
  const fileValues = existsSync(envFile) ? dotenv.parse(readFileSync(envFile)) : {};
  add(
    existsSync(envFile)
      ? { group: G, name: ".env", status: "ok", detail: "present" }
      : {
          group: G,
          name: ".env",
          status: "fail",
          detail: "missing",
          fix: "cp .env.example .env and fill in the provider keys",
        },
  );
  const source = (name: string) => envSource(name, fileValues, process.env);
  const isSet = (name: string) => source(name) !== "none";

  if (!distOk) {
    add({
      group: G,
      name: "config checks",
      status: "fail",
      detail: "skipped (needs the build)",
      fix: "npm run build, then rerun npm run doctor",
    });
    return checks;
  }

  const { loadConfig } = await importDist<ConfigModule>("core/config.js");
  const { resolveServices } = await importDist<ServicesModule>("core/services.js");
  const { loadModels } = await importDist<ModelsModule>("router/models.js");

  let registry: ModelRegistry | undefined;
  try {
    registry = loadModels();
    add({
      group: G,
      name: "models.yaml",
      status: "ok",
      detail: `${String(registry.models.size)} models, ${String(registry.pools.size)} pools, no Anthropic endpoint`,
    });
  } catch (error) {
    add({
      group: G,
      name: "models.yaml",
      status: "fail",
      detail: error instanceof Error ? error.message : String(error),
      fix: "fix models.yaml (Anthropic endpoints and claude models are refused), or the FACTORY_SINGLE_* vars",
    });
  }

  // Which model mode is active (FACTORY_MODEL_MODE in .env or the shell).
  const single = registry?.single;
  add(
    single
      ? {
          group: G,
          name: "model mode",
          status: "warn",
          detail:
            `SINGLE: ${single.ref} in every pool (format ${single.format}` +
            (single.baseUrl
              ? ", provider built from FACTORY_SINGLE_BASE_URL"
              : ", provider from models.yaml") +
            `, key ${single.keyEnv}; same-family review ${single.allowSameFamilyReview ? "on" : "OFF"}` +
            `, mark-down ${single.noMarkdown ? "off (retry with backoff)" : "ON"})`,
          fix: "no fallback model: run `npm run doctor -- --probe`; set FACTORY_MODEL_MODE=multi to go back",
        }
      : { group: G, name: "model mode", status: "info", detail: "multi (the full roster in models.yaml)" },
  );
  if (single?.allowSameFamilyReview === false) {
    add({
      group: G,
      name: "single-model family rule",
      status: "fail",
      detail:
        "FACTORY_SINGLE_ALLOW_SAME_FAMILY_REVIEW=0 with one model: no reviewer or test author can be picked",
      fix: "set FACTORY_SINGLE_ALLOW_SAME_FAMILY_REVIEW=1",
    });
  }
  if (single?.format === "custom") {
    add({
      group: G,
      name: "single-model coder",
      status: "fail",
      detail:
        "FACTORY_SINGLE_FORMAT=custom: the coder runs through OpenCode, which speaks only OpenAI-compatible APIs, " +
        "so code cards cannot run (planning/review calls work through the router)",
      fix: "ask the organisers for an OpenAI-compatible endpoint (/chat/completions), or put an OpenAI-compatible proxy in front and use FACTORY_SINGLE_FORMAT=openai",
    });
  }

  if (registry) {
    const keyEnv: Record<string, string> = {};
    for (const [name, provider] of registry.providers) keyEnv[name] = provider.keyEnv;
    for (const [name, env] of Object.entries(keyEnv)) {
      const src = source(env);
      const used = [...registry.pools.values()].some((models) => models.some((m) => m.provider === name));
      add(
        src !== "none"
          ? {
              group: G,
              name: env,
              status: "ok",
              detail: `set (${src === "file" ? ".env" : "shell"}) - provider ${name}`,
            }
          : {
              group: G,
              name: env,
              status: used ? "warn" : "info",
              detail: `not set - provider ${name} will be skipped`,
              fix: `add ${env}=<key> to .env`,
            },
      );
    }
    const pools: Record<string, string[]> = {};
    for (const [pool, models] of registry.pools) pools[pool] = models.map((m) => m.ref);
    const anonymous = new Set(
      [...registry.providers].filter(([, p]) => p.anonymous === true).map(([name]) => name),
    );
    for (const row of poolCoverage({ pools, keyEnv, isSet, anonymous })) {
      add(
        row.keyed.length > 0
          ? {
              group: "Model pools (preflight needs a healthy model in EVERY pool)",
              name: row.pool,
              status: row.keyed.length > 1 ? "ok" : "warn",
              detail: `${String(row.keyed.length)} of ${String(pools[row.pool]?.length ?? 0)} models keyed (${row.keyed.join(", ")})`,
              ...(row.keyed.length > 1
                ? {}
                : { fix: `one model only, no fallback: set ${row.missingKeys.join(" or ")}` }),
            }
          : {
              group: "Model pools (preflight needs a healthy model in EVERY pool)",
              name: row.pool,
              status: "fail",
              detail: "no model has a key: preflight will stop",
              fix: `set at least one of ${row.missingKeys.join(", ")}`,
            },
      );
    }

    // OpenCode is a child process that inherits only the process env, not values read from .env.
    G = "OpenCode coder (child process sees the SHELL env only)";
    const codeProviders = [...new Set((registry.pools.get("code-S") ?? []).map((m) => m.provider))];
    for (const provider of codeProviders) {
      const names = OPENCODE_ENV[provider] ?? [keyEnv[provider] ?? "?"];
      const inShell = names.filter((n) => source(n) === "process");
      const factoryKey = keyEnv[provider] ?? "?";
      if (!isSet(factoryKey) && anonymous.has(provider)) {
        add({
          group: G,
          name: provider,
          status: "ok",
          detail: `${factoryKey} not set: its -free models run without a key inside OpenCode`,
        });
      } else if (!isSet(factoryKey)) {
        add({
          group: G,
          name: provider,
          status: "info",
          detail: `${factoryKey} not set: coder will not use ${provider}`,
        });
      } else if (inShell.length > 0) {
        add({
          group: G,
          name: provider,
          status: "ok",
          detail: `${inShell.join(", ")} exported to the shell`,
        });
      } else {
        add({
          group: G,
          name: provider,
          status: "warn",
          detail: `key is in .env but OpenCode reads ${names.join(" / ")} from the shell env`,
          fix:
            provider === "zai"
              ? "start the factory with `node --env-file=.env dist/cli.js ...` AND add ZHIPU_API_KEY (same value as ZAI_API_KEY) to .env"
              : "start the factory with `node --env-file=.env dist/cli.js ...` (see docs/LIVE_RUN.md)",
        });
      }
    }
  }

  // --- config + services
  G = "Config (factory.config.yaml)";
  type Cfg = ReturnType<ConfigModule["loadConfig"]>;
  let cfg: Cfg | undefined;
  try {
    cfg = loadConfig();
    add({ group: G, name: "factory.config.yaml", status: "ok", detail: "valid" });
  } catch (error) {
    add({
      group: G,
      name: "factory.config.yaml",
      status: "fail",
      detail: error instanceof Error ? error.message : String(error),
      fix: "fix the key named above (unknown keys stop the run)",
    });
  }
  if (cfg) {
    const services = resolveServices(cfg);
    add({
      group: G,
      name: "services",
      status: services.missing.length > 0 ? "fail" : "info",
      detail: `potato=${services.potato}, sunset=${services.sunset}`,
      fix: `set ${services.missing.join(", ")} or set the service to off`,
    });
    for (const note of services.notes) add({ group: G, name: "  note", status: "info", detail: note });
    const f = cfg.factory;
    add({
      group: G,
      name: "release target",
      status: f.release.target.kind === "docker" ? "warn" : "info",
      detail: `${f.release.target.kind}, preview port ${String(f.release.previewPort)}, health ${f.release.healthPath}`,
      fix: "docker deploy needs Docker Desktop running; local-preview is the safer demo choice",
    });
    if (f.release.target.kind === "docker") {
      const docker = tryRun("docker", ["info", "--format", "{{.ServerVersion}}"]);
      add(
        docker
          ? { group: G, name: "docker", status: "ok", detail: `engine ${docker}` }
          : {
              group: G,
              name: "docker",
              status: "fail",
              detail: "engine not reachable",
              fix: "start Docker Desktop, or set release.target.kind: local-preview",
            },
      );
    }
    add({
      group: G,
      name: "cut switches",
      status: "info",
      detail: `spec.council=${String(f.spec.council)} reviewers.ui=${String(f.reviewers.ui.enabled)} dashboard=${String(f.dashboard.enabled)} queue.parallel=${String(f.queue.parallel)} harness.lighthouse=${String(f.harness.lighthouse)} release.watch=${String(f.release.watch.enabled)} (watch ${String(f.release.watch.windowSeconds)}s)`,
    });
    add({
      group: G,
      name: "run window",
      status: "info",
      detail: `${String(f.run.windowMinutes ?? "none")} min, card max ${String(f.card.maxMinutes)} min x ${String(f.card.maxAttempts)} attempts`,
    });

    G = "Ports";
    if (f.dashboard.enabled) {
      add(
        (await portFree(f.dashboard.port))
          ? { group: G, name: `dashboard ${String(f.dashboard.port)}`, status: "ok", detail: "free" }
          : {
              group: G,
              name: `dashboard ${String(f.dashboard.port)}`,
              status: "fail",
              detail: "in use",
              fix: `stop what listens there (netstat -ano | findstr :${String(f.dashboard.port)}) or set dashboard.port`,
            },
      );
      add(
        existsSync(path.join(ROOT, "dashboard", "dist", "index.html"))
          ? { group: G, name: "dashboard build", status: "ok", detail: "dashboard/dist present" }
          : {
              group: G,
              name: "dashboard build",
              status: "warn",
              detail: "dashboard/dist missing: the page answers 404 (the API still works)",
              fix: "cd dashboard && npm ci && npm run build",
            },
      );
    }
    add(
      (await portFree(f.release.previewPort))
        ? { group: G, name: `preview ${String(f.release.previewPort)}`, status: "ok", detail: "free" }
        : {
            group: G,
            name: `preview ${String(f.release.previewPort)}`,
            status: "fail",
            detail: "in use",
            fix: `free it or set release.previewPort`,
          },
    );
  }

  // --- demo inputs
  G = "Demo inputs";
  const sample = path.join(ROOT, "test", "fixtures", "sample-app");
  const problem = path.join(ROOT, "test", "fixtures", "problems", "items-filter.md");
  add(
    existsSync(path.join(sample, "package-lock.json"))
      ? {
          group: G,
          name: "sample target",
          status: "ok",
          detail: "test/fixtures/sample-app (copy it out first, see docs/LIVE_RUN.md)",
        }
      : { group: G, name: "sample target", status: "warn", detail: "test/fixtures/sample-app missing" },
  );
  add(
    existsSync(problem)
      ? { group: G, name: "sample problem", status: "ok", detail: "test/fixtures/problems/items-filter.md" }
      : { group: G, name: "sample problem", status: "warn", detail: "missing" },
  );
  if (options.target !== undefined) {
    const target = path.resolve(options.target);
    if (!existsSync(target)) {
      add({
        group: G,
        name: "target",
        status: "fail",
        detail: `${target} does not exist`,
        fix: "prepare it (docs/LIVE_RUN.md step 3)",
      });
    } else {
      add(
        isInside(ROOT, target)
          ? {
              group: G,
              name: "target location",
              status: "fail",
              detail: "inside the factory repo",
              fix: "copy the app OUTSIDE the factory repo (worktrees and commits would hit the factory's own git)",
            }
          : { group: G, name: "target location", status: "ok", detail: target },
      );
      const top = tryRun("git", ["rev-parse", "--show-toplevel"], target);
      add(
        top && samePath(top, target)
          ? {
              group: G,
              name: "target git",
              status: "ok",
              detail: `repo root, HEAD ${tryRun("git", ["rev-parse", "--short", "HEAD"], target) ?? "?"}`,
            }
          : {
              group: G,
              name: "target git",
              status: "fail",
              detail: top ? `not the repo root (root is ${top})` : "not a git repo / no commit",
              fix: "git init -b main && git add -A && git commit -m baseline",
            },
      );
      const dirty = tryRun("git", ["status", "--porcelain"], target);
      add(
        dirty === ""
          ? { group: G, name: "target clean", status: "ok", detail: "no uncommitted changes" }
          : {
              group: G,
              name: "target clean",
              status: "warn",
              detail: "uncommitted changes",
              fix: "commit or stash before the run",
            },
      );
      add(
        existsSync(path.join(target, "package-lock.json"))
          ? {
              group: G,
              name: "target lockfile",
              status: "ok",
              detail: "package-lock.json (preflight runs npm ci)",
            }
          : {
              group: G,
              name: "target lockfile",
              status: "fail",
              detail: "no package-lock.json: preflight's npm ci fails",
              fix: "npm install once in the target and commit the lockfile",
            },
      );
      const pkgFile = path.join(target, "package.json");
      if (existsSync(pkgFile)) {
        const scripts =
          (JSON.parse(readFileSync(pkgFile, "utf8")) as { scripts?: Record<string, string> }).scripts ?? {};
        const missing = ["test", "lint", "typecheck", "build", "start"].filter(
          (s) => scripts[s] === undefined,
        );
        add(
          missing.length === 0
            ? {
                group: G,
                name: "target scripts",
                status: "ok",
                detail: "test, lint, typecheck, build, start",
              }
            : {
                group: G,
                name: "target scripts",
                status: "warn",
                detail: `missing: ${missing.join(", ")}`,
                fix: "the baseline and the preview call these npm scripts",
              },
        );
      }
    }
  }

  // --- optional live probe (the same probe preflight runs)
  if (options.probe && registry && cfg) {
    G = "Live model probe (one tiny call per keyed model)";
    const { Router } = await importDist<RouterModule>("router/router.js");
    const { Budgets } = await importDist<BudgetsModule>("router/budgets.js");
    const { probeModels } = await importDist<ProbeModule>("router/probe.js");
    const { unhealthyPools } = await importDist<PreflightModule>("orchestrator/preflight.js");
    const budgets = new Budgets(new Map([...registry.providers].map(([name, p]) => [name, p])));
    const router = new Router({
      registry,
      budgets,
      env: cfg.env,
      log: { call: () => undefined, event: () => undefined },
      timeoutMs: 30_000,
    });
    const rows = await probeModels(router, { timeoutMs: 30_000 });
    for (const row of rows) {
      add({
        group: G,
        name: row.model,
        status: row.status === "healthy" ? "ok" : row.detail === "no API key set" ? "info" : "warn",
        detail: `${row.status}${row.toolCall === null ? "" : row.toolCall ? ", tool call ok" : ", no tool call"}, ${String(row.ms)} ms${row.detail ? ` (${row.detail.slice(0, 160)})` : ""}`,
        fix: "check the key, the model id in models.yaml, or drop it from its pools",
      });
    }
    if (registry.single) {
      const ref = registry.single.ref;
      // JSON output: the planner, reviewers and gates all need parseable JSON (the repair retry helps, but costs a call).
      try {
        const reply = await router.callModel(ref, {
          station: "understand",
          timeoutMs: 60_000,
          messages: [
            { role: "system", content: "Reply with JSON only: no prose, no code fences." },
            { role: "user", content: 'Return exactly {"ok": true, "n": 3}.' },
          ],
          params: { max_tokens: 64, temperature: 0 },
        });
        const text = reply.content.trim().replace(/^```[a-z]*\s*\n?|\n?```$/g, "");
        const parsed = JSON.parse(text) as { ok?: unknown };
        add({
          group: G,
          name: "single model: JSON output",
          status: parsed.ok === true ? "ok" : "warn",
          detail: `${String(reply.ms)} ms: ${text.slice(0, 80)}`,
        });
      } catch (error) {
        add({
          group: G,
          name: "single model: JSON output",
          status: "warn",
          detail: `no clean JSON (${(error instanceof Error ? error.message : String(error)).slice(0, 160)})`,
          fix: "every JSON step will need the repair retry; check the model id and the response.content path",
        });
      }
      // Coder path: OpenCode needs an inline OpenAI-compatible provider for this model.
      const { openCodeConfig } =
        await importDist<typeof import("../src/router/opencode-config.js")>("router/opencode-config.js");
      const provider = registry.provider(registry.single.provider);
      const declared = openCodeConfig(registry, cfg.env)?.includes(`"${registry.single.id}"`) === true;
      add(
        provider.opencode !== undefined || declared
          ? {
              group: G,
              name: "single model: coder path (OpenCode)",
              status: "ok",
              detail: `${ref} is declared for OpenCode`,
            }
          : {
              group: G,
              name: "single model: coder path (OpenCode)",
              status: "fail",
              detail:
                provider.api !== undefined
                  ? "custom api format: OpenCode cannot call it"
                  : `${provider.keyEnv} not set`,
              fix: "use an OpenAI-compatible endpoint (FACTORY_SINGLE_FORMAT=openai + FACTORY_SINGLE_BASE_URL) and set the key",
            },
      );
    }
    const bad = unhealthyPools(registry, rows);
    add(
      bad.length === 0
        ? { group: G, name: "every pool healthy", status: "ok", detail: "preflight step 3 will pass" }
        : {
            group: G,
            name: "unhealthy pools",
            status: "fail",
            detail: bad.join(", "),
            fix: "add keys or reorder/replace models in these pools (models.yaml)",
          },
    );
  } else if (!options.probe) {
    add({
      group: "Live model probe",
      name: "skipped",
      status: "info",
      detail:
        "run `npm run doctor -- --probe` to call each keyed model once (Gemini allows ~20 requests/day)",
    });
  }

  return checks;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const checks = await collect(options);
  process.stdout.write(renderChecklist(checks, process.stdout.isTTY && !process.env["NO_COLOR"]));
  process.exitCode = exitCodeFor(checks);
}

function isEntry(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isEntry()) await main();
