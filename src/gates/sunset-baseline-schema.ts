/**
 * What the Sunset checks record at preflight on the base branch (M06.05, spec §7d): lint
 * violations, failing setup checks and failing screen checks. Cards and integration fail only on
 * entries that are not here. The record lives in `baseline.sections.sunset`.
 */
import { z } from "zod";

/** A lint violation, found again after lines move: file, rule and a hash of the line's text. */
export const LintEntrySchema = z.object({
  file: z.string(),
  ruleId: z.string(),
  lineHash: z.string(),
});
export type LintEntry = z.infer<typeof LintEntrySchema>;

export const SetupEntrySchema = z.object({ check: z.string(), file: z.string() });
export type SetupEntry = z.infer<typeof SetupEntrySchema>;

export const ScreenEntrySchema = z.object({ id: z.string(), page: z.string(), width: z.number() });
export type ScreenEntry = z.infer<typeof ScreenEntrySchema>;

export const SunsetBaselineSchema = z.object({
  sunsetLint: z.array(LintEntrySchema).default([]),
  sunsetSetup: z.array(SetupEntrySchema).default([]),
  sunsetScreens: z.array(ScreenEntrySchema).default([]),
});
export type SunsetBaseline = z.infer<typeof SunsetBaselineSchema>;

export const SUNSET_SECTION = "sunset";

export const emptySunsetBaseline = (): SunsetBaseline => ({
  sunsetLint: [],
  sunsetSetup: [],
  sunsetScreens: [],
});

/** The Sunset section of a baseline, or an empty one when none was recorded (or it is unreadable). */
export function readSunsetBaseline(baseline: { sections: Record<string, unknown> }): SunsetBaseline {
  const parsed = SunsetBaselineSchema.safeParse(baseline.sections[SUNSET_SECTION] ?? {});
  return parsed.success ? parsed.data : emptySunsetBaseline();
}
