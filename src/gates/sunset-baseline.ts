/**
 * The `sunset` baseline hook (M06.05, spec §7d): at preflight, on the base branch, record the
 * Sunset lint violations and the failing setup checks, so a card fails only on new ones. The
 * failing screen checks come from a harness baseline run (`screenEntries`, M06.09).
 */
import { register } from "./baseline.js";
import { SUNSET_SECTION, SunsetBaselineSchema, type SunsetBaseline } from "./sunset-baseline-schema.js";
import { checkSunsetCss, isCssFile } from "./sunset-css.js";
import { isLintable, lintFiles, listFiles } from "./sunset-lint.js";
import { checkSunsetSetup, readPinnedVersion } from "./sunset-setup.js";

export * from "./sunset-baseline-schema.js";

/** Record what is wrong with Sunset on the base branch of `target`. */
export async function captureSunsetBaseline(target: string): Promise<SunsetBaseline> {
  const setup = checkSunsetSetup(target, { pinned: readPinnedVersion() });
  // Without Sunset installed there is no plugin to run: nothing to record.
  const found = setup.notInstalled
    ? []
    : [
        ...(await lintFiles(target, listFiles(target, isLintable))),
        ...(await checkSunsetCss(target, listFiles(target, isCssFile))),
      ];
  return SunsetBaselineSchema.parse({
    sunsetLint: found.map(({ file, ruleId, lineHash }) => ({ file, ruleId, lineHash })),
    sunsetSetup: setup.issues.map(({ check, file }) => ({ check, file })),
    sunsetScreens: [],
  });
}

/** Add the `sunset` section to `baseline.capture`. Call it only when `services.sunset` is `on`. */
export function registerSunsetBaseline(): void {
  register(SUNSET_SECTION, (target: string) => captureSunsetBaseline(target));
}
