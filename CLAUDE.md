# LarpersUnited — software factory

**At the start of every session, read `docs/HANDOVER.md`.** It holds the current state, what is running, the environment gotchas and the ordered next steps.

**Keep it current:** whenever something changes (work done, a run started or stopped, a plan decided, a bug found), update `docs/HANDOVER.md` before you stop, and commit it with the work. Log every test or live run, model response, problem and fix in `docs/REHEARSAL_LOG.md`.

Hard rules:
- Never commit `.env` or any secret value.
- Run vitest from the uppercase path `C:/Users/Coditas-Admin/Desktop/LarpersUnited`, one heavy run at a time.
- The factory's own UI (dashboard) never uses Sunset UI; Sunset is only for apps the factory builds.
- No Claude at run time except the test-only `FACTORY_TEST_CLAUDE` path, which is off for the demo.
