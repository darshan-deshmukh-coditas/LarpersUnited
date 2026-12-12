/**
 * The UI reviewer's inputs and runner for the integrated line (M11.08 wired in by M14, spec §7d).
 *
 * M11's `reviewCard` runs the UI reviewer only when the harness produced screenshots for the card, and
 * nothing in the build loop ran the harness. This does it: for a card that touches a page, form, table or
 * overlay, the app starts from the card's worktree, the harness takes screenshots at 375 and 1440 px and runs
 * axe (plus Sunset's screen checks when that service is on), and the vision model reviews them.
 *
 * The UI review is a cut-2 extra, so an infrastructure problem (the app does not start, no browser, no vision
 * model free) skips it with a `review.ui_skipped` event. It never fails the card or costs it an attempt.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseSpecMd } from "../agents/spec-doc.js";
import type { EventSink } from "../agents/reviewers/evidence.js";
import type { ReviewDeps } from "../agents/reviewers/review-card.js";
import type { ReviewerRun } from "../agents/reviewers/runner.js";
import { touchesUiLayers } from "../agents/reviewers/select.js";
import { readUiFiles, reviewUi, UiVerdictCache, type UiScreenshot } from "../agents/reviewers/ui.js";
import type { RunStore } from "../core/run-store.js";
import type { SunsetMode } from "../core/services.js";
import { startApp, type RunningApp, type StartAppOptions } from "../harness/app-runner.js";
import { runHarness, type HarnessResult, type RunHarnessOptions } from "../harness/run-harness.js";
import type { Router } from "../router/router.js";

export const UI_WIDTHS = [375, 1440] as const;

/** How long the UI reviewer waits for a vision model outside the coder's family before it gives up. */
const VISION_WAIT_MS = 120_000;

export interface UiEvidence {
  screenshots: UiScreenshot[];
  axe?: unknown;
  /** Sunset's S-1 to S-8 screen checks; only with Sunset on. */
  screens?: unknown;
}

export interface CaptureDeps {
  startApp?: (dir: string, options: StartAppOptions) => Promise<RunningApp>;
  runHarness?: (options: RunHarnessOptions) => Promise<HarnessResult>;
}

export interface CaptureInput {
  /** The card's worktree. */
  dir: string;
  /** The run folder: screenshots go under `<runDir>/ui/<tag>/harness/shots/`. */
  runDir: string;
  /** `<cardId>-<attempt>`. */
  tag: string;
  pages?: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Screenshots, axe and screen checks for the card's pages. Throws when the app or the harness cannot run. */
export async function captureUiEvidence(input: CaptureInput, deps: CaptureDeps = {}): Promise<UiEvidence> {
  const start = deps.startApp ?? startApp;
  const harness = deps.runHarness ?? runHarness;
  const app = await start(input.dir, { mode: "dev", runDir: input.runDir, timeoutMs: 90_000 });
  try {
    const { report } = await harness({
      baseUrl: app.baseUrl,
      apiUrl: app.apiUrl,
      runDir: path.join(input.runDir, "ui", input.tag),
      pages: input.pages ?? ["/"],
      widths: UI_WIDTHS,
      lighthouse: false,
    });
    const shots = report.sections["screenshots"]?.data;
    const screenshots = (Array.isArray(shots) ? (shots as unknown[]) : []).flatMap(
      (record): UiScreenshot[] =>
        isRecord(record) &&
        typeof record["path"] === "string" &&
        typeof record["page"] === "string" &&
        typeof record["width"] === "number"
          ? [
              {
                name: path.basename(record["path"]),
                page: record["page"],
                width: record["width"],
                path: record["path"],
              },
            ]
          : [],
    );
    const axe = report.sections["axe"];
    const screens = report.sections["sunset-screens"];
    return {
      screenshots,
      ...(axe === undefined ? {} : { axe: { ok: axe.ok, findings: axe.findings } }),
      ...(screens === undefined ? {} : { screens: { ok: screens.ok, findings: screens.findings } }),
    };
  } finally {
    await app.stop().catch(() => undefined);
  }
}

/** Criterion text by id from the run's SPEC.md; empty when there is none yet. */
export function criteriaOf(store: RunStore): Record<string, string> {
  try {
    const spec = parseSpecMd(readFileSync(path.join(store.dir, "SPEC.md"), "utf8"));
    return Object.fromEntries(spec.criteria.map((criterion) => [criterion.id, criterion.text]));
  } catch {
    return {};
  }
}

export interface UiReviewOptions {
  store: RunStore;
  events: EventSink;
  router: Router;
  sunset: SunsetMode;
  criteria?: Readonly<Record<string, string>>;
  /** Kept across build rounds, so a retry that did not change the UI files makes no vision call. */
  cache?: UiVerdictCache;
  capture?: CaptureDeps;
  /** Tests shorten it. */
  waitMs?: number;
}

/** The `gates` and `ui` deps for M11's `installReviewer`. */
export function uiReview(options: UiReviewOptions): Pick<ReviewDeps, "gates" | "ui"> {
  const { store, events } = options;
  const cache = options.cache ?? new UiVerdictCache();
  const skipped = (cardId: string, why: string): void => {
    events.append({
      runId: store.runId,
      station: "review",
      cardId,
      type: "review.ui_skipped",
      data: { why },
    });
  };
  const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

  return {
    async gates(card, context) {
      if (!touchesUiLayers(card) || context === undefined) return {};
      try {
        const uiEvidence = await captureUiEvidence(
          { dir: context.worktree.dir, runDir: store.dir, tag: `${card.id}-${String(context.attempt)}` },
          options.capture,
        );
        if (uiEvidence.screenshots.length === 0) {
          skipped(card.id, "the harness took no screenshots");
          return {};
        }
        return { screenshots: uiEvidence.screenshots.map((shot) => shot.name), uiEvidence };
      } catch (error) {
        skipped(card.id, `could not capture the screens: ${message(error).slice(0, 300)}`);
        return {};
      }
    },
    async ui(card, _diff, gate, coderModel, context) {
      const evidence = gate.uiEvidence;
      const none = (): ReviewerRun => ({ reviewer: "ui", model: "skipped", findings: [] });
      if (evidence === undefined) return none();
      try {
        return await reviewUi({
          router: options.router,
          coderModel,
          runId: store.runId,
          events,
          maxWaitMs: options.waitMs ?? VISION_WAIT_MS,
          input: {
            card,
            screenshots: evidence.screenshots,
            sunset: options.sunset,
            ...(options.criteria === undefined ? {} : { criteria: options.criteria }),
            ...(evidence.axe === undefined ? {} : { axe: evidence.axe }),
            ...(evidence.screens === undefined ? {} : { screens: evidence.screens }),
          },
          uiFiles: context === undefined ? [] : readUiFiles(card, context.worktree.dir),
          cache,
        });
      } catch (error) {
        skipped(card.id, `the UI review could not run: ${message(error).slice(0, 300)}`);
        return none();
      }
    },
  };
}
