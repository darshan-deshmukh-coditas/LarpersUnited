/**
 * The chat client (M02): OpenAI-compatible by default, with a timeout and error classification.
 *
 * A provider may describe any other HTTP format in `models.yaml` under `api` (hackathon organisers
 * may hand out only a key and a request/response example): the path, the auth header, extra headers
 * or query values, a JSON request template with placeholders, and dot-paths to read the reply.
 */
import type { ChatRequest } from "./capabilities.js";

export type ErrorKind = "rate" | "server" | "timeout" | "bad-request";

export class ModelCallError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ModelCallError";
  }
}

export interface ChatToolCall {
  name: string;
  /** The raw argument string the model produced. */
  arguments: string;
}

export interface ChatResult {
  content: string;
  toolCalls: ChatToolCall[];
  /** Token counts the provider reported, if it did. */
  usage?: { tokensIn: number; tokensOut: number };
}

/**
 * A provider's own HTTP format (models.yaml `providers.<name>.api`). Every field is optional; what is
 * left out stays OpenAI-compatible.
 *
 * Placeholders, in `request`, `headers` and `query`: `{{model}}`, `{{messages}}` (OpenAI-style array),
 * `{{messagesNoSystem}}`, `{{system}}`, `{{user}}` (the last user message), `{{prompt}}` (every
 * message as "role: text" lines), `{{maxTokens}}`, `{{temperature}}`, `{{apiKey}}`. A string that is
 * exactly one placeholder takes the raw value (an array stays an array); a key whose value is unset
 * is dropped. Response paths use dots and indexes: `output.text`, `choices[0].message.content`.
 */
export interface ApiFormat {
  /** Appended to `baseUrl`. Default `/chat/completions`. */
  path?: string;
  /** Where the key goes. Default `Authorization: Bearer <key>`. `none`: the key is not sent in a header. */
  auth?: { header: string; prefix?: string } | "none";
  headers?: Record<string, string>;
  query?: Record<string, string>;
  /** The JSON body, with placeholders. Default: the OpenAI chat body. */
  request?: unknown;
  response?: {
    /** Path to the reply text. */
    content: string;
    /** Path to an OpenAI-style `tool_calls` array, if the API has tools. */
    toolCalls?: string;
    tokensIn?: string;
    tokensOut?: string;
  };
}

export interface ChatOptions {
  baseUrl: string;
  apiKey: string | undefined;
  request: ChatRequest;
  timeoutMs: number;
  fetch?: typeof fetch;
  api?: ApiFormat;
}

export async function chat(options: ChatOptions): Promise<ChatResult> {
  const doFetch = options.fetch ?? fetch;
  const api = options.api;
  const vars = placeholders(options.request, options.apiKey);
  const url = buildUrl(options.baseUrl, api, vars);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, options.timeoutMs);
  try {
    let response: Response;
    try {
      response = await doFetch(url, {
        method: "POST",
        headers: buildHeaders(api, options.apiKey, vars),
        body: JSON.stringify(api?.request === undefined ? options.request : fill(api.request, vars)),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new ModelCallError("timeout", `No answer within ${options.timeoutMs} ms`);
      }
      throw new ModelCallError("server", `Network error: ${errorText(error)}`);
    }
    if (!response.ok) throw classify(response.status, await safeText(response));
    const raw = await readJson(response, controller.signal, options.timeoutMs);
    return api?.response ? parseCustom(raw, api.response) : parse(raw);
  } finally {
    clearTimeout(timer);
  }
}

function classify(status: number, body: string): ModelCallError {
  const detail = `HTTP ${status}: ${body.slice(0, 200)}`;
  if (status === 429) return new ModelCallError("rate", detail, status);
  if (status === 408) return new ModelCallError("timeout", detail, status);
  if (status >= 500) return new ModelCallError("server", detail, status);
  return new ModelCallError("bad-request", detail, status);
}

async function readJson(response: Response, signal: AbortSignal, timeoutMs: number): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (signal.aborted) throw new ModelCallError("timeout", `No answer within ${timeoutMs} ms`);
    throw new ModelCallError("server", `Network error: ${errorText(error)}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ModelCallError(
      "server",
      `The provider's reply was not JSON: ${text.slice(0, 100)}`,
      response.status,
    );
  }
}

interface Completion {
  choices?: {
    message?: { content?: unknown; tool_calls?: { function?: { name?: unknown; arguments?: unknown } }[] };
  }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
}

