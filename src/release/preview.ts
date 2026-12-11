/**
 * The preview the release stations share (M12.03, M12.05, spec §8 Deploy): a release worktree at
 * `<factory>/var/release/<runId>/preview`, built with the target's own production build and served
 * as a second local instance on the preview port. `<run>/release/preview.json` records what runs.
 *
 * Also the `factory/good/<runId>/<n>` tags: `0` is the baseline, so there is always something to
 * roll back to.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import { resolveServices } from "../core/services.js";
import type { RunContext } from "../core/station.js";
import { exec } from "../gates/exec.js";
import { createWorktree, git, headOf, runBranch } from "../orchestrator/git.js";
import { dockerBuild, dockerRemove, dockerRunCommand } from "./docker.js";
import { startProcess, stopProcess } from "./process.js";
import { GOOD_TAG_PREFIX, goodTag, type PreviewRecord } from "./types.js";

export const DEFAULT_RELEASE_ROOT = path.join(FACTORY_ROOT, "var", "release");
const PREVIEW_FILE = "release/preview.json";

/** The Potato settings the preview gets when `services.potato` is `stub`: M05's local OIDC stub. */
export interface PotatoStubSettings {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
}

export interface PreviewDeps {
  /** Release worktrees go here. Default `<factory>/var/release`. */
  root?: string;
  /** Required when `services.potato` resolves to `stub`. */
  potatoStub?: PotatoStubSettings;
}

export function releaseDir(store: RunStore): string {
  return path.join(store.dir, "release");
}

export function readPreview(store: RunStore): PreviewRecord | undefined {
  const file = path.join(store.dir, PREVIEW_FILE);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as PreviewRecord) : undefined;
}

export function writePreview(store: RunStore, record: PreviewRecord): void {
  store.writeText(PREVIEW_FILE, `${JSON.stringify(record, null, 2)}\n`);
}

export type PreviewEnv =
  { ok: true; env: Record<string, string>; note: string } | { ok: false; question: string };

const PRODUCTION = /^prod(uction)?$/i;

/**
 * The env the preview runs with (AUTH-09): Potato settings point at the stub or at the
 * non-production app, never production. With `potato: off` there are none.
 */
export function previewEnv(ctx: RunContext, deps: PreviewDeps = {}): PreviewEnv {
  const services = resolveServices(ctx.config);
  if (services.potato === "off") return { ok: true, env: {}, note: "Potato off: no Potato settings." };

  const { env } = ctx.config;
  if (services.potato === "full") {
    if (env.ENV === undefined || PRODUCTION.test(env.ENV)) {
      return {
        ok: false,
        question:
          `The preview must use the non-production Potato app (AUTH-09), but ENV is ${env.ENV ?? "unset"}. ` +
          "Put the non-production (dev) Potato credentials in .env with ENV=dev, then answer to go on.",
      };
    }
    const out: Record<string, string> = {};
    for (const name of [
      "POTATO_CLIENT_ID",
      "POTATO_CLIENT_SECRET",
      "POTATO_REDIRECT_URI",
      "POTATO_BASE_URL",
    ] as const) {
      const value = env[name];
      if (value !== undefined) out[name] = value;
    }
    return { ok: true, env: out, note: "Potato: the non-production app." };
  }

  // stub
  if (deps.potatoStub === undefined) {
    return { ok: false, question: "Potato is in stub mode but no Potato stub is running for the preview." };
  }
  return {
    ok: true,
    env: {
      POTATO_BASE_URL: deps.potatoStub.baseUrl,
      POTATO_CLIENT_ID: deps.potatoStub.clientId,
      POTATO_CLIENT_SECRET: deps.potatoStub.clientSecret,
      ...(deps.potatoStub.redirectUri === undefined
        ? {}
        : { POTATO_REDIRECT_URI: deps.potatoStub.redirectUri }),
    },
    note: "Potato: the local stub.",
  };
}

// ---------- tags ----------

/** Tag the baseline commit `factory/good/<runId>/0` if it isn't tagged yet. */
export async function ensureBaseTag(store: RunStore, baseCommit: string): Promise<string> {
  const tag = goodTag(store.runId, 0);
  const have = (await git(store.target, ["tag", "--list", tag])).trim();
  if (have === "") await git(store.target, ["tag", tag, baseCommit]);
  return tag;
}

