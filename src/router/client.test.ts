import { describe, expect, it } from "vitest";
import { chat, fill, placeholders, readPath, type ApiFormat } from "./client.js";
import type { ChatRequest } from "./capabilities.js";

const request = {
  model: "tier-1",
  messages: [
    { role: "system", content: "Be brief." },
    { role: "user", content: "Hello" },
  ],
  max_tokens: 64,
} as unknown as ChatRequest;

/** A fetch that records the call and answers with `reply`. */
function fakeFetch(reply: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = ((url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(new Response(JSON.stringify(reply), { status: 200 }));
  }) as typeof fetch;
  return { impl, calls };
}

describe("chat: OpenAI-compatible default", () => {
  it("posts the request to /chat/completions with a Bearer key and reads choices[0]", async () => {
    const f = fakeFetch({
      choices: [{ message: { content: "hi" } }],
      usage: { prompt_tokens: 5, completion_tokens: 1 },
    });
    const out = await chat({
      baseUrl: "https://x.test/v1/",
      apiKey: "k",
      request,
      timeoutMs: 1000,
      fetch: f.impl,
    });
    expect(f.calls[0]?.url).toBe("https://x.test/v1/chat/completions");
    expect((f.calls[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer k");
    expect(out).toEqual({ content: "hi", toolCalls: [], usage: { tokensIn: 5, tokensOut: 1 } });
  });
});

describe("chat: an organiser's own format (models.yaml `api`)", () => {
  const api: ApiFormat = {
    path: "/generate",
    auth: { header: "x-api-key" },
    headers: { "x-team": "larpers" },
    query: { version: "2" },
    request: {
      model_name: "{{model}}",
      system_prompt: "{{system}}",
      input: "{{user}}",
      history: "{{messagesNoSystem}}",
      params: { max_new_tokens: "{{maxTokens}}", temperature: "{{temperature}}" },
      note: "model={{model}}",
    },
    response: { content: "output.text", tokensIn: "meta.tokens[0]", tokensOut: "meta.tokens[1]" },
  };

  it("fills the request template, sends the key in its header, and reads the reply by path", async () => {
    const f = fakeFetch({ output: { text: "hello back" }, meta: { tokens: [12, 3] } });
    const out = await chat({
      baseUrl: "https://org.test/api",
      apiKey: "secret",
      request,
      timeoutMs: 1000,
      fetch: f.impl,
      api,
    });
    expect(f.calls[0]?.url).toBe("https://org.test/api/generate?version=2");
    const headers = f.calls[0]?.init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("secret");
    expect(headers.authorization).toBeUndefined();
    expect(headers["x-team"]).toBe("larpers");
    expect(JSON.parse(f.calls[0]?.init.body as string)).toEqual({
      model_name: "tier-1",
      system_prompt: "Be brief.",
      input: "Hello",
      history: [{ role: "user", content: "Hello" }],
      params: { max_new_tokens: 64 }, // temperature unset: its key is dropped
      note: "model=tier-1",
    });
    expect(out).toEqual({ content: "hello back", toolCalls: [], usage: { tokensIn: 12, tokensOut: 3 } });
  });

  it("a reply without the content path is a server error, so the router tries the next model", async () => {
    const f = fakeFetch({ something: "else" });
    await expect(
      chat({ baseUrl: "https://org.test", apiKey: "k", request, timeoutMs: 1000, fetch: f.impl, api }),
    ).rejects.toMatchObject({ kind: "server" });
  });

  it("the key can go in the query string instead of a header", async () => {
    const f = fakeFetch({ text: "ok" });
    await chat({
      baseUrl: "https://org.test",
      apiKey: "k1",
      request,
      timeoutMs: 1000,
      fetch: f.impl,
      api: {
        path: "",
        auth: "none",
        query: { key: "{{apiKey}}" },
        request: { prompt: "{{prompt}}" },
        response: { content: "text" },
      },
    });
    expect(f.calls[0]?.url).toBe("https://org.test/?key=k1");
    expect(JSON.parse(f.calls[0]?.init.body as string)).toEqual({
      prompt: "system: Be brief.\n\nuser: Hello",
    });
  });
});

describe("template helpers", () => {
  it("readPath reads dots and indexes", () => {
    expect(readPath({ a: { b: [{ c: 1 }] } }, "a.b[0].c")).toBe(1);
    expect(readPath({ a: { b: [{ c: 1 }] } }, "a.b.0.c")).toBe(1);
    expect(readPath({ a: 1 }, "a.b")).toBeUndefined();
  });
  it("fill keeps raw values for exact placeholders and drops unset keys", () => {
    const vars = placeholders(request, undefined);
    expect(fill({ m: "{{messages}}", t: "{{temperature}}", s: "x {{maxTokens}}" }, vars)).toEqual({
      m: (request as unknown as { messages: unknown }).messages,
      s: "x 64",
    });
  });
});
