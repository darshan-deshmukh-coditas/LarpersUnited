/**
 * Loads and validates `models.yaml` (M02, spec §4): providers, models, pools and rules.
 *
 * The allowlist guard lives here: any provider or model that looks like Anthropic is refused
 * with `ForbiddenProvider` (spec §0, "Free or open models only. No Claude, no Opus").
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { FACTORY_ROOT, type EnvVar, ENV_VARS } from "../core/config.js";

export const POOL_NAMES = ["think-L", "think-M", "code-S", "review-M", "vision", "fast"] as const;
export type PoolName = (typeof POOL_NAMES)[number];

export const DEFAULT_MODELS_FILE = path.join(FACTORY_ROOT, "models.yaml");

/** Thrown when a provider or model matches Anthropic. */
export class ForbiddenProvider extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenProvider";
  }
}

export class ModelsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelsConfigError";
  }
}

const FORBIDDEN_URL = /anthropic\.com/i;
const FORBIDDEN_NAME = /anthropic|claude|opus|sonnet|haiku/i;

/** Throw `ForbiddenProvider` if the base URL or any of the names matches Anthropic. */
export function assertAllowed(what: { baseUrl?: string; names?: readonly string[] }): void {
  if (what.baseUrl !== undefined && FORBIDDEN_URL.test(what.baseUrl)) {
    throw new ForbiddenProvider(`Anthropic endpoints are not allowed: ${what.baseUrl}`);
  }
  for (const name of what.names ?? []) {
    if (FORBIDDEN_NAME.test(name)) throw new ForbiddenProvider(`Anthropic models are not allowed: ${name}`);
  }
}

const positiveInt = z.number().int().positive();

const CapsSchema = z.strictObject({
  tools: z.boolean().default(false),
  vision: z.boolean().default(false),
  toolChoice: z.boolean().default(false),
  jsonMode: z.boolean().default(false),
});
export type Caps = z.infer<typeof CapsSchema>;
export type Cap = keyof Caps;

const ProviderSchema = z.strictObject({
  baseUrl: z.url(),
  /** The provider's id in OpenCode, when it differs from the name here (`opencode-zen` is `opencode`). */
  opencode: z.string().min(1).optional(),
  /**
   * Its `-free` models work through the OpenCode CLI with no key (OpenCode Zen). Such a provider counts as
   * keyed without one; its models are not probed over HTTP, which refuses anonymous callers.
   */
  anonymous: z.boolean().optional(),
  keyEnv: z.enum(ENV_VARS),
  rpm: positiveInt,
  rpd: positiveInt,
  tpm: positiveInt,
  maxPromptTokens: positiveInt,
});
export type ProviderConfig = z.infer<typeof ProviderSchema>;

const ModelSchema = z.strictObject({
  id: z.string().min(1),
  provider: z.string().min(1),
  family: z.string().min(1),
  context: positiveInt,
  caps: CapsSchema.prefault({}),
});

const RulesSchema = z.strictObject({
  reviewer_family_must_differ_from: z.string().default("coder"),
  test_author_family_must_differ_from: z.string().default("coder"),
  on_429: z.literal("next-in-pool").default("next-in-pool"),
  escalate_family_on_retry: positiveInt.default(2),
});
export type Rules = z.infer<typeof RulesSchema>;

const ModelsFileSchema = z.strictObject({
  providers: z.record(z.string().min(1), ProviderSchema),
  models: z.array(ModelSchema).min(1),
  pools: z.record(z.string(), z.array(z.string().min(1))),
  rules: RulesSchema.prefault({}),
});

/** A model with its provider resolved. `ref` is `<id>@<provider>`, the form pools use. */
export interface ModelEntry {
  ref: string;
  id: string;
  provider: string;
  family: string;
  context: number;
  caps: Caps;
}

export interface Provider extends ProviderConfig {
  name: string;
  /** The env var named by `keyEnv`. */
  keyEnv: EnvVar;
}

export class ModelRegistry {
  readonly providers: ReadonlyMap<string, Provider>;
  readonly models: ReadonlyMap<string, ModelEntry>;
  readonly pools: ReadonlyMap<string, readonly ModelEntry[]>;
  readonly rules: Rules;

