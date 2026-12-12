// Run view, Report tab: RUN_REPORT.md and SPEC.md rendered as Markdown (safe renderer, no raw HTML).
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Markdown } from "../Markdown";
import { urls, type Fetcher, type ReportView, type RunDetail, type SpecView } from "../api";
import { useJson } from "./shared";

// Tailwind descendant styles so the shared Markdown renderer looks native outside `.legacy`.
const PROSE = [
  "text-sm leading-6",
  "[&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold first:[&_h2]:mt-0",
  "[&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:font-semibold [&_h4]:mt-3 [&_h4]:mb-1 [&_h4]:font-medium",
  "[&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs",
  "[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:bg-muted/50 [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs",
  "[&_.table-wrap]:my-3 [&_.table-wrap]:overflow-x-auto [&_table]:w-full [&_table]:text-xs",
  "[&_th]:border-b [&_th]:py-1.5 [&_th]:pr-3 [&_th]:text-left [&_th]:font-medium [&_th]:text-muted-foreground",
  "[&_td]:border-b [&_td]:py-1.5 [&_td]:pr-3 [&_td]:align-top",
].join(" ");

export function Report({ detail, fetcher }: { detail: RunDetail; fetcher: Fetcher }) {
  const { data: report, error: reportError } = useJson<ReportView>(fetcher, urls.report(detail.runId), [
    detail.reportExists,
    detail.lifecycle,
  ]);
  const { data: spec, error: specError } = useJson<SpecView>(fetcher, urls.spec(detail.runId), [
    detail.kpis.cards.committed,
  ]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-5">
      <Card>
        <CardHeader>
          <CardTitle>RUN_REPORT.md</CardTitle>
          <CardDescription>
            {report?.written
              ? "The final report the factory wrote."
              : "A live preview; the report is written at the end."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {reportError ? (
            <p className="text-muted-foreground">Could not load the report: {reportError}</p>
          ) : !report ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : report.markdown.trim() ? (
            <Markdown text={report.markdown} className={PROSE} />
          ) : (
            <p className="text-muted-foreground">Nothing to report yet.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>SPEC.md</CardTitle>
          <CardDescription>What the factory agreed to build.</CardDescription>
        </CardHeader>
        <CardContent>
          {specError ? (
            <p className="text-muted-foreground">Could not load the spec: {specError}</p>
          ) : !spec ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : spec.exists ? (
            <Markdown text={spec.markdown} className={PROSE} />
          ) : (
            <p className="text-muted-foreground">The spec is not written yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