function parse(raw: unknown): ChatResult {
  const body = (raw ?? {}) as Completion;
  const message = body.choices?.[0]?.message;
  if (!message) throw new ModelCallError("server", "The provider's reply had no choices");
  const toolCalls = (message.tool_calls ?? []).flatMap((call) =>
    typeof call.function?.name === "string"
      ? [
          {
            name: call.function.name,
            arguments:
              typeof call.function.arguments === "string"
                ? call.function.arguments
                : JSON.stringify(call.function.arguments ?? {}),
          },
        ]
      : [],
  );
  const result: ChatResult = {
    content: typeof message.content === "string" ? message.content : "",
    toolCalls,
  };
  const { prompt_tokens: tokensIn, completion_tokens: tokensOut } = body.usage ?? {};
  if (typeof tokensIn === "number" && typeof tokensOut === "number") result.usage = { tokensIn, tokensOut };
  return result;
}

// ---------- custom formats ----------

type Vars = Record<string, unknown>;

/** A filled value as header/query/text: strings as they are, anything else as JSON. */
const asText = (value: unknown): string =>
  value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value);

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .map((part) => (typeof part === "string" ? part : asText((part as { text?: unknown }).text)))
          .join("")
      : JSON.stringify(content ?? "");

/** The values a template can use, from the OpenAI-style request the router built. */
export function placeholders(request: ChatRequest, apiKey: string | undefined): Vars {
  const r = request as unknown as {
    model?: string;
    messages?: { role: string; content: unknown }[];
    max_tokens?: number;
    temperature?: number;
  };
  const messages = r.messages ?? [];
  const system = messages.filter((m) => m.role === "system").map((m) => textOf(m.content));
  const users = messages.filter((m) => m.role === "user");
  return {
    model: r.model,
    messages,
    messagesNoSystem: messages.filter((m) => m.role !== "system"),
    system: system.length > 0 ? system.join("\n\n") : undefined,
    user: users.length > 0 ? textOf(users[users.length - 1]?.content) : undefined,
    prompt: messages.map((m) => `${m.role}: ${textOf(m.content)}`).join("\n\n"),
    maxTokens: r.max_tokens,
    temperature: r.temperature,
    apiKey,
  };
}

const ONE = /^\{\{(\w+)\}\}$/;
const ANY = /\{\{(\w+)\}\}/g;

/** Fill a template: exact placeholders take the raw value; unset values drop their key. */
export function fill(template: unknown, vars: Vars): unknown {
  if (typeof template === "string") {
    const one = ONE.exec(template);
    if (one) return vars[one[1] as string];
    return template.replace(ANY, (_, name: string) => {
      const v = vars[name];
      return v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
    });
  }
  if (Array.isArray(template)) return template.map((t) => fill(t, vars)).filter((v) => v !== undefined);
  if (template !== null && typeof template === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(template)) {
      const filled = fill(value, vars);
      if (filled !== undefined) out[key] = filled;
    }
    return out;
  }
  return template;
}

/** Read `a.b[0].c` (or `a.b.0.c`) from a JSON value. */
export function readPath(value: unknown, pathText: string): unknown {
  let current: unknown = value;
  for (const part of pathText
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter(Boolean)) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function buildUrl(baseUrl: string, api: ApiFormat | undefined, vars: Vars): string {
  const base = baseUrl.replace(/\/+$/, "");
  const suffix =
    api?.path === undefined ? "/chat/completions" : api.path === "" ? "" : `/${api.path.replace(/^\/+/, "")}`;
  const url = new URL(`${base}${suffix}`);
  for (const [k, v] of Object.entries(api?.query ?? {})) url.searchParams.set(k, asText(fill(v, vars)));
  return url.toString();
}

function buildHeaders(
  api: ApiFormat | undefined,
  apiKey: string | undefined,
  vars: Vars,
): Record<string, string> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const auth = api?.auth ?? { header: "authorization", prefix: "Bearer " };
  if (apiKey && auth !== "none") headers[auth.header.toLowerCase()] = `${auth.prefix ?? ""}${apiKey}`;
  for (const [k, v] of Object.entries(api?.headers ?? {})) headers[k.toLowerCase()] = asText(fill(v, vars));
  return headers;
}

function parseCustom(raw: unknown, response: NonNullable<ApiFormat["response"]>): ChatResult {
  const content = readPath(raw, response.content);
  if (content === undefined || content === null) {
    throw new ModelCallError("server", `The provider's reply had nothing at ${response.content}`);
  }
  const calls = response.toolCalls ? readPath(raw, response.toolCalls) : undefined;
  const result: ChatResult = {
    content: textOf(content),
    toolCalls: Array.isArray(calls)
      ? parse({ choices: [{ message: { content: "", tool_calls: calls } }] }).toolCalls
      : [],
  };
  const tokensIn = response.tokensIn ? readPath(raw, response.tokensIn) : undefined;
  const tokensOut = response.tokensOut ? readPath(raw, response.tokensOut) : undefined;
  if (typeof tokensIn === "number" && typeof tokensOut === "number") result.usage = { tokensIn, tokensOut };
  return result;
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
