/**
 * The station list (M01 skeleton). M14 replaces the no-op stations with the real ones.
 */
import { STATION_NAMES } from "../core/schemas.js";
import type { Station } from "../core/station.js";

/** One station per name, in pipeline order, each doing nothing and succeeding. */
export function noopStations(): Station[] {
  return STATION_NAMES.map((name) => ({
    name,
    run: () => Promise.resolve({ ok: true, note: "no-op (M01 skeleton)" }),
  }));
}
