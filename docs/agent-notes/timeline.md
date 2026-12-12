# Activity timeline (HANDOVER A7) — progress notes

Done:
- dashboard/src/activity/buildTimeline.ts: pure buildTimeline(events, reviews) -> spec / plan checklist / commit+gate pills / review / failure / handoff / event / routine-fold items. Failures never folded.
- dashboard/src/activity/Timeline.tsx: shadcn rendering (Badge, Collapsible, Lucide).
- Workspace.tsx: Activity list swapped for <Timeline events reviews>; eventActor removed (actorOf replaces it); EVENT_TONE exported; EVENT_TEXT gained github.clone/sync/push/pr/failed, change.received/planned/rejected, question.auto_answered, plan.warnings.
- dashboard typecheck: my files clean (one App.tsx error belongs to another agent: unused `events`).

Left:
- buildTimeline.test.ts, then npm run build.
