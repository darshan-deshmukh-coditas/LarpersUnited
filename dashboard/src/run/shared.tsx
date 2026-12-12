// Shared bits for the run view's Overview, Details and Report tabs (shadcn only, no raw JSON).
import { useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, Circle, Loader, XCircle, AlertTriangle } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import type { Fetcher, RunDetail, Stage, StageStatus } from "../api";

export function useJson<T>(fetcher: Fetcher, url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    fetcher(url)
      .then((d) => alive && (setData(d as T), setError(null)))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher, url, ...deps]);
  return { data, error };
}

export type StepState = "done" | "failed" | "running" | "warn" | "pending";

/** A stage's real state: the stage a stopped or failed run halted on is failed, never "done". */
export function stepState(stage: Stage, detail: Pick<RunDetail, "lifecycle" | "stage">): StepState {
  const halted =
    detail.lifecycle === "stopped" || detail.lifecycle === "failed" || detail.lifecycle === "stalled";
  if (stage.status === "failed") return "failed";
  if (halted && stage.id === detail.stage) return "failed";
  const map: Record<StageStatus, StepState> = {
    done: "done",
    active: halted ? "failed" : "running",
    failed: "failed",
    warn: "warn",
    pending: "pending",
  };
  return map[stage.status];
}

const STEP_STYLE: Record<StepState, { label: string; cls: string; icon: ReactNode }> = {
  done: {
    label: "Done",
    cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
    icon: <CheckCircle2 className="size-3.5 text-emerald-600" />,
  },
  failed: {
    label: "Failed",
    cls: "border-red-200 bg-red-50 text-red-700",
    icon: <XCircle className="size-3.5 text-red-600" />,
  },
  running: {
    label: "Running",
    cls: "border-blue-200 bg-blue-50 text-blue-700",
    icon: <Loader className="size-3.5 animate-spin text-blue-600" />,
  },
  warn: {
    label: "Warning",
    cls: "border-amber-200 bg-amber-50 text-amber-800",
    icon: <AlertTriangle className="size-3.5 text-amber-600" />,
  },
  pending: {
    label: "Pending",
    cls: "bg-muted text-muted-foreground",
    icon: <Circle className="size-3.5 text-muted-foreground" />,
  },
};

export function StepIcon({ state }: { state: StepState }) {
  return <>{STEP_STYLE[state].icon}</>;
}

export function StateBadge({ state, label }: { state: StepState; label?: string }) {
  const s = STEP_STYLE[state];
  return (
    <Badge variant="outline" className={cn("h-5 rounded-md font-normal", s.cls)}>
      {label ?? s.label}
    </Badge>
  );
}

const humanKey = (k: string) =>
  k
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase());

/** Any unknown value as readable text or a key/value table, never JSON. */
export function Value({ value }: { value: unknown }): ReactNode {
  if (value === null || value === undefined || value === "")
    return <span className="text-muted-foreground">-</span>;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint")
    return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-muted-foreground">none</span>;
    if (value.every((v) => typeof v !== "object" || v === null)) return value.map(String).join(", ");
    return (
      <div className="flex flex-col gap-2">
        {value.map((v, i) => (
          <Value key={i} value={v} />
        ))}
      </div>
    );
  }
  if (typeof value === "object") return <KeyValueTable data={value as Record<string, unknown>} />;
  return String(value);
}

export function KeyValueTable({ data, className }: { data: Record<string, unknown>; className?: string }) {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return <span className="text-muted-foreground">-</span>;
  return (
    <table className={cn("w-full text-xs", className)}>
      <tbody>
        {entries.map(([k, v]) => (
          <tr key={k} className="border-b last:border-0">
            <th className="w-1/3 py-1 pr-3 text-left align-top font-medium text-muted-foreground">
              {humanKey(k)}
            </th>
            <td className="py-1 align-top break-words">
              <Value value={v} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A plain shadcn-styled table. */
export function DataTable({
  head,
  rows,
  empty = "Nothing yet.",
  align,
}: {
  head: string[];
  rows: ReactNode[][];
  empty?: string;
  align?: ("left" | "right")[];
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b text-muted-foreground">
            {head.map((h, i) => (
              <th
                key={h}
                className={cn("py-1.5 pr-3 font-medium", align?.[i] === "right" ? "text-right" : "text-left")}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className="border-b last:border-0 hover:bg-muted/40">
              {r.map((c, ci) => (
                <td
                  key={ci}
                  className={cn(
                    "py-1.5 pr-3 align-top",
                    align?.[ci] === "right" ? "text-right tabular-nums" : "",
                  )}
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function durationMs(from?: string, to?: string): number | undefined {
  if (!from) return undefined;
  const a = new Date(from).getTime();
  const b = to ? new Date(to).getTime() : Date.now();
  return Number.isNaN(a) || Number.isNaN(b) ? undefined : Math.max(0, b - a);
}
