/**
 * Which reviewers run on a card, and on which model (M11.03, spec §2 station 5, §4 family rule).
 *
 * - standards and tests always run;
 * - security runs if the card touches a route, service, repo, auth or env file, or if gitleaks or
 *   semgrep reported anything;
 * - UI runs if the card touches a page, form, table or overlay, the harness produced screenshots,
 *   and `reviewers.ui.enabled` is on (cut-2 turns it off).
 *
 * Every reviewer is picked from a family different from the coder's. If none is left the reviewer
 * waits for budget (`review.waiting_budget`) and never falls back to the coder's family.
 */
import type { Card } from "../../core/schemas.js";
import type { ModelEntry } from "../../router/models.js";
import type { Router } from "../../router/router.js";
import type { EventSink } from "./evidence.js";
import type { CardReviewerName, ReviewerName } from "./types.js";

/** The pool each reviewer is picked from. */
export const REVIEWER_POOLS: Readonly<Record<ReviewerName, string>> = {
  standards: "review-M",
  security: "review-M",
  tests: "review-M",
  ui: "vision",
  acceptance: "think-L",
};

const SECURITY_LAYERS = new Set(["route", "service", "repo", "auth"]);
const UI_LAYERS = new Set(["page", "form", "table", "overlay"]);

/** Does the card touch a page, form, table or overlay? Only those cards get a screen check. */
export const touchesUiLayers = (card: Pick<Card, "layers">): boolean =>
  card.layers.some((layer) => UI_LAYERS.has(layer));
const ENV_FILE = /(?:^|\/)(?:\.env(?:\.[^/]*)?|[^/]*\.env|env\.[cm]?[jt]s|config\/env[^/]*)$/i;

/** What the code gate and the harness reported, as far as reviewer selection cares. */
export interface GateOutput {
  /** Number of gitleaks findings in the M03 gate log. */
  gitleaksFindings?: number;
  /** Number of semgrep findings in the M03 gate log. */
  semgrepFindings?: number;
  /** Screenshot names the harness took for this card's pages. */
  screenshots?: readonly string[];
}

export interface ReviewersConfig {
  ui?: { enabled?: boolean };
}

export function selectReviewers(
  card: Pick<Card, "layers" | "allowedFiles">,
  gate: GateOutput = {},
  config: ReviewersConfig = {},
): CardReviewerName[] {
  const out: CardReviewerName[] = ["standards", "tests"];
  const scannerHit = (gate.gitleaksFindings ?? 0) > 0 || (gate.semgrepFindings ?? 0) > 0;
  const touchesSecurity =
    card.layers.some((layer) => SECURITY_LAYERS.has(layer)) ||
    card.allowedFiles.some((file) => ENV_FILE.test(file.replace(/\\/g, "/")));
  if (touchesSecurity || scannerHit) out.push("security");
  const uiEnabled = config.ui?.enabled ?? true;
  const touchesUi = touchesUiLayers(card);
  if (uiEnabled && touchesUi && (gate.screenshots?.length ?? 0) > 0) out.push("ui");
  return out;
}

/** No model outside the coder's family became available while waiting. */
export class NoReviewerModel extends Error {
  constructor(
    readonly reviewer: ReviewerName,
    readonly pool: string,
    readonly coderFamily: string,
  ) {
    super(`No ${pool} model outside family "${coderFamily}" for the ${reviewer} reviewer`);
    this.name = "NoReviewerModel";
  }
}

export interface PickReviewerOptions {
  events?: EventSink;
  runId?: string;
  cardId?: string;
  /** How long to wait in total before giving up. Default 10 minutes. */
  maxWaitMs?: number;
  /** First backoff step; doubles up to `maxStepMs`. Default 5 s. */
  baseStepMs?: number;
  maxStepMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Estimated prompt tokens, so a model whose window is too small is skipped. */
  estTokens?: number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The model a reviewer runs on: the first in its pool whose family isn't the coder's. Waits with
 * backoff while none is free, emitting `review.waiting_budget` each time.
 */
export async function pickReviewerModel(
  router: Router,
  reviewer: ReviewerName,
  coderModel: string,
  options: PickReviewerOptions = {},
): Promise<ModelEntry> {
  const pool = REVIEWER_POOLS[reviewer];
  const coderFamily = router.family(coderModel);
  const needs = reviewer === "ui" ? (["vision"] as const) : undefined;
  const sleep = options.sleep ?? defaultSleep;
  const maxWait = options.maxWaitMs ?? 600_000;
  const maxStep = options.maxStepMs ?? 60_000;
  let step = options.baseStepMs ?? 5_000;
  let waited = 0;
  for (;;) {
    const model = router.pick(pool, {
      notFamily: coderFamily,
      ...(needs === undefined ? {} : { needs }),
      ...(options.estTokens === undefined ? {} : { estTokens: options.estTokens }),
    });
    if (model) return model;
    if (waited >= maxWait) throw new NoReviewerModel(reviewer, pool, coderFamily);
    const wait = Math.min(step, maxWait - waited);
    options.events?.append({
      runId: options.runId ?? "unknown",
      station: "review",
      ...(options.cardId === undefined ? {} : { cardId: options.cardId }),
      type: "review.waiting_budget",
      data: { reviewer, pool, coderFamily, waitMs: wait, waitedMs: waited },
    });
    await sleep(wait);
    waited += wait;
    step = Math.min(step * 2, maxStep);
  }
}