/** The good tags of this run, lowest number first. */
export async function goodTags(store: RunStore): Promise<{ tag: string; n: number }[]> {
  const prefix = GOOD_TAG_PREFIX(store.runId);
  const out = await git(store.target, ["tag", "--list", `${prefix}*`]);
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((tag) => tag.startsWith(prefix))
    .map((tag) => ({ tag, n: Number(tag.slice(prefix.length)) }))
    .filter((entry) => Number.isInteger(entry.n))
    .sort((a, b) => a.n - b.n);
}

export async function lastGoodTag(store: RunStore): Promise<string | undefined> {
  return (await goodTags(store)).at(-1)?.tag;
}

/** Tag `commit` as the next good build. */
export async function tagNextGood(store: RunStore, commit: string): Promise<string> {
  const last = (await goodTags(store)).at(-1)?.n ?? 0;
  const tag = goodTag(store.runId, last + 1);
  await git(store.target, ["tag", tag, commit]);
  return tag;
}

/** The run branch head, or the target's HEAD when there is no run branch. */
export async function runTip(store: RunStore): Promise<string> {
  try {
    return await headOf(store.target, `refs/heads/${runBranch(store.runId)}`);
  } catch {
    return headOf(store.target, "HEAD");
  }
}

// ---------- start and stop ----------

const containerName = (runId: string): string => `factory-preview-${runId}`.toLowerCase();

/**
 * Check out `rev` in the release worktree, build it the target's own way and start it on the
 * preview port. Throws when the build fails or the app never answers.
 */
export async function startPreview(
  ctx: RunContext,
  rev: string,
  env: Record<string, string>,
  deps: PreviewDeps = {},
): Promise<PreviewRecord> {
  const { store } = ctx;
  const release = ctx.config.factory.release;
  const commit = await headOf(store.target, rev);
  const worktree = await createWorktree({
    target: store.target,
    runId: store.runId,
    cardId: "preview",
    root: deps.root ?? DEFAULT_RELEASE_ROOT,
    from: commit,
  });
  const dir = worktree.dir;
  const port = release.previewPort;
  const timeoutMs = release.startTimeoutSeconds * 1000;
  const pidFile = path.join(releaseDir(store), "preview.pid");
  const logFile = path.join(releaseDir(store), "preview.log");
  const readyUrl = `http://localhost:${String(port)}${release.healthPath}`;
  const record: PreviewRecord = {
    url: `http://localhost:${String(port)}`,
    port,
    dir,
    commit,
    pidFile,
    logFile,
  };

  const target = release.target;
  if (target.kind === "local-preview") {
    if (!existsSync(path.join(dir, "node_modules"))) {
      const install = existsSync(path.join(dir, "package-lock.json")) ? "npm ci" : "npm install";
      const installed = await exec(install, dir, timeoutMs);
      if (installed.code !== 0) throw new Error(`${install} failed:\n${installed.output.slice(-3000)}`);
    }
    const built = await exec("npm run build", dir, timeoutMs, env);
    if (built.code !== 0) throw new Error(`npm run build failed:\n${built.output.slice(-3000)}`);
    await startProcess({
      command: "npm run start",
      cwd: dir,
      port,
      env,
      pidFile,
      logFile,
      readyUrl,
      timeoutMs,
    });
  } else if (target.kind === "docker") {
    await dockerBuild({
      dir,
      tag: target.tag,
      sunset: resolveServices(ctx.config).sunset,
      password: ctx.config.env.NPM_THERIXAI_PASSWORD,
    });
    const container = containerName(store.runId);
    await dockerRemove(container);
    await startProcess({
      command: dockerRunCommand(target.tag, port, container, env),
      cwd: dir,
      port,
      env,
      pidFile,
      logFile,
      readyUrl,
      timeoutMs,
    });
  } else {
    await startProcess({
      command: target.command,
      cwd: dir,
      port,
      env,
      pidFile,
      logFile,
      readyUrl,
      timeoutMs,
    });
  }
  writePreview(store, record);
  return record;
}

/** Stop the preview the factory started (only its pid). */
export async function stopPreview(ctx: RunContext): Promise<void> {
  const record = readPreview(ctx.store);
  if (record === undefined) return;
  await stopProcess(record.pidFile, record.port);
  if (ctx.config.factory.release.target.kind === "docker") await dockerRemove(containerName(ctx.store.runId));
}
