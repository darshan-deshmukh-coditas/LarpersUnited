/**
 * The UI reviewer (M11.08, cut-2, spec §7d "UI reviewer (vision model)"): the screenshots at 375 and
 * 1440 px, the mock excerpt, the axe JSON, the S-1 to S-8 JSON and the `UI-SUNSET` card go to a vision
 * model, which answers only the five §7d questions. Every finding cites a screenshot and a page.
 *
 * Vision is the scarcest budget (PLAN "Risks"), so the verdict is cached by a hash of the card's UI
 * files: a retry that did not change them reuses the last verdict and makes no model call.
 *
 * With `sunset: off` (spec §0 fallback) the S-1 to S-8 JSON and the `UI-SUNSET` cards are left out, the
 * role prompt is the plain one, and no finding may cite a `UI-*` rule.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Card } from "../../core/schemas.js";
import type { SunsetMode } from "../../core/services.js";
import type { ContentPart } from "../../router/capabilities.js";
import { loadRules } from "../../rules/load.js";
import type { RuleCard } from "../../rules/types.js";
import { loadPrompt, section } from "../prompts.js";
import {
  cardBrief,
  reviewerSystem,
  runReviewer,
  type ReviewerPrompt,
  type ReviewerRun,
  type RunReviewerOptions,
} from "./runner.js";

/** The widths the harness screenshots every page at (spec §7d "Screen check"). */
export const UI_WIDTHS = [375, 1440] as const;

/** The `UI-SUNSET` card ids (`UI-01` .. `UI-21`). */
export const UI_SUNSET_RULE = /^UI-\d+$/;

export interface UiScreenshot {
  /** The name the harness gave it; findings cite it as `screenshot`. */
  name: string;
  /** The page path, e.g. `/orders`. */
  page: string;
  width: number;
  /** The image: a `data:` URL or bare base64 PNG. */
  image?: string;
  /** Or the PNG on disk, read when the prompt is built. */
  path?: string;
}

export interface UiInput {
  card: Card;
  criteria?: Readonly<Record<string, string>>;
  screenshots: readonly UiScreenshot[];
  /** The design mock excerpt for the card's pages. */
  mock?: string;
  /** The axe results (S-7 / `harness/report.json` section). */
  axe?: unknown;
  /** The S-1 to S-8 screen-check JSON. Left out with `sunset: off`. */
  screens?: unknown;
  /** Default `on`. */
  sunset?: SunsetMode;
  /** The cards to choose from (tests pass fixtures). Default: every card under `rules/`. */
  rules?: readonly RuleCard[];
}

const sunsetOn = (mode: SunsetMode | undefined): boolean => mode !== "off";

