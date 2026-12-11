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

export const problemLines = (problems: readonly PlanProblem[]): string[] =>
  problems.map(
    (p) => `[${p.kind}${p.cardId ? ` ${p.cardId}` : ""}${p.criterion ? ` ${p.criterion}` : ""}] ${p.message}`,
  );
