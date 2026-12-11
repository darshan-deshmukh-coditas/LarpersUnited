/**
 * Which optional Coditas services this run uses (spec §0 "Optional Coditas services").
 *
 * The Potato app and the Sunset registry account are handed out on the day. Without them the factory
 * still runs: the rule cards, gates, tests and docs that depend on a service are left out, and the
 * run report says so. Every module asks `resolveServices` instead of reading the env itself.
 *
 * - **potato** `full`: real credentials, so login tests (against the stub) and the preflight
 *   `client_credentials` check both run. `stub`: login rule and tests run against the stub only.
 *   `off`: no Potato rule card, stub, login tests or check.
 * - **sunset** `on`: registry account set; Sunset rules, gates, screen checks and docs run. `off`: none
 *   of them run, and UI follows the codebase's own component kit.
 */
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Config, EnvVar } from "./config.js";

/** Does the user-level npm config (~/.npmrc) already hold a Sunset registry token? */
export function userNpmrcHasSunsetToken(
  file = process.env.NPM_CONFIG_USERCONFIG ?? path.join(os.homedir(), ".npmrc"),
): boolean {
  try {
    return /\/\/npm\.therixai\.com\/:_authToken=\S+/.test(readFileSync(file, "utf8"));
  } catch {
    return false;
  }
}

export const POTATO_VARS = [
  "POTATO_CLIENT_ID",
  "POTATO_CLIENT_SECRET",
  "POTATO_REDIRECT_URI",
  "POTATO_BASE_URL",
] as const satisfies readonly EnvVar[];
export const SUNSET_VARS = [
  "NPM_THERIXAI_USERNAME",
  "NPM_THERIXAI_PASSWORD",
] as const satisfies readonly EnvVar[];

export type PotatoMode = "full" | "stub" | "off";
export type SunsetMode = "on" | "off";

export interface Services {
  potato: PotatoMode;
  sunset: SunsetMode;
  /**
   * Env vars the chosen mode needs but `.env` lacks. Preflight stops the run on a non-empty list
   * (a missing secret, spec §5 case c). Always empty for `auto`, which adapts instead.
   */
  missing: EnvVar[];
  /** One line per service saying what was chosen and why, for the run report. */
  notes: string[];
}

const unset = (config: Config, names: readonly EnvVar[]): EnvVar[] =>
  names.filter((name) => config.env[name] === undefined);

export function resolveServices(
  config: Config,
  hasUserToken: () => boolean = userNpmrcHasSunsetToken,
): Services {
  const { potato: wantPotato, sunset: wantSunset } = config.factory.services;
  const missing: EnvVar[] = [];
  const notes: string[] = [];

  const noPotato = unset(config, POTATO_VARS);
  let potato: PotatoMode;
  if (wantPotato === "off") {
    potato = "off";
    notes.push("Potato: off (set in factory.config.yaml). No login rule, stub or login tests.");
  } else if (wantPotato === "stub") {
    potato = noPotato.length === 0 ? "full" : "stub";
    notes.push(
      potato === "full"
        ? "Potato: full (credentials set)."
        : "Potato: stub only (set in factory.config.yaml). Login is tested against the stub; the real credentials are not checked.",
    );
  } else if (noPotato.length === 0) {
    potato = "full";
    notes.push("Potato: full (credentials set).");
  } else {
    potato = "off";
    notes.push(`Potato: off (no credentials: ${noPotato.join(", ")}). No login rule, stub or login tests.`);
  }

  const noSunset = unset(config, SUNSET_VARS);
  let sunset: SunsetMode;
  if (wantSunset === "off") {
    sunset = "off";
    notes.push("Sunset UI: off (set in factory.config.yaml). UI follows the codebase's own component kit.");
  } else if (wantSunset === "on") {
    sunset = "on";
    const tokenInNpmrc = noSunset.length > 0 && hasUserToken();
    if (!tokenInNpmrc) missing.push(...noSunset);
    notes.push(
      noSunset.length === 0
        ? "Sunset UI: on (registry account set)."
        : tokenInNpmrc
          ? "Sunset UI: on (registry token found in ~/.npmrc)."
          : `Sunset UI: on, but the registry account is missing (${noSunset.join(", ")}).`,
    );
  } else if (noSunset.length === 0) {
    sunset = "on";
    notes.push("Sunset UI: on (registry account set).");
  } else {
    sunset = "off";
    notes.push(
      `Sunset UI: off (no registry account: ${noSunset.join(", ")}). UI follows the codebase's own component kit.`,
    );
  }

  return { potato, sunset, missing, notes };
}
