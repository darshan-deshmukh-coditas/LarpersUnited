<!-- Factory section of the generated AGENTS.md (M10.07, spec §3). src/context/agents-md.ts renders it. -->
<!-- Whole-line HTML comments like these are template notes and are dropped from the output. -->
<!-- {{name}} is replaced with a value; a line ending in an if:<service> marker is kept only when that service is on. -->
## Factory rules (Coditas)

These rules apply to every change in this repo. Follow them before anything else in this file.

- Every change comes with tests. A change to source code without a matching test change is rejected.
- Never commit secrets: no `.env` files, keys, tokens, passwords or connection strings. Refer to an env var by its name, never its value.
- Sign-in goes through Potato. Do not add another login flow or auth provider. <!-- if:potato -->
- UI uses Sunset UI. Do not copy in or import another component kit. <!-- if:sunset -->
- Change only the files your task card allows.

### Checks

Run these before you say a task is done. All of them must pass.

- Typecheck: {{typecheck}}
- Lint: {{lint}}
- Test: {{test}}

### Protected paths

You may not change files matching these paths. Changes to them are rejected.

{{protectedPaths}}
