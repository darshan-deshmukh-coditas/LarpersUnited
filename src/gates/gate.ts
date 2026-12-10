/**
 * The code gate interface and registry (M03, spec §2 station 4).
 *
 * Gates judge the real diff and the real check output, never what the coder says (§1 idea 5).
 * `runGates` runs them in registration order and stops at the first failure. Logs are masked and
 * truncated (M01) before they leave the gate. Later modules add gates with `register` (M06).
 */
import { mask, truncate } from "../context/truncate.js";
import type { SunsetMode } from "../core/services.js";
import type { Card, Citation } from "../core/schemas.js";
import type { Diff, Worktree } from "../orchestrator/git.js";
import type { Baseline } from "./baseline-schema.js";

export interface GateInput {
  worktree: Worktree;
  card: Card;
  baseline: Baseline;
  /** The attempt's diff against `worktree.startCommit`. */
  diff: Diff;
  /** Results of the gates that already passed in this run of `runGates` (tests-required reads run-checks). */
  previous: readonly NamedGateResult[];
  /** Folder for full logs behind truncation handles (the run's `logs/`). */
  logsDir: string;
}

export interface GateResult {
  ok: boolean;
  /** What the gate saw; the first line is the headline. Masked and truncated by `runGates`. */
  log: string;
  evidence: { files: string[]; citations?: Citation[] };
  /** Structured facts for events and later gates (run-checks puts `{ passing, total, testsByFile }` here). */
  data?: Record<string, unknown>;
}

export interface NamedGateResult extends GateResult {
  gate: string;
  /** Handle for the full log when it was truncated. */
  logHandle?: string;
  ms: number;
}

export interface Gate {
  name: string;
  /** A gate that only applies when an optional service is on (M06's `sunset-*` gates). */
  service?: "sunset";
  run(input: GateInput): Promise<GateResult>;
}

export interface GateRun {
  ok: boolean;
  /** Every gate that ran, in order; the last one is the failure when `ok` is false. */
  results: NamedGateResult[];
  failed?: NamedGateResult;
}

export interface ActiveServices {
  sunset: SunsetMode;
}

/** An ordered list of gates. The module-level `gates` registry is the one the build loop uses. */
export class GateRegistry {
  private readonly list: Gate[] = [];

  register(gate: Gate): void {
    if (this.list.some((existing) => existing.name === gate.name)) {
      throw new Error(`Gate already registered: ${gate.name}`);
    }
    this.list.push(gate);
  }

  /** Gates in order, without those whose service is off. */
  active(services: ActiveServices = { sunset: "on" }): Gate[] {
    return this.list.filter((gate) => gate.service === undefined || services[gate.service] === "on");
  }

  names(services?: ActiveServices): string[] {
    return this.active(services).map((gate) => gate.name);
  }
}

/** The build loop's registry. M03 fills it with the built-in gates; M06 adds the Sunset ones. */
export const gates = new GateRegistry();

export function register(gate: Gate): void {
  gates.register(gate);
}

/** Run gates in order and stop at the first failure. A gate that throws counts as a failure. */
export async function runGates(
  input: Omit<GateInput, "previous">,
  list: readonly Gate[] = gates.active(),
): Promise<GateRun> {
  const results: NamedGateResult[] = [];
  for (const gate of list) {
    const started = Date.now();
    let result: GateResult;
    try {
      result = await gate.run({ ...input, previous: results });
    } catch (error) {
      result = {
        ok: false,
        log: `${gate.name} crashed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        evidence: { files: [] },
      };
    }
    const cut = truncate(result.log, { dir: input.logsDir });
    const named: NamedGateResult = {
      ...result,
      gate: gate.name,
      log: cut.text,
      ...(cut.handle === undefined ? {} : { logHandle: cut.handle }),
      ms: Date.now() - started,
      ...(result.data === undefined
        ? {}
        : { data: JSON.parse(mask(JSON.stringify(result.data))) as Record<string, unknown> }),
    };
    results.push(named);
    if (!named.ok) return { ok: false, results, failed: named };
  }
  return { ok: true, results };
}
