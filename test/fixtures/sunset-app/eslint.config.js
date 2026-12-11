import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

// The app's own lint config does not include the Sunset rules: the factory's gate adds them.
export default tseslint.config(
  { ignores: ["node_modules/", "dist/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } } },
);
