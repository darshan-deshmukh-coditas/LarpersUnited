/**
 * Token estimate for every model (M10, PLAN "Token counting"): `gpt-tokenizer`'s count plus a 10%
 * safety margin, so no per-provider tokenizer is needed. M02's real usage is logged next to it.
 */
import { countTokens as rawCount } from "gpt-tokenizer";

export const SAFETY_MARGIN = 1.1;

export function countTokens(text: string): number {
  if (text === "") return 0;
  return Math.ceil(rawCount(text) * SAFETY_MARGIN);
}
