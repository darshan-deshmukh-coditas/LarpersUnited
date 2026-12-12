/**
 * `probeModels`: a tiny tool-call probe for every model, plus the Anthropic guard (M02, spec §2 station 0).
 *
 * A model whose caps say it takes tools must call `ping` with `{ ok: true }`. A model that answers in
 * text is "no tool-calling"; one that errors is "down". Both are dropped from their pools for the run.
 * A model whose caps say no tools is checked with a plain text probe.
 */
import { CLAUDE_CLI_BASE } from "./claude-cli.js";
import type { RunStore } from "../core/run-store.js";
import type { StationName } from "../core/schemas.js";
import { ModelCallError } from "./client.js";
import { assertAllowed, type ModelEntry } from "./models.js";
import type { Router } from "./router.js";

export type ProbeStatus = "healthy" | "no tool-calling" | "down";

export interface ProbeRow {
  model: string;
  provider: string;
  family: string;
  status: ProbeStatus;
  /** Did the model make the tool call? `null` when its caps say it has no tools, so none was tried. */
  toolCall: boolean | null;
  ms: number;
  detail?: string;
}

export interface ProbeOptions {
  /** Where to write `logs/probe.json`. */
  store?: RunStore;
  station?: StationName;
  timeoutMs?: number;
}

const PING_TOOL = {
  type: "function",
  function: {
    name: "ping",
    description: "Reply to a health check.",
    parameters: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
  },
};

/** Probe every model in every pool. Throws `ForbiddenProvider` first if any endpoint is Anthropic. */
export async function probeModels(router: Router, options: ProbeOptions = {}): Promise<ProbeRow[]> {
  const { registry } = router;
  // TEST-ONLY Claude models (FACTORY_TEST_CLAUDE) are neither checked nor probed.
  const isTest = (providerName: string): boolean =>
    registry.providers.get(providerName)?.baseUrl === CLAUDE_CLI_BASE;
  for (const provider of registry.providers.values()) {
    if (provider.baseUrl === CLAUDE_CLI_BASE) continue;
    assertAllowed({ baseUrl: provider.baseUrl, names: [provider.name] });
  }
  for (const model of registry.models.values()) {
    if (!isTest(model.provider)) assertAllowed({ names: [model.id, model.family] });
  }

  const inPools = new Set([...registry.pools.values()].flat().map((model) => model.ref));
  const models = [...registry.models.values()].filter(
    (model) => inPools.has(model.ref) && !isTest(model.provider),
  );
  const rows = await Promise.all(models.map((model) => probeOne(router, model, options)));

  for (const row of rows) if (row.status !== "healthy") router.markUnhealthy(row.model);
  options.store?.writeLog("probe.json", `${JSON.stringify(rows, null, 2)}\n`);
  return rows;
}

async function probeOne(router: Router, model: ModelEntry, options: ProbeOptions): Promise<ProbeRow> {
  const base = { model: model.ref, provider: model.provider, family: model.family };
  if (!router.hasKey(model.ref)) {
    return { ...base, status: "down", toolCall: null, ms: 0, detail: "no API key set" };
  }
  // An anonymous provider (OpenCode Zen's free models) only answers inside the OpenCode CLI, not over HTTP.
  if (router.registry.provider(model.provider).anonymous === true && !router.hasEnvKey(model.ref)) {
    return {
      ...base,
      status: "healthy",
      toolCall: null,
      ms: 0,
      detail: "anonymous (OpenCode only): not probed",
    };
  }
  const wantsTool = model.caps.tools;
  const messages = [
    {
      role: "user" as const,
      content: wantsTool
        ? 'Call the ping function with {"ok": true}. Do not answer in text.'
        : "Reply with the word ok.",
    },
  ];
  const params: Record<string, unknown> = { max_tokens: 128 };
  if (wantsTool) {
    params["tools"] = [PING_TOOL];
    params["tool_choice"] = { type: "function", function: { name: "ping" } };
  }
  try {
    const reply = await router.callModel(model.ref, {
      station: options.station ?? "understand",
      messages,
      params,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
    if (!wantsTool) {
      return reply.content.trim() === "" && reply.toolCalls.length === 0
        ? { ...base, status: "down", toolCall: null, ms: reply.ms, detail: "empty reply" }
        : { ...base, status: "healthy", toolCall: null, ms: reply.ms };
    }
    const pinged = reply.toolCalls.some((call) => call.name === "ping" && isOk(call.arguments));
    return pinged
      ? { ...base, status: "healthy", toolCall: true, ms: reply.ms }
      : {
          ...base,
          status: "no tool-calling",
          toolCall: false,
          ms: reply.ms,
          detail: reply.toolCalls.length > 0 ? "called ping with the wrong arguments" : "answered in text",
        };
  } catch (error) {
    if (!(error instanceof ModelCallError)) throw error;
    return { ...base, status: "down", toolCall: null, ms: 0, detail: `${error.kind}: ${error.message}` };
  }
}

function isOk(args: string): boolean {
  try {
    return (JSON.parse(args) as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}
