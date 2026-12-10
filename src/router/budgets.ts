/**
 * Token buckets per provider for requests/minute, requests/day and tokens/minute (M02, spec §4).
 *
 * RPM and TPM are sliding 60 s windows kept in memory. The day's counts are saved to
 * `var/budgets.json` (keyed by UTC date) after every spend, so a `resume` does not forget them.
 * The clock is injectable so tests need no real waiting.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../core/config.js";

export const DEFAULT_BUDGETS_FILE = path.join(FACTORY_ROOT, "var", "budgets.json");

const MINUTE_MS = 60_000;

/** A provider's limits, as in models.yaml. */
export interface Limits {
  rpm: number;
  rpd: number;
  tpm: number;
}

export interface BudgetsOptions {
  /** Where to save the day's use. Omit to keep it in memory only. */
  file?: string;
  /** Milliseconds since the epoch. Default: `Date.now`. */
  now?: () => number;
}

interface DayUse {
  requests: number;
  tokens: number;
}

type DayFile = Record<string, Record<string, DayUse>>;

export class Budgets {
  private readonly limits: ReadonlyMap<string, Limits>;
  private readonly file: string | undefined;
  private readonly now: () => number;
  private readonly windows = new Map<string, { at: number; tokens: number }[]>();
  private readonly cooldowns = new Map<string, number>();
  private days: DayFile = {};

  constructor(limits: ReadonlyMap<string, Limits>, options: BudgetsOptions = {}) {
    this.limits = limits;
    this.file = options.file;
    this.now = options.now ?? Date.now;
    if (this.file && existsSync(this.file)) this.days = readDays(this.file);
  }

  /** Could a call of about `estTokens` go to this provider right now? */
  canSpend(provider: string, estTokens = 0): boolean {
    const limit = this.limit(provider);
    if ((this.cooldowns.get(provider) ?? 0) > this.now()) return false;
    const window = this.window(provider);
    if (window.length >= limit.rpm) return false;
    if (this.today(provider).requests >= limit.rpd) return false;
    return this.tokensInWindow(provider) + estTokens <= limit.tpm;
  }

  /** Record one request that used `tokens`. Saves the day's counts. */
  spend(provider: string, tokens = 0): void {
    this.limit(provider);
    this.window(provider).push({ at: this.now(), tokens });
    const use = this.today(provider);
    use.requests += 1;
    use.tokens += tokens;
    this.save();
  }

  /** Stop sending to a provider for `ms`, e.g. after it answered 429. */
  cooldown(provider: string, ms: number): void {
    this.limit(provider);
    this.cooldowns.set(provider, this.now() + ms);
  }

  /** Tokens still free in the current minute. */
  remainingTpm(provider: string): number {
    return Math.max(0, this.limit(provider).tpm - this.tokensInWindow(provider));
  }

  /** Requests still free today. */
  remainingRpd(provider: string): number {
    return Math.max(0, this.limit(provider).rpd - this.today(provider).requests);
  }

  /** Today's saved use for a provider. */
  usedToday(provider: string): DayUse {
    return { ...this.today(provider) };
  }

  private limit(provider: string): Limits {
    const limit = this.limits.get(provider);
    if (!limit) throw new Error(`No limits for provider "${provider}"`);
    return limit;
  }

  /** The requests of the last minute, oldest first. */
  private window(provider: string): { at: number; tokens: number }[] {
    const cutoff = this.now() - MINUTE_MS;
    const kept = (this.windows.get(provider) ?? []).filter((entry) => entry.at > cutoff);
    this.windows.set(provider, kept);
    return kept;
  }

  private tokensInWindow(provider: string): number {
    return this.window(provider).reduce((sum, entry) => sum + entry.tokens, 0);
  }

  private today(provider: string): DayUse {
    const key = new Date(this.now()).toISOString().slice(0, 10);
    const day = (this.days[key] ??= {});
    return (day[provider] ??= { requests: 0, tokens: 0 });
  }

  private save(): void {
    if (!this.file) return;
    const keep = new Date(this.now()).toISOString().slice(0, 10);
    this.days = Object.fromEntries(Object.entries(this.days).filter(([date]) => date >= keep));
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.days, null, 2));
    renameSync(temp, this.file);
  }
}

function readDays(file: string): DayFile {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as DayFile) : {};
  } catch {
    return {}; // a corrupt file only forgets the day's use; it must not stop the run
  }
}
