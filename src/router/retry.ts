/**
 * Retry a model call through a flaky pool. On the event day there may be one organiser model; a
 * transient NoModelAvailable, timeout, 429/5xx or bad JSON should not end the whole run.
 *
 * `withModelRetry` retries only those transient errors, with exponential backoff and jitter. Any
 * other error, or the last failure after `tries`, is thrown as before, so a station that still fails
 * keeps today's behaviour.
 *
 * Defaults: `configureModelRetry` (called by the line from `models.retry` in factory.config.yaml,
 * defaults tries 6, 15 s base, 120 s max) sets them for the run. Unconfigured (library use, unit
 * tests) the default is one try: no retry, no waiting.
 */
import { ModelCallError } from "./client.js";
import { NoModelAvailable, SchemaError } from "./router.js";

export interface ModelRetryEvent {
  /** What was being asked, e.g. "spec-writer". */
  label: string;
  /** The station the call belongs to, for the event log. */
  station?: string;
  /** The try that just failed, from 1. */
  attempt: number;
  tries: number;
  waitMs: number;
  why: string;
}

export interface ModelRetryOptions {
  /** Tries in all, the first included. */
  tries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  label?: string;
  station?: string;
  /** Called before each wait; emits the `model.retry` event. */
  onRetry?: (event: ModelRetryEvent) => void;
  sleep?: (ms: number) => Promise<void>;
  /** 0..1, default Math.random. */
  random?: () => number;
}

/** `models.retry` in factory.config.yaml. */
export interface ModelRetryConfig {
  tries: number;
  baseSeconds: number;
  maxSeconds: number;
}

export const DEFAULT_MODEL_RETRY: ModelRetryConfig = { tries: 6, baseSeconds: 15, maxSeconds: 120 };

let defaults: ModelRetryOptions = { tries: 1 };

/** Set the run's defaults (from `models.retry`) and where `model.retry` events go. */
export function configureModelRetry(
  config: Partial<ModelRetryConfig> & { onRetry?: (event: ModelRetryEvent) => void } = {},
): void {
  const c = { ...DEFAULT_MODEL_RETRY, ...config };
  defaults = {
    tries: c.tries,
    baseDelayMs: c.baseSeconds * 1000,
    maxDelayMs: c.maxSeconds * 1000,
    ...(config.onRetry ? { onRetry: config.onRetry } : {}),
  };
}

/** Back to one try (tests). */
export function resetModelRetry(): void {
  defaults = { tries: 1 };
}

const TRANSIENT =
  /time(d)?\s?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|\b429\b|\b5\d\d\b|rate.?limit|overloaded/i;

/** NoModelAvailable, timeouts, 429/5xx, schema and JSON errors. Not bad requests or code bugs. */
export function isTransientModelError(error: unknown): boolean {
  if (error instanceof NoModelAvailable || error instanceof SchemaError) return true;
  if (error instanceof ModelCallError) return error.kind !== "bad-request";
  if (error instanceof SyntaxError) return true; // JSON.parse on a model answer
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") return true;
    return TRANSIENT.test(error.message);
  }
  return false;
}

/** Exponential backoff with full-range jitter in [delay/2, delay], capped at `maxDelayMs`. */
export function retryDelayMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random = Math.random,
): number {
  const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  return Math.round(delay / 2 + (delay / 2) * random());
}

export async function withModelRetry<T>(fn: () => Promise<T>, options: ModelRetryOptions = {}): Promise<T> {
  const o = { ...defaults, ...options };
  const tries = Math.max(1, o.tries ?? 1);
  const base = o.baseDelayMs ?? DEFAULT_MODEL_RETRY.baseSeconds * 1000;
  const max = o.maxDelayMs ?? DEFAULT_MODEL_RETRY.maxSeconds * 1000;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= tries || !isTransientModelError(error)) throw error;
      const waitMs = retryDelayMs(attempt, base, max, o.random);
      o.onRetry?.({
        label: o.label ?? "model",
        ...(o.station === undefined ? {} : { station: o.station }),
        attempt,
        tries,
        waitMs,
        why: (error instanceof Error ? error.message : String(error)).slice(0, 300),
      });
      await sleep(waitMs);
    }
  }
}
