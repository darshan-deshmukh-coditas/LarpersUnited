import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sampleRun, type SampleRun } from "../../test/support/run-fixture.js";
import { headBlock, postBody, postStatus, postTarget } from "./post.js";
import { finalReport, POSTS_LOG, startReporter } from "./reporter.js";

const BLOCK = [
  "# status · team LarpersUnited · 14:45",
  "task:     3 of 7 · cleaning costs",
  "station:  test",
  "tests:    14 of 16 passing",
  "commits:  23 so far",
  "cost:     $0.00 so far",
  "stuck on: nothing",
].join("\n");
const FULL = `${BLOCK}\n\n---\nsealed: 3 of 4 passing\n`;
const META = { team: "LarpersUnited", runId: "r1", at: "2026-12-12T09:15:00.000Z" };

function recorder(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = ((url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(new Response("ok", { status }));
  }) as typeof fetch;
  return { impl, calls };
}

describe("postTarget", () => {
  it("is off without STATUS_POST_URL", () => {
    expect(postTarget({})).toBeUndefined();
    expect(postTarget({ STATUS_POST_URL: "  " })).toBeUndefined();
  });
  it("reads the URL, token and format; an unknown format falls back to text", () => {
    expect(
      postTarget({
        STATUS_POST_URL: "https://hub.test/s",
        STATUS_POST_TOKEN: "t",
        STATUS_POST_FORMAT: "Slack",
      }),
    ).toEqual({
      url: "https://hub.test/s",
      token: "t",
      format: "slack",
    });
    expect(postTarget({ STATUS_POST_URL: "https://hub.test/s", STATUS_POST_FORMAT: "xml" })?.format).toBe(
      "text",
    );
  });
});

describe("postBody", () => {
  it("sends only the six lines above ---", () => {
    expect(headBlock(FULL)).toBe(BLOCK);
    expect(postBody("text", FULL, META)).toEqual({
      contentType: "text/plain; charset=utf-8",
      body: `${BLOCK}\n`,
    });
  });
  it("json carries the block, the detail and who/when", () => {
    const { body, contentType } = postBody("json", FULL, META);
    expect(contentType).toBe("application/json");
    expect(JSON.parse(body)).toEqual({ ...META, status: BLOCK, detail: FULL });
  });
  it("chat formats wrap the block as code", () => {
    expect((JSON.parse(postBody("slack", FULL, META).body) as { text: string }).text).toBe(
      "```\n" + BLOCK + "\n```",
    );
    expect((JSON.parse(postBody("discord", FULL, META).body) as { content: string }).content).toContain(
      BLOCK,
    );
    expect((JSON.parse(postBody("teams", FULL, META).body) as { text: string }).text).toContain(BLOCK);
  });
});

describe("postStatus", () => {
  it("POSTs with the bearer token", async () => {
    const f = recorder();
    const result = await postStatus(
      { url: "https://hub.test/s", token: "tok", format: "text" },
      FULL,
      META,
      f.impl,
    );
    expect(result.ok).toBe(true);
    expect(f.calls[0]?.init.method).toBe("POST");
    expect((f.calls[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });
  it("reports an HTTP error or a network error without throwing", async () => {
    expect(
      await postStatus({ url: "https://hub.test/s", format: "text" }, FULL, META, recorder(503).impl),
    ).toMatchObject({
      ok: false,
      status: 503,
    });
    const broken = (() => Promise.reject(new Error("ECONNREFUSED"))) as typeof fetch;
    expect(await postStatus({ url: "https://hub.test/s", format: "text" }, FULL, META, broken)).toMatchObject(
      {
        ok: false,
        error: "ECONNREFUSED",
      },
    );
  });
});

describe("the reporter posts every tick (no model involved)", () => {
  let run: SampleRun;
  beforeAll(async () => {
    run = await sampleRun();
  });
  afterAll(async () => {
    await run.cleanup();
  });

  const postsLog = (): { ok: boolean; format: string; status?: number }[] =>
    readFileSync(path.join(run.store.logsDir, POSTS_LOG), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { ok: boolean; format: string; status?: number });

  it("posts on start and on every interval, keeps going after a failed post, and logs each attempt", async () => {
    let n = 0;
    const calls: string[] = [];
    const flaky = ((_url: string | URL, init?: RequestInit) => {
      calls.push(init?.body as string);
      n += 1;
      return Promise.resolve(new Response("", { status: n === 2 ? 500 : 200 }));
    }) as typeof fetch;
    const reporter = startReporter(run.target, run.runId, {
      intervalMs: 40,
      print: () => undefined,
      team: "LarpersUnited",
      post: { url: "https://hub.test/status?key=SECRETKEY", token: "SECRETTOKEN", format: "text" },
      fetch: flaky,
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    reporter.stop();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls[0]).toMatch(/^# status · team LarpersUnited · /);
    expect(calls[0]).not.toContain("---");
    const log = postsLog();
    expect(log.length).toBe(calls.length);
    expect(log.some((entry) => !entry.ok && entry.status === 500)).toBe(true);
    expect(log.filter((entry) => entry.ok).length).toBeGreaterThanOrEqual(2);
    const raw = readFileSync(path.join(run.store.logsDir, POSTS_LOG), "utf8");
    expect(raw).not.toContain("SECRETKEY");
    expect(raw).not.toContain("SECRETTOKEN");
  });

  it("finalReport posts one last block when the run ends", async () => {
    const f = recorder();
    await finalReport(run.target, run.runId, {
      team: "LarpersUnited",
      post: { url: "https://hub.test/s", format: "json" },
      fetch: f.impl,
    });
    expect(f.calls).toHaveLength(1);
    expect(JSON.parse(f.calls[0]?.init.body as string)).toMatchObject({
      team: "LarpersUnited",
      runId: run.runId,
    });
  });
});
