/**
 * The OpenCode provider config for the coder pool (spec §8).
 *
 * OpenCode ships with one provider of its own, OpenCode Zen. NVIDIA, Groq and z.ai are not in its catalog,
 * so a coder session that asks for `nvidia/<model>` stops at once with "Provider not found". Every
 * OpenAI-compatible provider that has a coder model and a key is therefore declared inline, through the
 * `OPENCODE_CONFIG_CONTENT` environment variable. The key is a `{env:NAME}` reference, never its value, so
 * nothing secret is written into the config text.
 *
 * OpenCode also runs a hidden "title" helper on a small model after every answer. Left to choose, it can pick
 * one of the keyed NVIDIA models above, and the whole session then hangs on a slow free-tier call after the
 * work is done. `small_model` pins it: to a model OpenCode already has (Zen's free ones), else to the first
 * coder model declared here.
 */
import type { ModelRegistry } from "./models.js";

export const OPENCODE_CONFIG_ENV = "OPENCODE_CONFIG_CONTENT";
export const CODER_POOL = "code-S";
/** The most a coder reply may be, in tokens. */
const OUTPUT_LIMIT = 8192;

interface ProviderEntry {
  npm: string;
  name: string;
  options: { baseURL: string; apiKey: string };
  models: Record<string, { name: string; tool_call: boolean; limit: { context: number; output: number } }>;
}

/** Can this model run? Its provider has a key, or lets anyone in (Zen's free models). */
function hasAccess(
  registry: ModelRegistry,
  model: { provider: string },
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  const provider = registry.provider(model.provider);
  return provider.anonymous === true || Boolean(env[provider.keyEnv]);
}

/** The config as JSON text, or undefined when no coder model needs one. */
export function openCodeConfig(
  registry: ModelRegistry,
  env: Readonly<Record<string, string | undefined>>,
  pool: string = CODER_POOL,
): string | undefined {
  const providers: Record<string, ProviderEntry> = {};
  for (const model of registry.pool(pool)) {
    const provider = registry.provider(model.provider);
    if (provider.opencode !== undefined) continue; // known to OpenCode already
    if (provider.api !== undefined) continue; // a custom request format: OpenCode cannot speak it
    if (!env[provider.keyEnv]) continue; // no key: the router never picks this model
    const entry = (providers[provider.name] ??= {
      npm: "@ai-sdk/openai-compatible",
      name: provider.name,
      options: { baseURL: provider.baseUrl, apiKey: `{env:${provider.keyEnv}}` },
      models: {},
    });
    entry.models[model.id] = {
      name: model.id,
      tool_call: model.caps.tools,
      limit: { context: model.context, output: OUTPUT_LIMIT },
    };
  }
  if (Object.keys(providers).length === 0) return undefined;
  const builtIn = registry
    .pool(pool)
    .find(
      (model) => registry.provider(model.provider).opencode !== undefined && hasAccess(registry, model, env),
    );
  const firstCustom = Object.values(providers)[0];
  const small =
    builtIn === undefined
      ? firstCustom === undefined
        ? undefined
        : `${firstCustom.name}/${Object.keys(firstCustom.models)[0] ?? ""}`
      : `${registry.provider(builtIn.provider).opencode ?? builtIn.provider}/${builtIn.id}`;
  return JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    ...(small === undefined ? {} : { small_model: small }),
    provider: providers,
  });
}
