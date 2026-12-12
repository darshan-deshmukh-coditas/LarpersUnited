/**
 * Which rule packs apply to a target app (M09, M10, M11).
 *
 * The backend and frontend packs are Codisoc's own conventions: `has_Permission` on every route, a
 * `ResponseWrapper`, RTK Query, feature folders. Written for the Codisoc monorepo, they fail every diff on an
 * app that follows none of them, so no coder can satisfy them and no reviewer can approve. They apply only to a
 * Codisoc app, the way Sunset UI applies only to an app that uses it. Every target gets the general Coditas pack.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import type { Pack } from "./types.js";

export function packsForTarget(target: string): Pack[] {
  const has = (folder: string): boolean => existsSync(path.join(target, folder));
  return [
    "coditas",
    ...(has("apps/backend") ? (["backend"] as const) : []),
    ...(has("apps/frontend") ? (["frontend"] as const) : []),
  ];
}
