/** Generate `rules/REGISTRY.md` from every rule card (M09.05). */
export { renderRegistry, ALL_SERVICES } from "../src/rules/gen/registry-md.js";
export { generateInPlace, REGISTRY_FILE } from "../src/rules/gen/run.js";
