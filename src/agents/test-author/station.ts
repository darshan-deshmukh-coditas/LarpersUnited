/**
 * The sealed test author (M08.05, spec §1 idea 2, §2 station 2, §4).
 *
 * Reads `SPEC.md` and the public contracts, never code. The author is a `think-M` model from a family that
 * no `code-S` model belongs to. Its tests go to `var/vault/<runId>/`, then run red against the base commit:
 * a test that passes there is dropped, one that does not load goes back once, and a criterion left with no
 * sealed test is asked for again (at most 2 rounds). The run folder only records paths and criteria, never
 * test source.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { mask } from "../../context/truncate.js";
import { FACTORY_ROOT } from "../../core/config.js";
import type { RunContext, Station, StationResult } from "../../core/station.js";
import { resolveServices } from "../../core/services.js";
import {
  addLoginTests,
  assertRed,
  readManifest,
  vaultDir,
  writeVault,
  type RedResult,
  type VaultOptions,
} from "../../gates/sealed-tests.js";
import { NoModelAvailable, SchemaError, type Router } from "../../router/router.js";
import { section } from "../prompts.js";
import { repoView } from "../repo-view.js";
import { parseSpecMd, type SpecDoc } from "../spec-doc.js";
import { TestAuthorOutputSchema, type TestFile } from "./schema.js";

export const AUTHOR_POOL = "think-M";
export const CODER_POOL = "code-S";
export const MAX_COVERAGE_ROUNDS = 2;
export const SPEC_FILE = "SPEC.md";

export const NO_DISTINCT_FAMILY = "no test-author family distinct from coder";

export const loadAuthorPrompt = (): string =>
  readFileSync(path.join(FACTORY_ROOT, "src", "agents", "test-author", "prompt.md"), "utf8").trim();

/** Families of every coder model: the test author may be none of them. */
export function coderFamilies(router: Router): string[] {
  return [...new Set(router.registry.pool(CODER_POOL).map((model) => model.family))];
}

const TEST_FILE = /(?:\.test\.|\.spec\.|[\\/]test[\\/]|[\\/]tests[\\/])/;
const NOT_CONTRACT = /(?:^|\/)(?:node_modules|dist|dist-server|coverage|\.factory|\.sealed|var)\//;
const SOURCE = /\.(?:ts|tsx|mts)$/;
const CONFIG = /(?:^|\/)[^/]*(?:config|\.d)\.(?:ts|mts)$/;