/** The `UI-SUNSET` cards, or none with `sunset: off`. */
export function uiRules(input: Pick<UiInput, "rules" | "sunset">): RuleCard[] {
  if (!sunsetOn(input.sunset)) return [];
  return (input.rules ?? loadRules())
    .filter((card) => UI_SUNSET_RULE.test(card.id) && card.supersededBy === undefined)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** The role prompt: the five §7d questions, or the plain set without Sunset. */
export const uiSystem = (sunset?: SunsetMode): string =>
  sunsetOn(sunset) ? reviewerSystem("ui") : loadPrompt("reviewer-ui.plain.md");

const asJson = (value: unknown): string =>
  value === undefined ? "(not run)" : typeof value === "string" ? value : JSON.stringify(value, null, 2);

const renderRule = (card: RuleCard): string => `- ${card.id} [${card.layers.join(", ")}]: ${card.rule}`;

/** A screenshot as an image URL: a `data:` URL, from `image` or read from `path`. */
export function imageUrl(shot: UiScreenshot): string {
  if (shot.image !== undefined) {
    return shot.image.startsWith("data:") ? shot.image : `data:image/png;base64,${shot.image}`;
  }
  if (shot.path === undefined) throw new Error(`Screenshot ${shot.name} has neither image nor path.`);
  return `data:image/png;base64,${readFileSync(shot.path).toString("base64")}`;
}

const shotLabel = (shot: UiScreenshot): string =>
  `${shot.name} (page ${shot.page}, ${String(shot.width)} px)`;

export function uiPrompt(input: UiInput): ReviewerPrompt {
  const on = sunsetOn(input.sunset);
  const text = [
    section("CARD", cardBrief(input.card, input.criteria)),
    section("MOCK", input.mock ?? "(no mock)"),
    ...(on ? [section("RULES", uiRules(input).map(renderRule).join("\n"))] : []),
    section("AXE", asJson(input.axe)),
    ...(on ? [section("SCREEN CHECKS", asJson(input.screens))] : []),
    section("SCREENSHOTS", input.screenshots.map((shot) => `- ${shotLabel(shot)}`).join("\n")),
  ].join("\n\n");
  const images = input.screenshots.flatMap((shot): ContentPart[] => [
    { type: "text", text: `Screenshot ${shotLabel(shot)}:` },
    { type: "image_url", image_url: { url: imageUrl(shot) } },
  ]);
  return {
    messages: [
      { role: "system", content: uiSystem(input.sunset) },
      { role: "user", content: [{ type: "text", text }, ...images] },
    ],
  };
}

/** One of the card's UI files and its current content. */
export interface UiFile {
  path: string;
  content: string;
}

/** Files whose change can change what a screen looks like. */
export const UI_FILE = /\.(?:tsx|jsx|css|scss|sass|less|html|vue|svelte)$/;

/** The card's UI files as they are now under `root`; a missing file is skipped. */
export function readUiFiles(card: Pick<Card, "allowedFiles">, root: string): UiFile[] {
  return card.allowedFiles
    .filter((file) => UI_FILE.test(file))
    .map((file) => ({ file, full: path.join(root, file) }))
    .filter(({ full }) => existsSync(full))
    .map(({ file, full }) => ({ path: file, content: readFileSync(full, "utf8") }));
}

/** A hash of the card's UI files: paths and contents, independent of order. */
export function uiCacheKey(files: readonly UiFile[]): string {
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    hash.update(file.path.replace(/\\/g, "/"));
    hash.update("\0");
    hash.update(createHash("sha256").update(file.content).digest("hex"));
    hash.update("\n");
  }
  return hash.digest("hex");
}

/** The last UI verdict per card, with the UI-file hash it was given for. */
export class UiVerdictCache {
  private readonly last = new Map<string, { key: string; run: ReviewerRun }>();

  /** The last verdict for this card, if its UI files hash to the same key. */
  get(cardId: string, key: string): ReviewerRun | undefined {
    const entry = this.last.get(cardId);
    return entry?.key === key ? entry.run : undefined;
  }

  set(cardId: string, key: string, run: ReviewerRun): void {
    this.last.set(cardId, { key, run });
  }
}

export interface ReviewUiOptions extends Omit<RunReviewerOptions, "reviewer" | "prompt" | "card"> {
  input: UiInput;
  /** The card's UI files now (see `readUiFiles`). */
  uiFiles: readonly UiFile[];
  cache: UiVerdictCache;
}

export interface UiReviewRun extends ReviewerRun {
  /** True when the verdict came from the cache and no vision call was made. */
  cached: boolean;
}

/**
 * Review the card's screens, or reuse the last verdict when its UI files are unchanged. With
 * `sunset: off`, a `UI-*` rule id a model cites anyway is removed from the finding.
 */
export async function reviewUi(options: ReviewUiOptions): Promise<UiReviewRun> {
  const { input, uiFiles, cache, ...rest } = options;
  const key = uiCacheKey(uiFiles);
  const hit = cache.get(input.card.id, key);
  if (hit !== undefined) return { ...hit, cached: true };
  const run = await runReviewer({ ...rest, reviewer: "ui", card: input.card, prompt: uiPrompt(input) });
  const findings = sunsetOn(input.sunset)
    ? run.findings
    : run.findings.map((finding) => {
        if (finding.ruleId === undefined || !UI_SUNSET_RULE.test(finding.ruleId)) return finding;
        const kept = { ...finding };
        delete kept.ruleId;
        return kept;
      });
  const result = { ...run, findings };
  cache.set(input.card.id, key, result);
  return { ...result, cached: false };
}
