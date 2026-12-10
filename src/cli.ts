/**
 * Factory CLI entry point (spec §8): `factory run | status | answer | resume`.
 *
 * Placeholder from M00. M01 builds the real CLI skeleton.
 */
export const COMMANDS = ["run", "status", "answer", "resume"] as const;
export type Command = (typeof COMMANDS)[number];

export function isCommand(value: string): value is Command {
  return (COMMANDS as readonly string[]).includes(value);
}
