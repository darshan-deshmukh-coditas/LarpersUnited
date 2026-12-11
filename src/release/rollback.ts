/**
 * Rollback (M12.06, spec §2 stations 9–10, [S8] "Ships safely: can roll back"): stop the preview,
 * serve the last `factory/good/*` build again, and queue a fix card made from the failure through
 * `fixer.fromFailures` (M07). Failed work goes back to `build`, never forward [S11].
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Fixer } from "../agents/fixer.js";
import { parseSpecMd } from "../agents/spec-doc.js";
import type { Card } from "../core/schemas.js";
import type { RunContext } from "../core/station.js";
import { lastGoodTag, previewEnv, startPreview, stopPreview, type PreviewDeps } from "./preview.js";
import { writePreview } from "./preview.js";

export interface RollbackDeps extends PreviewDeps {
  fixer: Pick<Fixer, "fromFailures">;
}

export interface RollbackResult {
  restoredTag: string;
  /** Fix cards queued from the failure. */
  cards: Card[];
}

/** Write fix cards to the run and queue them, with ids the run has not used. */
export function queueFixCards(ctx: RunContext, cards: readonly Card[]): Card[] {
  const { store } = ctx;
  const used = new Set(Object.keys(store.loadState().cards));
  const written: Card[] = [];
  for (const card of cards) {
    let id = card.id;
    for (let n = 2; used.has(id); n++) id = `${card.id}-r${String(n)}`;
    used.add(id);
    const fixed = id === card.id ? card : { ...card, id };
    store.writeCard(fixed);
    store.updateState((s) => ({
      ...s,
      cards: { ...s.cards, [fixed.id]: { status: "queued", attempts: 0 } },
    }));
    ctx.events.append({
      runId: store.runId,
      station: "deploy",
      cardId: fixed.id,
      type: "fix.created",
      data: { criteria: fixed.criteria, title: fixed.title },
    });
    written.push(fixed);
  }
  return written;
}

/**
 * Roll back to the last good tag. `what` names the failing step (`smoke`, `watch`); `reason` is the
 * failure text the fix card is made from. Throws when there is no good tag to restore.
 */
export async function rollback(
  ctx: RunContext,
  reason: string,
  deps: RollbackDeps,
  what = "deploy",
): Promise<RollbackResult> {
  const { store } = ctx;
  const station = what === "watch" ? "watch" : "deploy";
  await stopPreview(ctx);

  const tag = await lastGoodTag(store);
  if (tag === undefined) throw new Error(`No factory/good/${store.runId}/* tag to roll back to.`);
  const env = previewEnv(ctx, deps);
  const record = await startPreview(ctx, tag, env.ok ? env.env : {}, deps);
  writePreview(store, { ...record, tag });

  let cards: Card[] = [];
  const specFile = path.join(store.dir, "SPEC.md");
  if (existsSync(specFile)) {
    const spec = parseSpecMd(readFileSync(specFile, "utf8"));
    const proposed = await deps.fixer.fromFailures(
      [{ testName: `${what}: the released build failed`, message: reason }],
      spec,
    );
    cards = queueFixCards(ctx, proposed);
  } else {
    ctx.events.append({
      runId: store.runId,
      station,
      type: "deploy.no_fix_card",
      data: { why: "SPEC.md is missing" },
    });
  }

  ctx.events.append({
    runId: store.runId,
    station,
    type: "deploy.rolled_back",
    data: { restoredTag: tag, reason, cards: cards.map((card) => card.id) },
  });
  return { restoredTag: tag, cards };
}
