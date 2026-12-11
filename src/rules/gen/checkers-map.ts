/**
 * The hand-written map from rule id to checker (M09.03, M09.05). A rule with no entry has only a
 * reviewer: `checkerKind: "reviewer"`, shown as "reviewer only" in `REGISTRY.md`.
 */
import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { CHECKER_KINDS, REVIEWER, type CheckerKind } from "../types.js";

const EntrySchema = z.object({
  kind: z.enum(CHECKER_KINDS).optional(),
  checker: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
  "superseded-by": z.string().min(1).optional(),
});
const MapSchema = z.record(z.string(), EntrySchema);

export interface CheckerEntry {
  kind: CheckerKind;
  /** One or more checker names, joined with ", ". */
  checker: string;
  supersededBy?: string | undefined;
}
export type CheckerMap = Map<string, CheckerEntry>;

export function parseCheckerMap(text: string, file: string): CheckerMap {
  const raw: unknown = parse(text) ?? {};
  const result = MapSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(
      `Bad checker map ${file} (${issue?.path.join(".") ?? "?"}): ${issue?.message ?? "invalid"}`,
    );
  }
  const map: CheckerMap = new Map();
  for (const [id, entry] of Object.entries(result.data)) {
    const names = entry.checker === undefined ? [] : [entry.checker].flat();
    if (names.length > 0 && entry.kind === undefined) {
      throw new Error(`Bad checker map ${file} (${id}.kind): a checker needs its kind.`);
    }
    map.set(id, {
      kind: names.length === 0 ? "reviewer" : (entry.kind ?? "reviewer"),
      checker: names.length === 0 ? REVIEWER : names.join(", "),
      supersededBy: entry["superseded-by"],
    });
  }
  return map;
}

export function readCheckerMap(file: string): CheckerMap {
  return existsSync(file)
    ? parseCheckerMap(readFileSync(file, "utf8"), file)
    : new Map<string, CheckerEntry>();
}
