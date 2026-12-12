// What the factory produced: a card's commit as a pull-request card (Multica's PR card), and the run's
// Output tab: the branch `factory/<runId>`, its commits with their diffs, SPEC.md and RUN_REPORT.md.
import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, FileText, GitBranch, GitCommitHorizontal, GitMerge } from "lucide-react";
import {
  formatNumber,
  urls,
  type CardOutput,
  type CommitView,
  type Fetcher,
  type FileChange,
  type Poster,
  type ReportView,
  type RunOutput,
  type SpecView,
} from "./api";
import { Markdown } from "./Markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

export const sum = (files: FileChange[], key: "added" | "removed"): number =>
  files.reduce((n, f) => n + f[key], 0);

/** `+184 −12`, green and red like a pull request. */
export function Delta({ files, className }: { files: FileChange[]; className?: string }) {
  return (
    <span className={cn("inline-flex gap-1.5 font-mono text-[11.5px] tabular-nums", className)}>
      <span className="text-emerald-600">+{formatNumber(sum(files, "added"))}</span>
      <span className="text-red-600">−{formatNumber(sum(files, "removed"))}</span>
    </span>
  );
}

/** A unified diff with its added and removed lines coloured. Plain text only, never HTML. */
export function PatchView({ patch, truncated }: { patch: string; truncated?: boolean }) {
  const lines = patch.split("\n");
  return (
    <div className="overflow-hidden rounded-md border bg-background">
      <pre
        aria-label="Patch"
        className="max-h-[420px] overflow-auto py-1.5 font-mono text-[11.5px] leading-[1.55]"
      >
        {lines.map((line, i) => {
          const tone =
            line.startsWith("+++") || line.startsWith("---")
              ? "text-muted-foreground"
              : line.startsWith("+")
                ? "bg-emerald-50 text-emerald-800"
                : line.startsWith("-")
                  ? "bg-red-50 text-red-800"
                  : line.startsWith("@@")
                    ? "bg-blue-50 text-blue-700"
                    : line.startsWith("diff --git")
                      ? "mt-1.5 border-t bg-muted/60 pt-1 font-semibold first:mt-0 first:border-t-0"
                      : "text-foreground/80";
          return (
            <span key={i} className={cn("block min-w-max px-3 whitespace-pre", tone)}>
              {line === "" ? " " : line}
            </span>
          );
        })}
      </pre>
      {truncated && (
        <p className="border-t bg-muted/50 px-3 py-1.5 text-[11.5px] text-muted-foreground">
          The patch is cut here; the full change is in git.
        </p>
      )}
    </div>
  );
}

function FileList({ files }: { files: FileChange[] }) {
  if (files.length === 0) return <p className="text-[12px] text-muted-foreground">No file changes.</p>;
  return (
    <ul aria-label="Files changed" className="space-y-px text-[12px]">
      {files.map((f) => (
        <li key={f.path} className="flex items-center gap-2">
          <FileText className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <code className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={f.path}>
            {f.path}
          </code>
          <Delta files={[f]} className="shrink-0 text-[11px]" />
        </li>
      ))}
    </ul>
  );
}

/**
 * A commit as a pull-request card: subject, short id, `+added −removed`, the files, and the patch behind
 * a "Show patch" toggle. The patch comes with the card (`output`) or is fetched on first open (`load`).
 */
