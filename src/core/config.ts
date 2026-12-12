/**
 * Loads the factory's `.env` and `factory.config.yaml` and validates them (M01, plans README "Config").
 *
 * Every env var is optional in the schema. Callers name what they need with `require`, so a
 * missing secret stops only the station that needs it (spec §5, case c).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { isSecretName } from "../telemetry/redact.js";

/** Absolute path of the factory repo (works from `src/` and from the built `dist/`). */
export const FACTORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Every env var the factory knows, as listed in `.env.example`. */
export const ENV_VARS = [
  "POTATO_CLIENT_ID",
  "POTATO_CLIENT_SECRET",
  "POTATO_REDIRECT_URI",
  "POTATO_BASE_URL",
  "ENV",
  "NPM_THERIXAI_USERNAME",
  "NPM_THERIXAI_PASSWORD",
  "GEMINI_API_KEY",
  "NVIDIA_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  // OpenAI (paid): only ever a last-place fallback in models.yaml.
  "OPENAI_API_KEY",
  "OPENCODE_API_KEY",
  "ZAI_API_KEY",
  // Optional free providers (wired in models.yaml once a key is set).
  "CEREBRAS_API_KEY",
  "MISTRAL_API_KEY",
  "SAMBANOVA_API_KEY",
  "GITHUB_MODELS_TOKEN",
  // Keys the hackathon organisers hand out (a provider in models.yaml names one as keyEnv).
  "ORGANISER_API_KEY",
  "ORGANISER_API_KEY_2",
  "ORGANISER_API_KEY_3",
  // Single-model mode (event day: one organiser model in every pool). See docs/MODELS.md "One model only".
  "FACTORY_MODEL_MODE",
  "FACTORY_SINGLE_MODEL",
  "FACTORY_SINGLE_BASE_URL",
  "FACTORY_SINGLE_API_KEY",
  "FACTORY_EVENT2_MODEL",
  "FACTORY_EVENT2_BASE_URL",
  "FACTORY_EVENT2_API_KEY",
  "FACTORY_EVENT3_MODEL",
  "FACTORY_EVENT3_BASE_URL",
  "FACTORY_EVENT3_API_KEY",
  "FACTORY_EVENT4_MODEL",
  "FACTORY_EVENT4_BASE_URL",
  "FACTORY_EVENT4_API_KEY",
  "FACTORY_SINGLE_FORMAT",
  "FACTORY_SINGLE_ALLOW_SAME_FAMILY_REVIEW",
  "FACTORY_SINGLE_NO_MARKDOWN",
  // The organisers' central status URL (Buildathon: "posted to a central URL every few minutes").
  "STATUS_POST_URL",
  "STATUS_POST_TOKEN",
  "STATUS_POST_FORMAT",
  // Factory Floor (organisers' big screen): pipeline / heartbeat every 60 s / done. src/status/floor.ts
  "FACTORY_FLOOR_URL",
  "FACTORY_FLOOR_TOKEN",
  "FACTORY_FLOOR_INTERVAL_SECONDS",
  // Heartbeat watchdog (src/status/watchdog.ts).
  "FACTORY_WATCHDOG_SECONDS",
  "FACTORY_WATCHDOG_STALE_SECONDS",
  "FACTORY_WATCHDOG_POST_URL",
  // Extra words masked in every log (comma separated), e.g. a client name.
  "FACTORY_MASK_WORDS",
  // Verbose log shipping and the repo log folder (src/telemetry).
  "LOG_POST_URL",
  "LOG_POST_TOKEN",
  "LOG_POST_FORMAT",
  "FACTORY_LOG_DIR",
  "FACTORY_LOG_VERBOSE",
  "FACTORY_TEST_CLAUDE",
  "FACTORY_TEST_CLAUDE_MAX_USD",
  // GitHub: tokens for gh/git push (never handed to the coder), and the switches (src/github/settings.ts).
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "FACTORY_GITHUB",
  "FACTORY_GITHUB_PUSH",
  "FACTORY_GITHUB_PR",
  "FACTORY_WORKSPACES",
  // Push the run to main (event rule: main at the freeze is the submission). src/github/main.ts
  "FACTORY_GITHUB_MAIN",
  "FACTORY_MAIN_PUSH_MINUTES",
  // New GitHub issues become tasks of the live run. src/github/issues.ts
  "FACTORY_GITHUB_ISSUES",
  // Card queue: build independent cards at once (the DAG in queue.ts). Overrides factory.config.yaml.
  "FACTORY_PARALLEL",
  "FACTORY_CONCURRENCY",
  "FACTORY_CALL_TIMEOUT_SECONDS",
  "FACTORY_CARD_MINUTES",
  "FACTORY_AUTO_RETRY",
  "FACTORY_ASK_ON_PARK",
  "FACTORY_MIXED_EVENT",
  "FACTORY_OPEN_WEIGHTS_ONLY",
  "FACTORY_REPO_LOGS",
  "FACTORY_FLOOR_MIRROR_URL",
  "FACTORY_FAILOVER_SECONDS",
  "FACTORY_PLAN_REPAIR_MAX",
  "FACTORY_LOG_BRANCH",
  "FACTORY_ISSUES_SINCE",
  "FACTORY_ISSUES_POLL_SECONDS",
] as const;
export type EnvVar = (typeof ENV_VARS)[number];

