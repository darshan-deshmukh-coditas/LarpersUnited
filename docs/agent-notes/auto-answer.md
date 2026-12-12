# Auto-answer for unattended runs (agent notes)

Approach: watcher in the dashboard server (src/status/auto-answer.ts). The run process still exits on a
question; the watcher polls every 10 s, and a question open longer than `humans.autoAnswerSeconds` gets its
default answer via `answerAndResume` (answer + resume), is marked `autoAnswered`, and emits
`question.auto_answered {questionId, answer}`. A later human answer is stored as `lateAnswer` and ignored.

Config: `humans.unattended` (default false; env FACTORY_UNATTENDED=1 also on), `humans.autoAnswerSeconds`
(default 300, 0 disables). Added to src/core/config.ts and factory.config.yaml.

Files done:
- src/core/schemas.ts: Question gets defaultAnswer, autoAnswered, lateAnswer (optional)
- src/orchestrator/questions.ts: AskInput.defaultAnswer/options, defaultAnswerFor, FALLBACK_DEFAULT_ANSWER
- src/status/actions.ts: answer() records late answers; answerAndResume returns resumed:false for them
- src/status/auto-answer.ts: settings, autoAnswerTick, startAutoAnswer

Left: hook in server.ts startDashboard (option autoAnswer) + home.ts passes settings; tests
(src/status/auto-answer.test.ts, fake timers); tsc. spec.ts (owned by others) builds questions without
defaultAnswer: the fallback text applies.

Test status: not run yet.
