import type { Linter } from "eslint";

export function featureZones(modules: string[]): { target: string; from: string[]; message: string }[];
export function codisocConfig(options?: {
  modules?: string[];
  typed?: boolean;
  tsconfigRootDir?: string;
  basePath?: string;
}): Linter.Config[];
declare const config: Linter.Config[];
export default config;