/** An empty value counts as unset. */
const optionalVar = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value === "" ? undefined : value));

export const EnvSchema = z.object(
  Object.fromEntries(ENV_VARS.map((name) => [name, optionalVar])) as Record<EnvVar, typeof optionalVar>,
);
export type Env = z.infer<typeof EnvSchema>;

/** `factory.config.yaml`: run window, ceilings, card limits and cut flags. M14 owns the values. */
export const FactoryConfigSchema = z.strictObject({
  run: z
    .strictObject({
      /** Length of the afternoon window, for the run clock (§5). Unset means no clock. */
      windowMinutes: z.number().positive().optional(),
      /** Share of the window after which the queue only takes fix cards for failing sealed tests (§5). */
      focusAt: z.number().gt(0).lt(1).default(0.7),
      /** Share of the window after which the line freezes: no new cards, then ship (§5). */
      freezeAt: z.number().gt(0).max(1).default(0.9),
      /** Times integration, acceptance or release may send fix cards back to build before the line ships as is. */
      maxFixLoops: z.number().int().nonnegative().default(3),
    })
    .prefault({}),
  ceilings: z
    .strictObject({
      runTokens: z.number().int().positive().optional(),
      runMinutes: z.number().positive().optional(),
    })
    .prefault({}),
  card: z
    .strictObject({
      maxTokens: z.number().int().positive().default(200_000),
      maxMinutes: z.number().positive().default(20),
      /** Rungs of the escalation ladder (§5). */
      maxAttempts: z.number().int().positive().default(5),
    })
    .prefault({}),
  /** Model calls. Free-tier models can take minutes to write a whole test file, so the wait is a setting. */
  models: z
    .strictObject({
      /** Seconds one model call may take before the router tries the next model. */
      callTimeoutSeconds: z.number().positive().default(60),
      /** Retries of a failed model call (NoModelAvailable, timeout, 429/5xx, bad JSON) before the station fails. */
      retry: z
        .strictObject({
          tries: z.number().int().positive().default(6),
          baseSeconds: z.number().nonnegative().default(15),
          maxSeconds: z.number().nonnegative().default(120),
        })
        .prefault({}),
    })
    .prefault({}),
  spec: z.strictObject({ council: z.boolean().default(true) }).prefault({}),
  reviewers: z
    .strictObject({ ui: z.strictObject({ enabled: z.boolean().default(true) }).prefault({}) })
    .prefault({}),
  /** The status block's team name (§6 "# status · team <name>"). */
  team: z.string().min(1).default("LarpersUnited"),
  /** cut-3: `enabled: false` starts no dashboard server; `status.md` is still written (M13). */
  dashboard: z
    .strictObject({
      enabled: z.boolean().default(true),
      port: z.number().int().positive().default(4317),
      /** Seconds between status blocks from the reporter process (§6: every 3 minutes). */
      intervalSeconds: z.number().positive().default(180),
    })
    .prefault({}),
  /**
   * Coditas services the day may not provide (spec �0 "Optional Coditas services").
   * `auto` follows the credentials in `.env`; see `resolveServices`.
   */
  services: z
    .strictObject({
      potato: z.enum(["auto", "stub", "off"]).default("auto"),
      sunset: z.enum(["auto", "on", "off"]).default("auto"),
    })
    .prefault({}),
  queue: z
    .strictObject({
      /** Parallel cards (cut-4). Off means one card at a time. */
      parallel: z.boolean().default(false),
      /** Cards built at once per model pool when `parallel` is on. */
      concurrency: z.number().int().positive().default(2),
      /** How long the queue waits for an answer when only paused cards are left; then they park. */
      answerWaitMinutes: z.number().positive().default(60),
    })
    .prefault({}),
  /** Unattended runs (event day): open questions get their default answer after a wait (status/auto-answer.ts). */
  humans: z
    .strictObject({
      /** Auto-answer on. `FACTORY_UNATTENDED=1` turns it on too. */
      unattended: z.boolean().default(false),
      /** Seconds a question waits for a human before its default answer is applied. 0 disables. */
      autoAnswerSeconds: z.number().int().nonnegative().default(300),
    })
    .prefault({}),
  harness: z
    .strictObject({
      lighthouse: z.boolean().default(true),
      /** Speed budgets. The defaults are the spec's �7b numbers; M09's `rules/coditas/PERF.md` mirrors them. */
      budgets: z
        .strictObject({
          /** New API routes: p95 under this, in ms. */
          apiP95Ms: z.number().positive().default(300),
          /** Requests per second sent to each route. */
          apiRps: z.number().positive().default(20),
          /** Seconds the load runs for. */
          apiDurationSeconds: z.number().positive().default(10),
          /** New pages: largest contentful paint under this, in ms, on the mobile profile. */
          lcpMs: z.number().positive().default(2500),
        })
        .prefault({}),
    })
    .prefault({}),
  /** Ship, deploy and watch (M12, spec §2 stations 8–10, §8 Deploy). */
  release: z
    .strictObject({
      /**
       * Where "deploy" goes (open question 4). `local-preview`: a second local instance of the
       * target's own production build. `docker`: an image built with the registry secret as a
       * BuildKit secret. `custom`: a shell command that builds and serves on `$PORT`.
       */
      target: z
        .discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("local-preview") }),
          z.strictObject({ kind: z.literal("docker"), tag: z.string().min(1) }),
          z.strictObject({ kind: z.literal("custom"), command: z.string().min(1) }),
        ])
        .default({ kind: "local-preview" }),
      /** The preview port. It must be free before the preview starts. */
      previewPort: z.number().int().positive().default(4400),
      /** The health route the smoke test and the watch window poll. */
      healthPath: z.string().startsWith("/").default("/"),
      /** Key pages that must answer 200 on the preview. */
      pages: z.array(z.string().startsWith("/")).default(["/"]),
      /** Key journey files, relative to the target, run on the preview through `runHarness`. */
      journeys: z.array(z.string().min(1)).default([]),
      /** Seconds the preview gets to build and answer. */
      startTimeoutSeconds: z.number().positive().default(300),
      watch: z
        .strictObject({
          enabled: z.boolean().default(true),
          /** Length of the watch window (station 10). */
          windowSeconds: z.number().positive().default(180),
          /** Seconds between health polls. */
          pollSeconds: z.number().positive().default(10),
        })
        .prefault({}),
    })
    .prefault({}),
});
export type FactoryConfig = z.infer<typeof FactoryConfigSchema>;

