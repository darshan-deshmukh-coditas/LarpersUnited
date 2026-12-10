/**
 * An OpenAI-compatible chat client with a timeout and error classification (M02).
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

export interface ChatOptions {
  baseUrl: string;
  apiKey: string | undefined;
  request: ChatRequest;
  timeoutMs: number;
  fetch?: typeof fetch;
}

export async function chat(options: ChatOptions): Promise<ChatResult> {
  const doFetch = options.fetch ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, options.timeoutMs);
  try {
    let response: Response;
    try {
      response = await doFetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
        },
        body: JSON.stringify(options.request),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new ModelCallError("timeout", `No answer within ${options.timeoutMs} ms`);
      }
      throw new ModelCallError("server", `Network error: ${errorText(error)}`);
    }
    if (!response.ok) throw classify(response.status, await safeText(response));
    return parse(await readJson(response, controller.signal, options.timeoutMs));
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
