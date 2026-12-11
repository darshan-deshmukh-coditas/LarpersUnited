/**
 * An OpenAI-compatible fake LLM server for tests (M02.01).
 *
 * Serves `POST /v1/chat/completions`. Replies are scripted per model id, consumed in order; when a
 * model's script runs out, `fallback` (default: the text "ok") answers. Faults can be injected as a
 * reply. Every request received is recorded.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeToolCall {
  name: string;
  arguments: unknown;
}

export interface FakeUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

export type FakeFault = "429" | "500" | "timeout" | "malformed";

/** One scripted reply. */
export interface FakeReply {
  content?: string;
  toolCalls?: FakeToolCall[];
  usage?: FakeUsage;
  /** Inject a fault instead of a normal reply. `malformed` answers 200 with a body that is not JSON. */
  fault?: FakeFault;
  /** Wait this long before answering. */
  delayMs?: number;
}

export interface RecordedRequest {
  path: string;
  model: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
}

const DEFAULT_USAGE: FakeUsage = { prompt_tokens: 10, completion_tokens: 5 };

export class FakeLlm {
  /** Every request received, oldest first. */
  readonly requests: RecordedRequest[] = [];
  /** Answers a model whose script is empty. */
  fallback: FakeReply = { content: "ok" };
  /** Answers by request content (M14 end-to-end replay); `undefined` falls through to the scripts. */
  respond: ((request: RecordedRequest) => FakeReply | undefined) | undefined;
  /** Answers by request content before any script (parallel callers on one model). Undefined: fall through. */
  responder: ((model: string, body: Record<string, unknown>) => FakeReply | undefined) | undefined;

  private readonly scripts = new Map<string, FakeReply[]>();
  private readonly open = new Set<ServerResponse>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private server: Server | undefined;
  private port = 0;

  /** Base URL to give a provider, ending in `/v1`. */
  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}/v1`;
  }

  /** Queue replies for a model id; they are used one per request, in order. */
  script(model: string, ...replies: FakeReply[]): this {
    this.scripts.set(model, [...(this.scripts.get(model) ?? []), ...replies]);
    return this;
  }

  /** Requests that asked for `model`. */
  requestsFor(model: string): RecordedRequest[] {
    return this.requests.filter((request) => request.model === model);
  }

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => this.server?.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    for (const res of this.open) res.destroy();
    this.open.clear();
    const server = this.server;
    this.server = undefined;
    if (server)
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const raw = await readBody(req);
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      /* recorded as an empty body */
    }
    const url = req.url ?? "";
    const model = typeof body["model"] === "string" ? body["model"] : "";
    this.requests.push({ path: url, model, headers: req.headers, body });

    if (req.method !== "POST" || !url.endsWith("/chat/completions")) {
      send(res, 404, { error: { message: "not found" } });
      return;
    }
    const reply =
      this.responder?.(model, body) ??
      this.respond?.(this.requests[this.requests.length - 1] as RecordedRequest) ??
      this.scripts.get(model)?.shift() ??
      this.fallback;
    if (reply.delayMs) await this.sleep(reply.delayMs);

    switch (reply.fault) {
      case "429":
        send(res, 429, { error: { message: "rate limited" } });
        return;
      case "500":
        send(res, 500, { error: { message: "server error" } });
        return;
      case "timeout":
        this.open.add(res); // never answer; `stop()` destroys the socket
        return;
      case "malformed":
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"choices": [');
        return;
      case undefined:
        break;
    }
    send(res, 200, completion(model, reply));
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        resolve();
      }, ms);
      this.timers.add(timer);
    });
  }
}

/** Start a fake server. */
export function startFakeLlm(): Promise<FakeLlm> {
  return new FakeLlm().start();
}

function completion(model: string, reply: FakeReply): unknown {
  const toolCalls = reply.toolCalls?.map((call, index) => ({
    id: `call_${index}`,
    type: "function",
    function: {
      name: call.name,
      arguments: typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments),
    },
  }));
  return {
    id: "chatcmpl-fake",
    object: "chat.completion",
    model,
    choices: [
      {
        index: 0,
        finish_reason: toolCalls ? "tool_calls" : "stop",
        message: {
          role: "assistant",
          content: reply.content ?? null,
          ...(toolCalls ? { tool_calls: toolCalls } : {}),
        },
      },
    ],
    usage: {
      ...(reply.usage ?? DEFAULT_USAGE),
      total_tokens:
        (reply.usage ?? DEFAULT_USAGE).prompt_tokens + (reply.usage ?? DEFAULT_USAGE).completion_tokens,
    },
  };
}

function send(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}