  constructor(file: z.infer<typeof ModelsFileSchema>) {
    const providers = new Map<string, Provider>();
    for (const [name, config] of Object.entries(file.providers)) {
      assertAllowed({ baseUrl: config.baseUrl, names: [name] });
      providers.set(name, { ...config, name });
    }

    const models = new Map<string, ModelEntry>();
    for (const model of file.models) {
      assertAllowed({ names: [model.id, model.family] });
      if (!providers.has(model.provider)) {
        throw new ModelsConfigError(`Model ${model.id} names unknown provider "${model.provider}"`);
      }
      const ref = `${model.id}@${model.provider}`;
      if (models.has(ref)) throw new ModelsConfigError(`Model ${ref} is listed twice`);
      models.set(ref, { ref, ...model });
    }

    const pools = new Map<string, ModelEntry[]>();
    for (const name of POOL_NAMES) {
      if (!(name in file.pools)) throw new ModelsConfigError(`Pool "${name}" is missing`);
    }
    for (const [name, refs] of Object.entries(file.pools)) {
      if (!(POOL_NAMES as readonly string[]).includes(name)) {
        throw new ModelsConfigError(`Unknown pool "${name}" (expected ${POOL_NAMES.join(", ")})`);
      }
      if (refs.length === 0) throw new ModelsConfigError(`Pool "${name}" is empty`);
      pools.set(
        name,
        refs.map((ref) => {
          assertAllowed({ names: [ref] });
          const entry = models.get(ref);
          if (!entry) throw new ModelsConfigError(`Pool "${name}" lists ${ref}, which is not under models`);
          return entry;
        }),
      );
    }

    this.providers = providers;
    this.models = models;
    this.pools = pools;
    this.rules = file.rules;
  }

  /** The models of a pool, in order. */
  pool(name: string): readonly ModelEntry[] {
    const pool = this.pools.get(name);
    if (!pool) throw new ModelsConfigError(`Unknown pool "${name}"`);
    return pool;
  }

  provider(name: string): Provider {
    const provider = this.providers.get(name);
    if (!provider) throw new ModelsConfigError(`Unknown provider "${name}"`);
    return provider;
  }

  /** A model by `<id>@<provider>`, or by bare id when only one provider serves it. */
  model(idOrRef: string): ModelEntry {
    const direct = this.models.get(idOrRef);
    if (direct) return direct;
    const matches = [...this.models.values()].filter((model) => model.id === idOrRef);
    if (matches.length === 1 && matches[0]) return matches[0];
    throw new ModelsConfigError(
      matches.length > 1
        ? `Model id "${idOrRef}" is ambiguous; use <id>@<provider>`
        : `Unknown model "${idOrRef}"`,
    );
  }

  /** The family of a model, so the ladder and the reviewers can avoid sharing one. */
  family(idOrRef: string): string {
    return this.model(idOrRef).family;
  }
}

/** Validate already-parsed `models.yaml` content. */
export function parseModels(raw: unknown): ModelRegistry {
  // Guard first, so an Anthropic entry gives ForbiddenProvider rather than a schema complaint.
  scanForbidden(raw);
  const result = ModelsFileSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    throw new ModelsConfigError(`Invalid models.yaml: ${issues.join("; ")}`);
  }
  return new ModelRegistry(result.data);
}

/** Load and validate a `models.yaml` (default: the one at the factory root). */
export function loadModels(file: string = DEFAULT_MODELS_FILE): ModelRegistry {
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ModelsConfigError(
      `${file} could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseModels(raw);
}

function scanForbidden(raw: unknown): void {
  if (raw === null || typeof raw !== "object") return;
  const file = raw as {
    providers?: Record<string, { baseUrl?: unknown } | null>;
    models?: ({ id?: unknown } | null)[];
  };
  for (const [name, provider] of Object.entries(file.providers ?? {})) {
    const baseUrl = typeof provider?.baseUrl === "string" ? provider.baseUrl : undefined;
    assertAllowed({ ...(baseUrl === undefined ? {} : { baseUrl }), names: [name] });
  }
  for (const model of Array.isArray(file.models) ? file.models : []) {
    if (typeof model?.id === "string") assertAllowed({ names: [model.id] });
  }
}
