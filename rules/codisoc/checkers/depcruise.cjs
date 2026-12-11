// dependency-cruiser config for the Codisoc backend (M09.07, spec §7e): a module talks to another
// module only through that module's service, so no cross-module import of a repo or schema file.
//
// Legacy violations (about 20 on Codisoc today) are recorded once, at preflight, as a baseline and
// passed as `--ignore-known`; only a NEW violation fails a card.
//
//   depcruise src --config rules/codisoc/checkers/depcruise.cjs --ignore-known var/depcruise-baseline.json
//
// Paths are relative to `apps/backend`. Module folders live in `src/feature-modules/<module>/`.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-cross-module-repo-or-schema",
      comment:
        "A module talks to another module only through that module's service. Use the service, or add the function to it (backend-standards, cross-module rule).",
      severity: "error",
      from: { path: "^src/feature-modules/([^/]+)/" },
      to: {
        path: "^src/feature-modules/([^/]+)/.*\\.(?:repo|schema)\\.(?:ts|js)$",
        pathNot: "^src/feature-modules/$1/",
      },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
  },
};
