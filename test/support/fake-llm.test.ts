import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startFakeLlm, type FakeLlm } from "./fake-llm.js";

let llm: FakeLlm;
beforeEach(async () => {
  llm = await startFakeLlm();
});
afterEach(async () => {
  await llm.stop();
});

function post(model: string, extra: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Response> {
  return fetch(`${llm.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer k" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }], ...extra }),
    ...(signal ? { signal } : {}),
  });
}

describe("fake-llm (M02.T19)", () => {
  it("serves scripted replies per model id, in order", async () => {
    llm.script("a", { content: "one" }, { content: "two" }).script("b", { content: "bee" });
    const read = async (model: string) =>
      ((await (await post(model)).json()) as { choices: { message: { content: string } }[] }).choices[0]
        ?.message.content;
    expect(await read("a")).toBe("one");
    expect(await read("b")).toBe("bee");
    expect(await read("a")).toBe("two");
    expect(await read("a")).toBe("ok"); // script exhausted -> fallback
  });

  it("serves tool calls and usage in OpenAI shape", async () => {
    llm.script("t", {
      toolCalls: [{ name: "ping", arguments: { ok: true } }],
      usage: { prompt_tokens: 7, completion_tokens: 3 },
    });
    const json = (await (await post("t")).json()) as {
      choices: { message: { tool_calls: { function: { name: string; arguments: string } }[] } }[];
      usage: { prompt_tokens: number; total_tokens: number };
    };
    const call = json.choices[0]?.message.tool_calls[0]?.function;
    expect(call?.name).toBe("ping");
    expect(JSON.parse(call?.arguments ?? "")).toEqual({ ok: true });
    expect(json.usage).toMatchObject({ prompt_tokens: 7, total_tokens: 10 });
  });

  it("injects 429, 500 and malformed replies", async () => {
    llm.script("m", { fault: "429" }, { fault: "500" }, { fault: "malformed" });
    expect((await post("m")).status).toBe(429);
    expect((await post("m")).status).toBe(500);
    const bad = await post("m");
    expect(bad.status).toBe(200);
    await expect(bad.json()).rejects.toThrow();
  });

  it("injects a timeout: the request never completes", async () => {
    llm.script("slow", { fault: "timeout" });
    const controller = new AbortController();
    const pending = post("slow", {}, controller.signal);
    setTimeout(() => {
      controller.abort();
    }, 100);
    await expect(pending).rejects.toThrow();
  });

  it("records every request it received", async () => {
    await post("a", { tools: [{ type: "function" }] });
    await post("b");
    expect(llm.requests.map((r) => r.model)).toEqual(["a", "b"]);
    expect(llm.requestsFor("a")[0]?.body["tools"]).toBeDefined();
    expect(llm.requests[0]?.headers["authorization"]).toBe("Bearer k");
  });
});