const EXPORTED_BINDING = /^export\s+(?:declare\s+)?(?:const|let|var)\s+\w+\s*(?::\s*([^=]+))?(?:=\s*(.*))?$/;
const DATA_TYPE = /(?:\[\]|\b(?:Record|Map|Set|Array|ReadonlyArray)<.*)\s*$/;
const DATA_VALUE = /^(?:\[|\{|new\s+(?:Map|Set|Array)\b|-?\d|["'`]|true\b|false\b|null\b)/;

/**
 * Exported data (`export const ITEMS: Item[] = [...]`, `export let count = 0`): module state a sealed test
 * must never import or mutate. Exported functions, app objects and factories stay listed.
 */
export function isExportedData(line: string): boolean {
  const m = EXPORTED_BINDING.exec(line.trim());
  if (!m) return false;
  const [, type = "", value = ""] = m;
  return DATA_TYPE.test(type.trim()) || DATA_VALUE.test(value.trim());
}

/**
 * The public contracts of the target: for each source file, its `export` declaration lines cut at the
 * body. Functions, classes, types, interfaces and app objects only: exported data is left out so the
 * sealed tests cannot couple to module state. No function bodies, no tests, no config. This is all the
 * author learns about the code.
 */
export function publicContracts(target: string): string {
  const out: string[] = [];
  for (const file of repoView(target).files) {
    if (!SOURCE.test(file) || TEST_FILE.test(file) || NOT_CONTRACT.test(file) || CONFIG.test(file)) continue;
    let text: string;
    try {
      text = readFileSync(path.join(target, file), "utf8");
    } catch {
      continue;
    }
    const exports = text
      .split(/\r?\n/)
      .filter((line) => /^export\s/.test(line) && !isExportedData(line))
      .map((line) =>
        line
          .replace(/\s*(?:=\s*(?:\(|async|\[|\{|<).*|\{\s*$)/, "")
          .trim()
          .slice(0, 160),
      );
    if (exports.length > 0) out.push(`${file}:`, ...exports.map((line) => `  ${line}`));
  }
  return out.join("\n");
}

/**
 * Free-tier models answer 503, 429 or nothing at all for minutes at a time. When no model in the pool can
 * take the call, the author waits and asks again before it blocks the run.
 */
export interface AuthorRetry {
  /** Tries per ask, the first included. Default 4. */
  attempts?: number;
  /** Wait before the second try; it grows by this much each time. Default 30 s. */
  waitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface TestAuthorDeps {
  router: Router;
  retry?: AuthorRetry;
  /** The public contract excerpts. Default: `publicContracts(target)`. */
  contracts?: (target: string) => string | Promise<string>;
  /** The commit the red check runs on. Default: the target's HEAD. */
  base?: (target: string) => string | Promise<string | undefined> | undefined;
  /** Where the vault goes. Default `<factory>/var/vault`. */
  vault?: VaultOptions;
  /** Where the red check's throwaway copy goes. */
  copyRoot?: string;
}

interface Ask {
  specText: string;
  contracts: string;
  /** Only these criteria (a MISSING round). */
  missing?: string[];
  /** Files that did not load, with their error (a FIX round). */
  fix?: { file: TestFile; message: string }[];
}

const firstLines = (text: string, n = 8): string =>
  mask(text)
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .slice(0, n)
    .join("\n");

/** The author's user message: SPEC, public contracts, and the MISSING or FIX section of a re-ask. */
export function authorMessages(ask: Ask): { role: "system" | "user"; content: string }[] {
  const parts = [section("SPEC", ask.specText), section("PUBLIC CONTRACTS", ask.contracts)];
  if (ask.missing && ask.missing.length > 0) {
    parts.push(section("MISSING", `Write tests for only these criteria: ${ask.missing.join(", ")}`));
  }
  if (ask.fix && ask.fix.length > 0) {
    parts.push(
      section(
        "FIX",
        ask.fix
          .map((f) => `### ${f.file.path}\nError:\n${firstLines(f.message)}\nYour file:\n${f.file.content}`)
          .join("\n\n"),
      ),
    );
  }
  return [
    { role: "system", content: loadAuthorPrompt() },
    { role: "user", content: parts.join("\n\n") },
  ];
}

/** Criteria with at least one entry in the vault. */
const covered = (dir: string): Set<string> => new Set(readManifest(dir).files.flatMap((f) => f.criteria));

export function createTestAuthorStation(deps: TestAuthorDeps): Station {
  return {
    name: "test",
    async run(ctx: RunContext): Promise<StationResult> {
      const { router } = deps;
      const runId = ctx.store.runId;
      const emit = (type: string, data: unknown): void => {
        ctx.events.append({ runId, station: "test", type, data });
      };
      const blocked = (why: string): StationResult => {
        ctx.store.writeEnvelope({
          agent: "test-author",
          model: "none",
          station: "test",
          status: "blocked",
          why: why.slice(0, 300),
          evidence: { files: [] },
          payload: { reason: why },
        });
        return { ok: false, note: why };
      };

      // Preflight: a think-M model whose family no coder shares.
      const coders = coderFamilies(router);
      if (router.pick(AUTHOR_POOL, { notFamily: coders }) === null) {
        return blocked(`${NO_DISTINCT_FAMILY} (coder families: ${coders.join(", ")})`);
      }

      let specText: string;
      let spec: SpecDoc;
      try {
        specText = readFileSync(path.join(ctx.store.dir, SPEC_FILE), "utf8");
        spec = parseSpecMd(specText);
      } catch (error) {
        return blocked(
          `No usable ${SPEC_FILE} in the run folder: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const target = ctx.store.target;
      const contracts = (await deps.contracts?.(target)) ?? publicContracts(target);
      const base = await deps.base?.(target);
      const dir = vaultDir(runId, deps.vault);
      const known = new Set(spec.criteria.map((c) => c.id));

      const call = (messages: ReturnType<typeof authorMessages>) =>
        router.call({
          pool: AUTHOR_POOL,
          station: "test",
          notFamily: coders,
          schema: TestAuthorOutputSchema,
          messages,
        });

      const ask = async (
        request: Omit<Ask, "specText" | "contracts">,
        label: string,
      ): Promise<TestFile[]> => {
        const messages = authorMessages({ specText, contracts, ...request });
        const attempts = deps.retry?.attempts ?? 4;
        const waitMs = deps.retry?.waitMs ?? 30_000;
        const sleep =
          deps.retry?.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
        let result: Awaited<ReturnType<typeof call>>;
        for (let attempt = 1; ; attempt++) {
          try {
            result = await call(messages);
            break;
          } catch (error) {
            if (!(error instanceof NoModelAvailable) || attempt >= attempts) throw error;
            emit("sealed.waiting_model", {
              label,
              attempt,
              waitMs: waitMs * attempt,
              why: error.message.slice(0, 300),
            });
            await sleep(waitMs * attempt);
          }
        }
        const files = result.output.files.map((f) => ({
          ...f,
          criteria: f.criteria.filter((c) => known.has(c)),
        }));
        // Only paths and criteria go to the run folder: the tests stay in the vault.
        ctx.store.writeEnvelope({
          agent: "test-author",
          model: result.model,
          station: "test",
          status: "done",
          why: `${label}: wrote ${String(files.length)} sealed test file(s).`,
          evidence: { files: files.map((f) => f.path) },
          payload: files.map((f) => ({ path: f.path, criteria: f.criteria })),
        });
        return files;
      };

      const redCheck = (): Promise<RedResult> =>
        assertRed(dir, target, {
          emit,
          ...(base === undefined ? {} : { base }),
          ...(deps.copyRoot === undefined ? {} : { copyRoot: deps.copyRoot }),
        });
      const seal = (files: TestFile[]): void => {
        writeVault(runId, files, deps.vault);
        emit("sealed.written", { files: files.map((f) => ({ path: f.path, criteria: f.criteria })) });
      };

      try {
        let files = await ask({}, "first draft");
        seal(files);
        let red = await redCheck();

        // Files that did not load go back once.
        if (red.broken.length > 0) {
          const fix = files
            .filter((f) => red.broken.includes(f.path))
            .map((file) => ({ file, message: red.brokenMessages[file.path] ?? "" }));
          const fixed = await ask({ fix }, "fix of files that did not load");
          const wanted = new Set(fix.map((f) => f.file.path));
          files = fixed.filter((f) => wanted.has(f.path));
          if (files.length > 0) {
            seal(files);
            red = await redCheck();
          }
          for (const file of red.broken)
            emit("sealed.discarded", { file, why: "still does not load after one fix" });
        }

        // Every criterion needs at least one sealed test.
        for (let round = 1; round <= MAX_COVERAGE_ROUNDS; round++) {
          const have = covered(dir);
          const missing = spec.criteria.map((c) => c.id).filter((id) => !have.has(id));
          if (missing.length === 0) break;
          emit("sealed.missing", { round, criteria: missing });
          const more = await ask({ missing }, `coverage round ${String(round)}`);
          seal(more);
          await redCheck();
        }
      } catch (error) {
        if (error instanceof NoModelAvailable || error instanceof SchemaError) return blocked(error.message);
        throw error;
      }

      const loginAdded = addLoginTests(dir, spec, resolveServices(ctx.config).potato);
      const manifest = readManifest(dir);
      const have = covered(dir);
      const uncovered = spec.criteria.map((c) => c.id).filter((id) => !have.has(id));
      emit("sealed.ready", { files: manifest.files.length, uncovered, login: loginAdded });
      return {
        ok: true,
        note: `${String(manifest.files.length)} sealed test file(s) red on the base commit${uncovered.length > 0 ? `; no sealed test yet for ${uncovered.join(", ")}` : ""}.`,
      };
    },
  };
}
