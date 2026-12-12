/** Problems the planner's code checks and the plan checker report (M07.05, M07.07). Local to M07. */
export type PlanProblemKind =
  | "coverage"
  | "budget"
  | "overlap"
  | "cycle"
  | "setup-order"
  | "services"
  | "semantic"
  | "pattern"
  | "components"
  | "slice"
  | "overlay"
  | "card";

export interface PlanProblem {
  kind: PlanProblemKind;
  message: string;
  cardId?: string;
  criterion?: string;
}

/**
 * Style problems: how a plan could be better, not whether it can be built. They are warnings. Free planners
 * stopped at "AC-n has no thin end-to-end slice" and never got a plan; the cards were buildable all along.
 * They still go back to the planner as hints when it re-plans, and they are recorded, but they never block.
 * The hard checks stay: coverage, real cards and dependencies, cycles, file overlap, card size, service rules.
 */
export const SOFT_PROBLEM_KINDS: ReadonlySet<PlanProblemKind> = new Set([
  "slice",
  "pattern",
  "components",
  "overlay",
  "semantic",
]);

export const isSoftProblem = (problem: PlanProblem): boolean => SOFT_PROBLEM_KINDS.has(problem.kind);
export const hardProblems = (problems: readonly PlanProblem[]): PlanProblem[] =>
  problems.filter((problem) => !isSoftProblem(problem));
export const softProblems = (problems: readonly PlanProblem[]): PlanProblem[] =>
  problems.filter(isSoftProblem);

export const problemLines = (problems: readonly PlanProblem[]): string[] =>
  problems.map(
    (p) => `[${p.kind}${p.cardId ? ` ${p.cardId}` : ""}${p.criterion ? ` ${p.criterion}` : ""}] ${p.message}`,
  );
