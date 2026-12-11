// Lets a child `node --experimental-transform-types --import <this>` run the TypeScript sources,
// whose imports name `.js` files (NodeNext style), by falling back to the `.ts` file.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (/^(\.|\/|file:)/.test(specifier) && specifier.endsWith(".js")) {
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      }
      throw error;
    }
  },
});
