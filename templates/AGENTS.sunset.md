<!-- Written from the spec text (§3, §7d); the official Sunset AGENTS.md template from the package was not copied into the repo yet. -->
## Sunset UI

This repo builds its UI with Sunset UI (`{{sunsetPackage}}`). For any UI work, read these files in this order:

1. `node_modules/{{sunsetPackage}}/agents/global.md`
2. `node_modules/{{sunsetPackage}}/agents/rules.md`
3. The component's own file under `node_modules/{{sunsetPackage}}/agents/components/`

Read the installed package in `node_modules/{{sunsetPackage}}/`, never the docs site. The site needs a sign-in, so trying it only wastes calls.
