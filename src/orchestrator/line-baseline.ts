/** Read `<run>/baseline.json` written by preflight (M03 schema). */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RunStore } from "../core/run-store.js";
import { BaselineSchema, emptyBaseline, type Baseline } from "../gates/baseline-schema.js";

export function readBaseline(store: RunStore): Baseline {
  const file = path.join(store.dir, "baseline.json");
  if (!existsSync(file)) return emptyBaseline();
  return BaselineSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
