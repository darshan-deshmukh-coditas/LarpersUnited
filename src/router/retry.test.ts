import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelCallError } from "./client.js";
import {
  configureModelRetry,
  isTransientModelError,
  resetModelRetry,
  retryDelayMs,
  withModelRetry,
  type ModelRetryEvent,
} from "./retry.js";
import { NoModelAvailable, SchemaError } from "./router.js";

afterEach(() => {
  resetModelRetry();
  vi.useRealTimers();
});

describe("isTransientModelError", () => {
  it("retries pool, schema, JSON, timeout, rate and server errors", () => {
    expect(isTransientModelError(new NoModelAvailable("spec"))).toBe(true);
    expect(isTransientModelError(new SchemaError("bad", "{"))).toBe(true);
    expect(isTransientModelError(new SyntaxError("Unexpected token"))).toBe(true);
    expect(isTransientModelError(new ModelCallError("timeout", "slow"))).toBe(true);
    expect(isTransientModelError(new ModelCallError("rate", "429", 429))).toBe(true);
    expect(isTransientModelError(new ModelCallError("server", "503", 503))).toBe(true);
    expect(isTransientModelError(new Error("request timed out"))).toBe(true);
  });
  it("does not retry bad requests or code bugs", () => {
    expect(isTransientModelError(new ModelCallError("bad-request", "400", 400))).toBe(false);
    expect(isTransientModelError(new TypeError("x is undefined"))).toBe(false);
    expect(isTransientModelError("nope")).toBe(false);
  });
});

describe("retryDelayMs", () => {
  it("doubles from the base, caps at the max, jitters in [d/2, d]", () => {
    expect(retryDelayMs(1, 15_000, 120_000, () => 1)).toBe(15_000);
    expect(retryDelayMs(2, 15_000, 120_000, () => 1)).toBe(30_000);
    expect(retryDelayMs(3, 15_000, 120_000, () => 0)).toBe(30_000);
    expect(retryDelayMs(10, 15_000, 120_000, () => 1)).toBe(120_000);
  });
});

describe("withModelRetry", () => {
  it("unconfigured: one try, the error goes straight through", async () => {
    const fn = vi.fn().mockRejectedValue(new NoModelAvailable("plan"));
    await expect(withModelRetry(fn)).rejects.toBeInstanceOf(NoModelAvailable);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("waits with backoff on fake timers and returns once the model answers", async () => {
    vi.useFakeTimers();
    const events: ModelRetryEvent[] = [];
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NoModelAvailable("spec"))
      .mockRejectedValueOnce(new ModelCallError("timeout", "slow"))
      .mockResolvedValue("ok");
    const done = withModelRetry(fn, {
      tries: 6,
      baseDelayMs: 1000,
      maxDelayMs: 10_000,
      random: () => 1,
      label: "planner",
      station: "plan",
      onRetry: (e) => events.push(e),
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(done).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
    expect(events.map((e) => [e.attempt, e.waitMs, e.label, e.station])).toEqual([
      [1, 1000, "planner", "plan"],
      [2, 2000, "planner", "plan"],
    ]);
  });

  it("gives up after `tries` and throws the last error", async () => {
    vi.useFakeTimers();
    const fn = vi.fn().mockRejectedValue(new SchemaError("bad", "{"));
    const done = withModelRetry(fn, { tries: 3, baseDelayMs: 100, maxDelayMs: 100 });
    const caught = done.catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    expect(await caught).toBeInstanceOf(SchemaError);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("does not retry a non-transient error", async () => {
    const fn = vi.fn().mockRejectedValue(new ModelCallError("bad-request", "400", 400));
    await expect(withModelRetry(fn, { tries: 5 })).rejects.toBeInstanceOf(ModelCallError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("configureModelRetry sets the run defaults and the event sink", async () => {
    vi.useFakeTimers();
    const events: ModelRetryEvent[] = [];
    configureModelRetry({ tries: 2, baseSeconds: 15, maxSeconds: 120, onRetry: (e) => events.push(e) });
    const fn = vi
      .fn<() => Promise<number>>()
      .mockRejectedValueOnce(new NoModelAvailable("x"))
      .mockResolvedValue(1);
    const done = withModelRetry(fn, { random: () => 1 });
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(done).resolves.toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0]?.waitMs).toBe(15_000);
  });
});
