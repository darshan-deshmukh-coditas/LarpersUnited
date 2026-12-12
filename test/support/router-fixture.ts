/** A registry where `code-S` is family fam1 only and `think-M` also has fam2, so a test author can be picked. */
export const distinctAuthorRegistry = (baseUrl: string): ModelRegistry =>
  fixtureRegistry(baseUrl, { "code-S": ["a1@pa"], "think-M": ["a1@pa", "b1@pb"] });

/** A router wired to a fake LLM server, for the M02 tests. */
import { Budgets } from "../../src/router/budgets.js";
import { parseModels, type ModelRegistry } from "../../src/router/models.js";
import { Router, type RouterOptions } from "../../src/router/router.js";
import type { RouterEvent, RouterLog, UsageRecord } from "../../src/router/usage.js";
import type { FakeLlm } from "./fake-llm.js";

/** Collects what the router logs. */
export class MemoryLog implements RouterLog {
  readonly calls: UsageRecord[] = [];
  /** Every event except `model.start`, which has its own list so the order of the rest stays readable. */
  readonly events: RouterEvent[] = [];
  readonly starts: RouterEvent[] = [];
  call(record: UsageRecord): void {
    this.calls.push(record);
  }
  event(event: RouterEvent): void {
    (event.type === "model.start" ? this.starts : this.events).push(event);
  }
  readonly raws: { name: string; text: string }[] = [];
  raw(name: string, text: string): void {
    this.raws.push({ name, text });
  }
  types(): string[] {
    return this.events.map((event) => event.type);
  }
}

export const KEYS = {
  GEMINI_API_KEY: "key-a-secret-value",
  NVIDIA_API_KEY: "key-b-secret-value",
  OPENROUTER_API_KEY: "key-c-secret-value",
  GROQ_API_KEY: "key-f-secret-value",
} as const;

const caps = { tools: true, vision: true, toolChoice: true, jsonMode: true };
const limits = { rpm: 1000, rpd: 100000, tpm: 10_000_000, maxPromptTokens: 1_000_000 };

/** Registry with providers pa, pb, pc (the thinking pools) and pf (fast), all at `baseUrl`. */
export function fixtureRegistry(
  baseUrl: string,
  poolOverrides: Record<string, string[]> = {},
): ModelRegistry {
  const pool = ["a1@pa", "b1@pb", "c1@pc"];
  return parseModels({
    providers: {
      pa: { baseUrl, keyEnv: "GEMINI_API_KEY", ...limits },
      pb: { baseUrl, keyEnv: "NVIDIA_API_KEY", ...limits },
      pc: { baseUrl, keyEnv: "OPENROUTER_API_KEY", ...limits },
      pf: { baseUrl, keyEnv: "GROQ_API_KEY", ...limits },
    },
    models: [
      { id: "a1", provider: "pa", family: "fam1", context: 100_000, caps },
      { id: "b1", provider: "pb", family: "fam2", context: 64_000, caps },
      { id: "c1", provider: "pc", family: "fam3", context: 128_000, caps },
      { id: "f1", provider: "pf", family: "famf", context: 32_000, caps },
    ],
    pools: {
      "think-L": pool,
      "think-M": pool,
      "code-S": pool,
      "review-M": pool,
      vision: pool,
      fast: ["f1@pf"],
      ...poolOverrides,
    },
  });
}

export interface Fixture {
  router: Router;
  log: MemoryLog;
  registry: ModelRegistry;
  budgets: Budgets;
}

export function makeRouter(llm: FakeLlm, overrides: Partial<RouterOptions> = {}): Fixture {
  const registry = fixtureRegistry(llm.baseUrl);
  const budgets = new Budgets(new Map([...registry.providers].map(([name, provider]) => [name, provider])));
  const log = new MemoryLog();
  const router = new Router({ registry, budgets, log, env: KEYS, timeoutMs: 2000, ...overrides });
  return { router, log, registry, budgets };
}
