/**
 * A small, fixed rule-card set in M09's shape, so M10's tests don't change when `rules/` is
 * regenerated. Pass it as `rules: FIXTURE_RULES` to `pack` / `sunsetDocsFor`.
 */
import type { Layer, Pack as RulePack, RuleCard } from "../../src/rules/types.js";

const rule = (
  id: string,
  pack: RulePack,
  layers: Layer[],
  text: string,
  checkerKind: RuleCard["checkerKind"] = "reviewer",
): RuleCard => ({
  id,
  rule: text,
  where: `${pack} pack`,
  checker: checkerKind === "reviewer" ? "standards-reviewer" : `${id.toLowerCase()}-check`,
  checkerKind,
  layers,
  pack,
  file: `fixture/${pack}.md`,
});

export const FIXTURE_RULES: RuleCard[] = [
  rule("TESTS-REQUIRED", "coditas", ["any"], "Every change ships with tests.", "gate"),
  rule("NO-SECRETS", "coditas", ["any"], "Never commit secrets or env values.", "gate"),
  rule("BE-ROUTE-01", "backend", ["route"], "Routes go auth -> validate -> route -> service."),
  rule("BE-ROUTE-02", "backend", ["route"], "Validate request bodies with a strict Zod schema.", "semgrep"),
  rule("BE-ROUTE-03", "backend", ["route"], "Return 201 for a created resource."),
  rule("BE-SERVICE-01", "backend", ["service"], "Services call other modules only through their services."),
  rule("BE-SERVICE-02", "backend", ["service"], "Pass the transaction down to every repo call."),
  rule("BE-REPO-01", "backend", ["repo"], "Repos never build raw SQL without replacements.", "semgrep"),
  rule("BE-REPO-02", "backend", ["repo"], "Repos return plain objects, not model instances."),
  rule("BE-SCHEMA-01", "backend", ["schema"], "Every schema change has a migration."),
  rule("BE-MIGRATION-01", "backend", ["migration"], "Migrations have a down step."),
  rule("FE-API-01", "frontend", ["rtk-endpoint"], "One baseApi with injectEndpoints."),
  rule("FE-PAGE-01", "frontend", ["page"], "Pages are lazy routes in App.routes.tsx."),
  rule("FE-TABLE-01", "frontend", ["table"], "Tables use a columns/Columns.tsx builder."),
  rule("FE-FORM-01", "frontend", ["form"], "Forms use RHF + Zod through FormField."),
  rule(
    "UI-01",
    "coditas",
    ["page", "form", "table", "overlay"],
    "Import UI only from @coditas-ai/sunset-ui.",
    "lint",
  ),
  rule("UI-04", "coditas", ["overlay"], "Every Dialog has a DialogTitle.", "harness"),
  rule("UI-05", "coditas", ["overlay"], "Overlays close on Escape and return focus.", "harness"),
  rule("UI-09", "coditas", ["form"], "Buttons inside forms use Button with type=submit."),
  rule("UI-12", "coditas", ["table"], "Tables use the Sunset DataTable."),
  rule("AUTH-01", "coditas", ["auth"], "Sign-in goes through Potato with PKCE.", "test"),
  rule("AUTH-02", "coditas", ["auth"], "Check the state parameter on the callback.", "test"),
];