export function PrCard({
  commit,
  patch,
  load,
  defaultOpen = false,
  footer,
}: {
  commit: CommitView;
  patch?: { patch: string; truncated: boolean };
  load?: () => Promise<CardOutput>;
  defaultOpen?: boolean;
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [loaded, setLoaded] = useState<{ patch: string; truncated: boolean } | undefined>(patch);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!open || loaded || !load) return;
    let alive = true;
    load().then(
      (out) => {
        if (alive) setLoaded({ patch: out.patch, truncated: out.truncated });
      },
      (e: unknown) => {
        if (alive) setFailed(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      alive = false;
    };
  }, [open, loaded, load]);
  const shown = patch ?? loaded;
  return (
    <div className="rounded-lg border bg-background shadow-xs" data-testid="pr-card">
      <div className="flex items-start gap-2 px-3 pt-2.5 pb-2">
        <GitCommitHorizontal className="mt-0.5 size-4 shrink-0 text-violet-600" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-snug font-medium break-words">{commit.subject}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted-foreground">
            <code className="font-mono">{commit.short}</code>
            <Delta files={commit.files} />
            <span>
              {commit.files.length} {commit.files.length === 1 ? "file" : "files"}
            </span>
          </p>
        </div>
      </div>
      <div className="border-t px-3 py-2">
        <FileList files={commit.files} />
      </div>
      {footer}
      <Collapsible open={open} onOpenChange={setOpen} className="border-t">
        <CollapsibleTrigger className="flex w-full items-center gap-1 px-3 py-1.5 text-left text-[12px] font-medium text-muted-foreground hover:text-foreground">
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
          {open ? "Hide patch" : "Show patch"}
        </CollapsibleTrigger>
        <CollapsibleContent className="px-3 pb-3">
          {shown ? (
            <PatchView patch={shown.patch} truncated={shown.truncated} />
          ) : failed ? (
            <p className="text-[12px] text-destructive">Could not load the patch: {failed}</p>
          ) : (
            <p className="text-[12px] text-muted-foreground">Loading the patch…</p>
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/* ---------------- the run's Output tab ---------------- */

const MD =
  "text-[13px] leading-relaxed [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:text-[15px] [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:text-[13.5px] [&_h3]:font-semibold [&_h4]:mt-2 [&_h4]:font-semibold [&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[12px] [&_.md-code]:overflow-auto [&_.md-code]:rounded-md [&_.md-code]:border [&_.md-code]:bg-muted/50 [&_.md-code]:p-3 [&_.md-code]:font-mono [&_.md-code]:text-[12px] [&_.table-wrap]:my-2 [&_.table-wrap]:overflow-auto [&_table]:w-full [&_table]:border-collapse [&_table]:text-[12px] [&_th]:border-b [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_td]:border-b [&_td]:px-2 [&_td]:py-1";

function Doc({
  title,
  name,
  children,
  defaultOpen,
}: {
  title: string;
  name: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="rounded-xl border bg-background shadow-xs">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-2.5 text-left">
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
        <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
        <span className="text-[13px] font-semibold">{title}</span>
        <code className="font-mono text-[11.5px] text-muted-foreground">{name}</code>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t px-5 pt-2 pb-4">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function BranchHeader({
  out,
  onMerge,
  merging,
  mergeError,
}: {
  out: RunOutput;
  onMerge?: () => void;
  merging?: boolean;
  mergeError?: string | null;
}) {
  const base = out.base ?? "main";
  const status = !out.exists
    ? { label: "No branch yet", tone: "bg-muted text-muted-foreground", icon: GitBranch }
    : out.merged
      ? {
          label: `Merged into ${base}`,
          tone: "bg-violet-50 text-violet-700 border-violet-200",
          icon: GitMerge,
        }
      : {
          label: `Not merged into ${base}`,
          tone: "bg-amber-50 text-amber-800 border-amber-200",
          icon: GitBranch,
        };
  return (
    <section
      aria-label="Run branch"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border bg-background px-4 py-3 shadow-xs"
    >
      <GitBranch className="size-4 text-muted-foreground" aria-hidden="true" />
      <code className="font-mono text-[13px] font-medium">{out.branch}</code>
      <Badge variant="outline" className={cn("h-5 gap-1 rounded-md font-normal", status.tone)}>
        <status.icon className="size-3" aria-hidden="true" />
        {status.label}
      </Badge>
      {out.exists && (
        <span className="text-[12px] text-muted-foreground">
          {out.commits.length} {out.commits.length === 1 ? "commit" : "commits"} · {out.files.length}{" "}
          {out.files.length === 1 ? "file" : "files"} · <Delta files={out.files} />
        </span>
      )}
      {out.exists && !out.merged && onMerge && (
        <Button
          size="sm"
          variant="outline"
          className="ml-auto h-7 gap-1.5"
          disabled={merging}
          onClick={onMerge}
          title={`Fast-forward ${base} to this branch. It refuses if ${base} has moved, the run is still going, or the project has uncommitted changes.`}
        >
          <GitMerge className="size-3.5" aria-hidden="true" />
          {merging ? "Merging…" : `Merge into ${base}`}
        </Button>
      )}
      {mergeError && (
        <p role="alert" className="basis-full text-[12px] text-destructive">
          {mergeError}
        </p>
      )}
      <p className="basis-full text-[12px] text-muted-foreground">
        {!out.exists
          ? "The factory has not committed any code yet. It makes this branch when the first card lands."
          : out.merged
            ? `Everything on this branch is already in ${base}.`
            : `The code sits on this branch. Nothing has reached ${base} yet.`}
      </p>
    </section>
  );
}

export function OutputTab({ runId, fetcher, poster }: { runId: string; fetcher: Fetcher; poster?: Poster }) {
  const [out, setOut] = useState<RunOutput | null>(null);
  const [reload, setReload] = useState(0);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const merge = poster
    ? () => {
        setMerging(true);
        setMergeError(null);
        poster(urls.merge(runId), {})
          .then(() => setReload((n) => n + 1))
          .catch((e: unknown) => setMergeError(e instanceof Error ? e.message : String(e)))
          .finally(() => setMerging(false));
      }
    : undefined;
  const [spec, setSpec] = useState<SpecView | null>(null);
  const [report, setReport] = useState<ReportView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setOut(null);
    setSpec(null);
    setReport(null);
    const load = () =>
      Promise.all([
        fetcher(urls.output(runId)) as Promise<RunOutput>,
        fetcher(urls.spec(runId)) as Promise<SpecView>,
        fetcher(urls.report(runId)) as Promise<ReportView>,
      ]).then(
        ([o, s, r]) => {
          if (!alive) return;
          setOut(o);
          setSpec(s);
          setReport(r);
          setError(null);
        },
        (e: unknown) => {
          if (alive) setError(e instanceof Error ? e.message : String(e));
        },
      );
    void load();
    const id = setInterval(() => void load(), 8000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [fetcher, runId, reload]);

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>;
  if (!out) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-5 py-4" aria-label="Run output">
      <BranchHeader
        out={out}
        {...(merge ? { onMerge: merge } : {})}
        merging={merging}
        mergeError={mergeError}
      />

      {out.exists && (
        <section aria-label="Commits" className="space-y-2.5">
          <h3 className="text-[13px] font-semibold">
            Commits <span className="font-normal text-muted-foreground">· one per finished card</span>
          </h3>
          {out.commits.length === 0 ? (
            <p className="rounded-lg border border-dashed bg-background px-4 py-5 text-center text-[13px] text-muted-foreground">
              {out.merged
                ? `No commits left to merge: the branch is already in ${out.base ?? "main"}.`
                : "No commits on the branch yet."}
            </p>
          ) : (
            [...out.commits]
              .reverse()
              .map((c) => (
                <PrCard
                  key={c.sha}
                  commit={c}
                  load={() => fetcher(urls.commit(runId, c.sha)) as Promise<CardOutput>}
                />
              ))
          )}
        </section>
      )}

      <section aria-label="Run documents" className="space-y-2.5">
        <Doc title="Specification" name="SPEC.md" defaultOpen>
          {spec?.exists ? (
            <Markdown text={spec.markdown} className={MD} />
          ) : (
            <p className="text-[13px] text-muted-foreground">The spec is not written yet.</p>
          )}
        </Doc>
        <Doc title="Run report" name="RUN_REPORT.md">
          {report ? (
            <>
              {!report.written && (
                <p className="mb-2 text-[12px] text-muted-foreground">
                  Not written to the run folder yet: this is a live view of what is known so far.
                </p>
              )}
              <Markdown text={report.markdown} className={MD} />
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">Loading…</p>
          )}
        </Doc>
      </section>

      {out.artifacts.length > 0 && (
        <p className="text-[11.5px] text-muted-foreground">
          Run folder files: {out.artifacts.map((a) => a.name).join(", ")}
        </p>
      )}
    </div>
  );
}
