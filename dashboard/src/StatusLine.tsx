// The run's live status line, always visible under the run header (dashboard A2):
//   Working · Planner · gpt-oss-120b · 12 s          last activity 3 s ago
//   Waiting for your answer: <question>              [Answer]
//   Stopped: <reason in one sentence>                [Resume]
//   Done
// The server sends seconds as of its own clock; the page keeps counting from the moment it got them.
import { useEffect, useRef, useState } from "react";
import {
  CircleCheck,
  CircleDashed,
  CirclePause,
  CircleQuestionMark,
  Loader,
  OctagonX,
  Play,
} from "lucide-react";
import { formatSeconds, type Activity } from "./api";
import { shortModel } from "./Views";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Re-render every second, and report how many whole seconds have passed since `key` last changed. */
function useSecondsSince(key: unknown): number {
  const started = useRef(Date.now());
  const last = useRef<unknown>(key);
  if (last.current !== key) {
    last.current = key;
    started.current = Date.now();
  }
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return Math.floor((Date.now() - started.current) / 1000);
}

export function StatusLine({
  activity,
  canResume,
  onResume,
  onAnswer,
}: {
  activity: Activity;
  canResume: boolean;
  onResume: () => void;
  onAnswer: () => void;
}) {
  const passed = useSecondsSince(activity);
  const since = activity.sinceSeconds === undefined ? undefined : activity.sinceSeconds + passed;
  const idle = activity.lastActivitySeconds === undefined ? undefined : activity.lastActivitySeconds + passed;

  let tone = "text-foreground";
  let icon = <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden="true" />;
  let body: React.ReactNode = "Not started yet";
  let action: React.ReactNode = null;

  switch (activity.state) {
    case "working": {
      tone = "text-blue-800";
      icon = <Loader className="size-3.5 animate-spin text-blue-600" aria-hidden="true" />;
      const parts = [
        "Working",
        activity.agent ?? activity.step,
        activity.model ? shortModel(activity.model) : undefined,
        since === undefined ? undefined : formatSeconds(since),
      ].filter((p): p is string => Boolean(p));
      body = (
        <>
          {parts.join(" · ")}
          {activity.inFlight > 1 && (
            <span className="text-muted-foreground"> · and {activity.inFlight - 1} more in parallel</span>
          )}
        </>
      );
      break;
    }
    case "waiting":
      tone = "text-amber-900";
      icon = <CircleQuestionMark className="size-3.5 text-amber-600" aria-hidden="true" />;
      body = (
        <>
          <span className="font-medium">Waiting for your answer</span>
          {activity.question ? `: ${activity.question}` : ""}
        </>
      );
      action = (
        <Button size="xs" onClick={onAnswer}>
          Answer
        </Button>
      );
      break;
    case "stopped":
      tone = "text-red-800";
      icon = <OctagonX className="size-3.5 text-red-600" aria-hidden="true" />;
      body = (
        <>
          <span className="font-medium">Stopped</span>
          {activity.reason ? `: ${activity.reason}` : ""}
        </>
      );
      action = canResume ? (
        <Button size="xs" onClick={onResume}>
          <Play /> Resume
        </Button>
      ) : null;
      break;
    case "done":
      tone = "text-emerald-800";
      icon = <CircleCheck className="size-3.5 text-emerald-600" aria-hidden="true" />;
      body = <span className="font-medium">Done</span>;
      break;
    default:
      icon = <CirclePause className="size-3.5 text-muted-foreground" aria-hidden="true" />;
  }

  return (
    <div
      role="status"
      aria-label="Run status"
      data-state={activity.state}
      className={cn(
        "flex min-h-9 shrink-0 items-center gap-2.5 border-b px-4 py-1.5 text-[12.5px]",
        activity.state === "working" && "bg-blue-50/60",
        activity.state === "waiting" && "bg-amber-50/70",
        activity.state === "stopped" && "bg-red-50/60",
        activity.state === "done" && "bg-emerald-50/60",
        activity.state === "idle" && "bg-background",
      )}
    >
      {icon}
      <span className={cn("min-w-0 flex-1 truncate", tone)} title={activity.question ?? activity.reason}>
        {body}
      </span>
      {idle !== undefined && activity.state !== "done" && (
        <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
          last activity {formatSeconds(idle)} ago
        </span>
      )}
      {action}
    </div>
  );
}
