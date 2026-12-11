/**
 * The Sunset module's entry (M06): what `services.sunset` switches on. With it `off` nothing here
 * is registered, so the generic harness checks (M04) still run and the Sunset gates, console
 * check, screen checks and baseline section are simply not there.
 */
import type { SunsetMode } from "../core/services.js";
import { registerSunsetBaseline } from "../gates/sunset-baseline.js";
import { gates, type GateRegistry } from "../gates/gate.js";
import { registerSunsetGates } from "../gates/index.js";
import { registerSunsetConsole } from "./sunset-console.js";
import { registerSunsetScreens, type SunsetScreensOptions } from "./sunset-screens.js";

export interface RegisterSunsetOptions {
  services: { sunset: SunsetMode };
  screens?: SunsetScreensOptions;
  /** Defaults to the build loop's registry. */
  gateRegistry?: GateRegistry;
  /** Skip the baseline section (it can only be registered once per process). */
  baseline?: boolean;
}

/** Register the Sunset gates, baseline section, journey console check and screen checks. Returns an undo function. */
export function registerSunset(options: RegisterSunsetOptions): () => void {
  if (options.services.sunset !== "on") return () => undefined;
  registerSunsetGates(options.gateRegistry ?? gates);
  if (options.baseline !== false) registerSunsetBaseline();
  const undo = [registerSunsetConsole(), registerSunsetScreens(options.screens)];
  return () => {
    for (const remove of undo) remove();
  };
}
