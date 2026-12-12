# Spec contracts (existing API shapes to spec writer + judge)

Done:
- src/agents/repo-contracts.ts: findRouteContracts / renderContracts / extractContracts (regex scan of server/, src/, api/ Express routes; res.json excerpt; matching existing-test body assertion; 4k cap).
- src/agents/spec.ts: SpecStationDeps.contracts (default extractContracts), withContracts() appends "EXISTING ROUTES" + rule to repoSummary, so writers, judge and settle()/hasDefault see it.
- prompts: spec-writer.md rule 4, spec-judge.md rule 2 (contradiction = behaviour disagreement with repoDefault = repo excerpt, no question).
- src/agents/repo-contracts.test.ts.

Left: test author untouched (coordinator: another agent owns publicContracts).
Tests: running repo-contracts.test.ts + spec.test.ts + tsc.
