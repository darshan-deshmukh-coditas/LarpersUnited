/** Generate `rules/backend/*.md` and `rules/frontend/*.md` from the vendored skills (M09.03). */
export {
  extractItems,
  generateRuleCards,
  splitSteps,
  type CardGeneration,
  type CardInput,
} from "../src/rules/gen/cards.js";