export interface Config {
  env: Env;
  factory: FactoryConfig;
  /** Every non-empty value from `.env` and the known vars, for the masker. */
  secretValues(): string[];
}

export interface LoadOptions {
  /** Default: `<factory>/.env`. A missing file is fine. */
  envFile?: string;
  /** Default: `<factory>/factory.config.yaml`. A missing file means all defaults. */
  configFile?: string;
  /** The process environment, which wins over the file. Default: `process.env`. */
  env?: Record<string, string | undefined>;
  /** Vars that must be set; the error names every missing one. */
  require?: readonly EnvVar[];
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function loadConfig(options: LoadOptions = {}): Config {
  const envFile = options.envFile ?? path.join(FACTORY_ROOT, ".env");
  const configFile = options.configFile ?? path.join(FACTORY_ROOT, "factory.config.yaml");
  const processEnv = options.env ?? process.env;

  const fileValues = existsSync(envFile) ? dotenv.parse(readFileSync(envFile)) : {};
  const merged: Record<string, string | undefined> = { ...fileValues };
  for (const name of ENV_VARS) {
    const value = processEnv[name];
    if (value !== undefined && value !== "") merged[name] = value;
  }
  const env = EnvSchema.parse(merged);

  const missing = (options.require ?? []).filter((name) => env[name] === undefined);
  if (missing.length > 0) {
    throw new ConfigError(
      `Missing required env var${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. ` +
        `Set ${missing.length > 1 ? "them" : "it"} in ${envFile} (see .env.example).`,
    );
  }

  const factory = parseFactoryConfig(configFile);
  // .env wins over factory.config.yaml for the card queue: FACTORY_PARALLEL=on|off, FACTORY_CONCURRENCY=n.
  const parallelFlag = env.FACTORY_PARALLEL?.trim().toLowerCase();
  if (parallelFlag) factory.queue.parallel = ["on", "1", "true", "yes"].includes(parallelFlag);
  const concurrency = Number(env.FACTORY_CONCURRENCY);
  if (Number.isInteger(concurrency) && concurrency > 0) factory.queue.concurrency = concurrency;
  // Slow event model: FACTORY_CALL_TIMEOUT_SECONDS (one model call), FACTORY_CARD_MINUTES (a card's whole budget;
  // each coder attempt gets it divided by card.maxAttempts).
  const callTimeout = Number(env.FACTORY_CALL_TIMEOUT_SECONDS);
  if (Number.isFinite(callTimeout) && callTimeout > 0) factory.models.callTimeoutSeconds = callTimeout;
  const cardMinutes = Number(env.FACTORY_CARD_MINUTES);
  if (Number.isFinite(cardMinutes) && cardMinutes > 0) factory.card.maxMinutes = cardMinutes;
  // Only secret-looking names (keys, tokens, passwords, URLs): masking settings hid the model from the judges, and
  // masking short values like "true" would corrupt prompts and state.json.
  const secrets = [
    ...new Set(
      [...Object.entries(fileValues), ...Object.entries(env)]
        .filter(([name]) => isSecretName(name))
        .map(([, value]) => value),
    ),
  ].filter((value): value is string => typeof value === "string" && value !== "");

  return { env, factory, secretValues: () => [...secrets] };
}

function parseFactoryConfig(file: string): FactoryConfig {
  if (!existsSync(file)) return FactoryConfigSchema.parse({});
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(file, "utf8")) ?? {};
  } catch (error) {
    throw new ConfigError(
      `${file} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const result = FactoryConfigSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const keys = issue.code === "unrecognized_keys" ? ` (${issue.keys.join(", ")})` : "";
      return `${issue.path.join(".") || "(root)"}: ${issue.message}${keys}`;
    });
    throw new ConfigError(`Invalid ${file}: ${issues.join("; ")}`);
  }
  return result.data;
}

let current: Config | undefined;

/** The process-wide config, loaded from the factory root on first use. */
export function config(): Config {
  current ??= loadConfig();
  return current;
}

/** Replace the process-wide config (the CLI after loading, and tests). `undefined` resets it. */
export function setConfig(value: Config | undefined): void {
  current = value;
}

/** Values the masker hides: every value in `.env` (spec §3). */
export function secretValues(): string[] {
  return config().secretValues();
}
