/**
 * Role prompts and envelope schemas (M07, M08, M11).
 *
 * M07 (Manager): spec writers and judge, planner, plan checker and fixer.
 */
export const MODULE_NAME = "agents" as const;

export * from "./fixer.js";
export * from "./plan-checker.js";
export * from "./plan.js";
export * from "./repo-view.js";
export * from "./spec-doc.js";
export * from "./spec.js";
export * from "./sunset-info.js";
