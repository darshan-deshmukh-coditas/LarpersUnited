import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import type { CardOutput, FactoryEvent, RunDetail, RunOutput, RunSummary, Stage } from "./api";
import { eventLine } from "./Workspace";

const stage = (id: Stage["id"], n: number, status: Stage["status"], plain: string): Stage => ({
  id,
  n,
  label: id[0]?.toUpperCase() + id.slice(1),
  word: "build",
  plain,
  description: `What ${id} does, explained in a sentence.`,
  who: "code",
  weight: 9,
  status,
  events: status === "pending" ? 0 : 2,
});

const stages: Stage[] = [
  stage("preflight", 0, "done", "Checking the project and the AI models"),
  stage("spec", 1, "done", "Writing the specification"),
  stage("plan", 3, "done", "Planning the work"),
  stage("build", 4, "active", "Building the features"),
  stage("deploy", 9, "pending", "Deploying a preview"),
];

const run: RunSummary = {
  runId: "r1",
  target: "/repo",
  startedAt: "2026-12-11T10:00:00Z",
  title: "Risk filters",
  lifecycle: "waiting",
  station: "build",
  progress: 42,
  headline: "Building feature 3 of 4",
  openQuestions: 1,
  cards: { total: 4, committed: 1 },
};

const detail: RunDetail = {
  runId: "r1",
  target: "/repo",
  dir: "/repo/.factory/runs/r1",
  startedAt: "2026-12-11T10:00:00Z",
  title: "Risk filters",
  problem: "# Risk filters\n\nAdd a filter.",
  station: "build",
  completed: ["understand", "specify", "plan"],
  lifecycle: "waiting",
  canResume: false,
  activity: {
    state: "waiting",
    inFlight: 0,
    question: "C03 keeps failing lint. Skip it?",
    sinceSeconds: 40,
    lastActivitySeconds: 7,
  },
  headline: "Building feature 3 of 4",
  progress: 42,
  stage: "build",
  stages,
  clock: {
    startedAt: "2026-12-11T10:00:00Z",
    elapsedMinutes: 75,
    windowMinutes: 100,
    share: 0.75,
    phase: "focus",
    focusAt: 0.7,
    freezeAt: 0.9,
  },
  kpis: {
    cards: { queued: 1, building: 1, review: 0, committed: 1, parked: 1, paused: 0, total: 4 },
    criteria: { done: 1, total: 2 },
    tests: { passing: 14, total: 16, source: "integration" },
    commits: 3,
    calls: 4,
    tokens: 5300,
    r429: 1,
    costUsd: 0,
    fixLoops: 1,
    rollbacks: 0,
    stuckOn: "nothing",
  },
  criteria: [
    { id: "AC-1", text: "The items API accepts a risk filter.", done: true, reason: "", cards: ["C01"] },
    {
      id: "AC-2",
      text: "Active filters show as chips.",
      done: false,
      reason: "C02 is building",
      cards: ["C02"],
    },
  ],
  cards: [
    {
      id: "C02",
      title: "RTK endpoint for risk filters",
      kind: "build",
      status: "building",
      attempts: 2,
      model: "m2@p2",
      rung: 2,
      criteria: ["AC-2"],
      dependsOn: [],
      lastGate: { ts: "2026-12-11T10:10:00Z", gate: "lint", ok: false, headline: "2 errors" },
      calls: 1,
      tokens: 100,
      findings: { blocker: 0, major: 1, minor: 0 },
    },
    {
      id: "F01",
      title: "Fix chips",
      kind: "fix",
      status: "queued",
      attempts: 0,
      criteria: ["AC-2"],
      dependsOn: [],
      origin: { stage: "integration", ts: "2026-12-11T10:20:00Z", criteria: ["AC-2"] },
      calls: 0,
      tokens: 0,
      findings: { blocker: 0, major: 0, minor: 0 },
    },
  ],
  questions: [
    {
      id: "q-1",
      station: "build",
      reason: "ladder-exhausted",
      help: "A task failed after every retry and model switch.",
      text: "C03 keeps failing lint. Skip it?",
      askedAt: "2026-12-11T10:11:00Z",
      blocks: ["C04"],
      open: true,
    },
  ],
  rollbacks: [],
  fixes: [
    {
      cardId: "F01",
      title: "Fix chips",
      status: "queued",
      origin: { stage: "integration", ts: "2026-12-11T10:20:00Z", criteria: ["AC-2"] },
    },
  ],
  loops: [{ ts: "2026-12-11T10:20:00Z", round: 1, why: "integration failures" }],
  services: { potato: "stub", sunset: "off" },
  preview: { url: "http://127.0.0.1:5000", promoted: false, rolledBack: false },
  usage: {
    byModel: [
      {
        name: "m2@p2",
        provider: "p2",
        calls: 2,
        tokensIn: 3000,
        tokensOut: 500,
        minutes: 2,
        r429: 1,
        failures: 0,
        costUsd: 0,
        budgetLeft: 88,
      },
    ],
    byStation: [
      {
        name: "build",
        calls: 2,
        tokensIn: 3000,
        tokensOut: 500,
        minutes: 2,
        r429: 1,
        failures: 0,
        costUsd: 0,
      },
    ],
    byProvider: [
      { name: "p2", calls: 2, tokensIn: 3000, tokensOut: 500, minutes: 2, r429: 1, failures: 0, costUsd: 0 },
    ],
  },
  minutesPerStation: { build: 7 },
  testTrend: [{ ts: "2026-12-11T10:09:00Z", passing: 14, total: 16, source: "integration" }],
  notes: [],
  reportExists: false,
  logs: [],
};

const events: FactoryEvent[] = [
  {
    ts: "2026-12-11T10:10:00Z",
    runId: "r1",
    station: "build",
    cardId: "C02",
    type: "card.gate.fail",
    data: { gate: "lint" },
  },
  {
    ts: "2026-12-11T10:12:00Z",
    runId: "r1",
    station: "test",
    type: "integration.result",
    data: { passing: 14, total: 16 },
  },
];

const patchText = [
  "diff --git a/src/api/items.ts b/src/api/items.ts",
  "@@ -1,2 +1,3 @@",
  " export const a = 1;",
  "-export const b = 2;",
  "+export const b = 3;",
  "+export const c = 4;",
].join("\n");

const prCommit: CardOutput = {
  sha: "2bc33c28b43a9e96ac5d30e425c29e35c1d2d5b1",
  short: "2bc33c2",
  subject: "C02: filter items by name",
  at: "2026-12-11T10:30:00Z",
  files: [
    { path: "src/api/items.ts", added: 2, removed: 1 },
    { path: "src/ItemsPage.tsx", added: 10, removed: 0 },
  ],
  patch: patchText,
  truncated: false,
};

const runOutput: RunOutput = {
  branch: "factory/r1",
  exists: true,
  base: "main",
  merged: false,
  commits: [
    { sha: "aaa111bbb222", short: "aaa111b", subject: "C01: items route", at: prCommit.at, files: [] },
    {
      sha: prCommit.sha,
      short: prCommit.short,
      subject: prCommit.subject,
      at: prCommit.at,
      files: prCommit.files,
    },
  ],
  files: prCommit.files,
  artifacts: [{ name: "SPEC.md", path: "/x/SPEC.md", bytes: 10 }],
};

type Over = { detail?: Partial<RunDetail>; output?: RunOutput; cardOutput?: CardOutput };

function makeFetcher(runs: RunSummary[] = [run], over: Over = {}) {
  return vi.fn(async (url: string): Promise<unknown> => {
    if (url === "/api/runs") return runs;
    if (url.startsWith("/api/output")) return over.output ?? runOutput;
    if (url.startsWith("/api/commits/")) return prCommit;
    if (url === "/api/board")
      return { runs, cards: runs.length > 0 ? detail.cards.map((c) => ({ ...c, runId: "r1" })) : [] };
    if (url.startsWith("/api/run?")) return { ...detail, ...over.detail };
    if (url.startsWith("/api/events")) return url.includes("since=") ? [] : events;
    if (url === "/api/stages") return stages;
    if (url.startsWith("/api/report")) return { written: false, markdown: "# Run report" };
    if (url.startsWith("/api/spec")) return { exists: true, markdown: "# SPEC", criteria: detail.criteria };
    if (url.startsWith("/api/cards/C02")) {
      return {
        row: detail.cards[0],
        card: {
          id: "C02",
          title: "RTK endpoint for risk filters",
          kind: "build",
          criteria: ["AC-2"],
          layers: [],
          allowedFiles: ["src/api/items.ts"],
          targetSymbols: [],
          ruleIds: [],
          testCommand: "npm test",
          dependsOn: [],
          priority: 1,
          contextTier: "S",
        },
        attempts: [
          {
            attempt: 2,
            rung: 2,
            model: "m2@p2",
            gates: [{ ts: "x", gate: "lint", ok: false, headline: "2 errors" }],
            outcome: "running",
          },
        ],
        gates: [],
        events: [
          {
            ts: "2026-12-11T10:10:00Z",
            runId: "r1",
            station: "build",
            cardId: "C02",
            type: "card.gate.fail",
            data: { gate: "lint", headline: "lint: 2 errors" },
          },
        ],
        reviews: [
          {
            file: "review/C02.standards.json",
            reviewer: "standards",
            status: "failed",
            findings: [
              { severity: "major", message: "Use the shared baseApi.", file: "src/C02.ts", line: 4 },
            ],
            dropped: [],
          },
        ],
        envelopes: [],
        calls: [],
        notes: [],
        questions: [],
        ...(over.cardOutput ? { output: over.cardOutput } : {}),
      };
    }
    throw new Error(`unexpected url ${url}`);
  });
}

/** Radix tabs switch on mouse down, not click. */
const pickTab = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });

const openRun = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /Risk filters/ }));
};

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("dashboard: Multica-style workspace", () => {
  it("shows every run in the sidebar and their cards on one board, with live agents", async () => {
    render(<App fetcher={makeFetcher()} poster={vi.fn()} pollMs={60_000} />);
    const runsList = await screen.findByRole("list", { name: "Runs" });
    expect(within(runsList).getByText("Risk filters")).toBeTruthy();
    const build = await screen.findByRole("list", { name: "Build cards" });
    expect(within(build).getByText("RTK endpoint for risk filters")).toBeTruthy();
    expect(within(build).getByText("Working")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Todo cards" })).getByText("Fix chips")).toBeTruthy();
    expect(screen.getByText("1 agent working")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Inbox: 1" })).toBeTruthy();
  });

  it("opens a card in the side panel with its activity and reviews; Escape closes it", async () => {
    render(<App fetcher={makeFetcher()} poster={vi.fn()} pollMs={60_000} />);
    fireEvent.click(await screen.findByRole("button", { name: /C02 RTK endpoint/ }));
    const panel = await screen.findByRole("dialog", { name: "Card C02" });
    expect(await within(panel).findByText("Use the shared baseApi.")).toBeTruthy();
    expect(within(panel).getByText("lint: 2 errors")).toBeTruthy();
    expect(within(panel).getByText("src/api/items.ts")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Card C02" })).toBeNull());
  });

  it("shows a welcome screen with the pipeline explainer when there are no runs", async () => {
    render(<App fetcher={makeFetcher([])} poster={vi.fn()} pollMs={60_000} />);
    expect(await screen.findByText("Welcome to the factory")).toBeTruthy();
    expect(await screen.findByText("What spec does, explained in a sentence.")).toBeTruthy();
  });
});

describe("dashboard: a run", () => {
  it("opens a run with its numbers, then the Overview tab with progress, criteria and preview", async () => {
    render(<App fetcher={makeFetcher()} poster={vi.fn()} pollMs={60_000} />);
    await openRun();
    expect(await screen.findByText("Building feature 3 of 4")).toBeTruthy();
    expect(screen.getByText("42%")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open app/ }).getAttribute("href")).toBe("http://127.0.0.1:5000");
    expect(screen.getByText(/The factory has a question for you/)).toBeTruthy();
    pickTab("Overview");
    expect((await screen.findByTestId("headline")).textContent).toBe("Building feature 3 of 4");
    const criteria = screen.getByRole("list", { name: "Acceptance criteria" });
    expect(within(criteria).getByText("The items API accepts a risk filter.")).toBeTruthy();
    expect(localStorage.getItem("factory.tab")).toBe("overview");
  });

  it("the Details tab keeps the pipeline, KPIs, cards board, drawer and timeline", async () => {
    const fetcher = makeFetcher();
    render(<App fetcher={fetcher} poster={vi.fn()} pollMs={60_000} />);
    await openRun();
    await screen.findByText("Building feature 3 of 4");
    pickTab("Details");

    const pipeline = await screen.findByRole("region", { name: "Pipeline" });
    const build = pipeline.querySelector('[data-stage="build"]') as HTMLElement;
    expect(build.className).toContain("node-active");
    fireEvent.click(within(build).getByRole("button"));
    expect(within(pipeline).getByRole("note").textContent).toMatch(/What build does/);

    expect(screen.getByTestId("kpi-cards").textContent).toMatch(/1\/4/);
    expect(screen.getByTestId("kpi-criteria").textContent).toMatch(/1\/2/);

    fireEvent.click(screen.getByRole("tab", { name: "Cards" }));
    const building = screen.getByRole("list", { name: "Building cards" });
    fireEvent.click(within(building).getByRole("button"));
    const drawer = await screen.findByRole("dialog", { name: "Card C02" });
    expect(await within(drawer).findByText("Use the shared baseApi.")).toBeTruthy();
    expect(within(drawer).getByText(/Attempt 2/)).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    const list = await screen.findByRole("list", { name: "Events" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));

    // Only GETs go through the fetcher.
    for (const call of fetcher.mock.calls) expect(call[0]).toMatch(/^\/api\//);
  });
});

describe("dashboard: actions", () => {
  it("starts a run from the dialog (POST /api/runs) and validates empty input", async () => {
    const poster = vi.fn(async () => ({ runId: "r2" }));
    render(<App fetcher={makeFetcher()} poster={poster} pollMs={60_000} />);
    await screen.findByRole("list", { name: "Runs" });
    fireEvent.click(screen.getByRole("button", { name: "New run" }));
    const dialog = await screen.findByRole("dialog", { name: "Start a new run" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start the run" }));
    expect(within(dialog).getByRole("alert").textContent).toMatch(/folder/);
    expect(poster).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Project folder"), { target: { value: "C:/repo" } });
    fireEvent.change(within(dialog).getByLabelText("Problem statement"), {
      target: { value: "Add risk filters" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start the run" }));
    await waitFor(() =>
      expect(poster).toHaveBeenCalledWith("/api/runs", { target: "C:/repo", problem: "Add risk filters" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Start a new run" })).toBeNull());
    expect(screen.getByText(/Run r2 started/)).toBeTruthy();
  });

  it("keeps a very long prompt in a bounded, scrolling text box so Start stays reachable", async () => {
    render(<App fetcher={makeFetcher()} poster={vi.fn()} pollMs={60_000} />);
    await screen.findByRole("list", { name: "Runs" });
    fireEvent.click(screen.getByRole("button", { name: "New run" }));
    const dialog = await screen.findByRole("dialog", { name: "Start a new run" });
    const long = Array.from({ length: 600 }, (_, i) => `- requirement number ${String(i)}`).join("\n");
    const box = within(dialog).getByLabelText("Problem statement");
    fireEvent.change(box, { target: { value: long } });
    // The text box has a fixed height with its own scrollbar (it must not grow with its content), and the dialog
    // itself is capped at the viewport and scrolls, so the footer buttons never leave the screen.
    expect(box.className).toContain("field-sizing-fixed");
    expect(box.className).toContain("max-h-");
    expect(dialog.className).toContain("max-h-[90vh]");
    expect(within(dialog).getByText(`600 lines · ${String(long.length)} characters`)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Start the run" })).toBeTruthy();
  });

  it("answers a question from the Inbox (POST /api/runs/:id/answer)", async () => {
    const poster = vi.fn(async () => ({ questionId: "q-1", requeued: ["C04"] }));
    render(<App fetcher={makeFetcher()} poster={poster} pollMs={60_000} />);
    fireEvent.click(await screen.findByRole("button", { name: "Inbox: 1" }));
    const form = await screen.findByRole("form", { name: "Question q-1" });
    expect(within(form).getByText("C03 keeps failing lint. Skip it?")).toBeTruthy();
    expect(within(form).getByText("A task is stuck")).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Answer to q-1"), { target: { value: "Skip it" } });
    fireEvent.click(within(form).getByRole("button", { name: "Send answer" }));
    await waitFor(() =>
      expect(poster).toHaveBeenCalledWith("/api/runs/r1/answer", { questionId: "q-1", text: "Skip it" }),
    );
    expect(await screen.findByText(/your answer was sent/)).toBeTruthy();
  });
});

const liveRun = { ...run, lifecycle: "running" as const, openQuestions: 0 };
const withActivity = (activity: RunDetail["activity"], extra: Partial<RunDetail> = {}): Over => ({
  detail: { activity, lifecycle: "running", questions: [], ...extra },
});

describe("dashboard: the live status line", () => {
  it("working: agent, model and seconds, plus the last activity", async () => {
    const fetcher = makeFetcher(
      [liveRun],
      withActivity({
        state: "working",
        agent: "Planner",
        model: "openai/gpt-oss-120b@groq",
        inFlight: 1,
        sinceSeconds: 12,
        lastActivitySeconds: 3,
      }),
    );
    render(<App fetcher={fetcher} poster={vi.fn()} pollMs={60_000} />);
    await openRun();
    const line = await screen.findByRole("status", { name: "Run status" });
    expect(line.textContent).toMatch(/Working · Planner · gpt-oss-120b · 12 s/);
    expect(line.textContent).toMatch(/last activity 3 s ago/);
    expect(line.getAttribute("data-state")).toBe("working");
  });

  it("waiting: shows the question and opens the answer dialog", async () => {
    render(<App fetcher={makeFetcher()} poster={vi.fn()} pollMs={60_000} />);
    await openRun();
    const line = await screen.findByRole("status", { name: "Run status" });
    expect(line.textContent).toMatch(/Waiting for your answer: C03 keeps failing lint\. Skip it\?/);
    fireEvent.click(within(line).getByRole("button", { name: "Answer" }));
    expect(await screen.findByRole("dialog", { name: /question/i })).toBeTruthy();
  });

  it("stopped: gives the reason and a Resume button that resumes the run", async () => {
    const poster = vi.fn(async () => ({}));
    const fetcher = makeFetcher(
      [{ ...run, lifecycle: "stopped", openQuestions: 0 }],
      withActivity(
        { state: "stopped", inFlight: 0, reason: "plan rejected: AC-2 has no card." },
        { lifecycle: "stopped", canResume: true },
      ),
    );
    render(<App fetcher={fetcher} poster={poster} pollMs={60_000} />);
    await openRun();
    const line = await screen.findByRole("status", { name: "Run status" });
    expect(line.textContent).toMatch(/Stopped: plan rejected: AC-2 has no card\./);
    fireEvent.click(within(line).getByRole("button", { name: /Resume/ }));
    await waitFor(() => expect(poster).toHaveBeenCalledWith("/api/runs/r1/resume", {}));
  });

  it("done", async () => {
    const fetcher = makeFetcher(
      [{ ...run, lifecycle: "done", openQuestions: 0 }],
      withActivity({ state: "done", inFlight: 0 }, { lifecycle: "done" }),
    );
    render(<App fetcher={fetcher} poster={vi.fn()} pollMs={60_000} />);
    await openRun();
    expect((await screen.findByRole("status", { name: "Run status" })).textContent).toMatch(/^Done/);
  });
});

describe("dashboard: working only while the run's process is alive", () => {
  it("says the agent is working while the run is live", async () => {
    render(<App fetcher={makeFetcher()} poster={vi.fn()} pollMs={60_000} />);
    fireEvent.click(await screen.findByRole("button", { name: /C02 RTK endpoint/ }));
    const panel = await screen.findByRole("dialog", { name: "Card C02" });
    expect(await within(panel).findByText("Coder Agent is working")).toBeTruthy();
  });

  it("does not, on a run that stopped hours ago", async () => {
    const stopped = { ...run, lifecycle: "stopped" as const };
    render(<App fetcher={makeFetcher([stopped])} poster={vi.fn()} pollMs={60_000} />);
    fireEvent.click(await screen.findByRole("button", { name: /C02 RTK endpoint/ }));
    const panel = await screen.findByRole("dialog", { name: "Card C02" });
    expect(await within(panel).findByText("Run not running")).toBeTruthy();
    expect(within(panel).queryByText(/is working/)).toBeNull();
    expect(screen.queryByText("Working")).toBeNull();
  });
});

describe("dashboard: the output", () => {
  it("shows a committed card as a PR card with +/-, the files and a collapsible patch", async () => {
    render(<App fetcher={makeFetcher([run], { cardOutput: prCommit })} poster={vi.fn()} pollMs={60_000} />);
    fireEvent.click(await screen.findByRole("button", { name: /C02 RTK endpoint/ }));
    const panel = await screen.findByRole("dialog", { name: "Card C02" });
    const pr = await within(panel).findByTestId("pr-card");
    expect(within(pr).getByText("C02: filter items by name")).toBeTruthy();
    expect(within(pr).getByText("+12")).toBeTruthy();
    expect(within(pr).getAllByText("−1").length).toBeGreaterThan(0);
    expect(
      within(within(pr).getByRole("list", { name: "Files changed" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    expect(within(pr).queryByLabelText("Patch")).toBeNull();
    fireEvent.click(within(pr).getByRole("button", { name: "Show patch" }));
    expect((await within(pr).findByLabelText("Patch")).textContent).toContain("+export const c = 4;");
  });

  it("the Output tab shows the branch, whether it is merged, each commit's diff, SPEC and the report", async () => {
    const fetcher = makeFetcher();
    render(<App fetcher={fetcher} poster={vi.fn()} pollMs={60_000} />);
    await openRun();
    pickTab("Output");
    const tab = await screen.findByLabelText("Run output");
    expect(within(tab).getByText("factory/r1")).toBeTruthy();
    expect(within(tab).getByText("Not merged into main")).toBeTruthy();
    const commits = within(tab).getByRole("region", { name: "Commits" });
    const cards = within(commits).getAllByTestId("pr-card");
    expect(cards).toHaveLength(2);
    expect(within(cards[0] as HTMLElement).getByText("C02: filter items by name")).toBeTruthy();
    fireEvent.click(within(cards[0] as HTMLElement).getByRole("button", { name: "Show patch" }));
    expect((await within(cards[0] as HTMLElement).findByLabelText("Patch")).textContent).toContain(
      "-export const b = 2;",
    );
    expect(fetcher).toHaveBeenCalledWith("/api/commits/2bc33c28b43a9e96ac5d30e425c29e35c1d2d5b1?run=r1");
    expect(within(tab).getByText("SPEC.md")).toBeTruthy();
    expect(await within(tab).findByText("SPEC")).toBeTruthy();
    fireEvent.click(within(tab).getByText("RUN_REPORT.md"));
    await waitFor(() => expect(within(tab).getAllByText("Run report")).toHaveLength(2));
    expect(localStorage.getItem("factory.tab")).toBe("output");
  });

  it("says so when the branch is merged, and when there is no branch yet", async () => {
    const merged = { ...runOutput, merged: true, commits: [] };
    const { unmount } = render(
      <App fetcher={makeFetcher([run], { output: merged })} poster={vi.fn()} pollMs={60_000} />,
    );
    await openRun();
    pickTab("Output");
    expect(await screen.findByText("Merged into main")).toBeTruthy();
    unmount();
    cleanup();
    render(
      <App
        fetcher={makeFetcher([run], {
          output: { ...runOutput, exists: false, commits: [], files: [] },
        })}
        poster={vi.fn()}
        pollMs={60_000}
      />,
    );
    await openRun();
    pickTab("Output");
    expect(await screen.findByText("No branch yet")).toBeTruthy();
  });
});

describe("dashboard: plain sentences for every event (never raw JSON)", () => {
  const e = (type: string, data: unknown, station: FactoryEvent["station"] = "build"): FactoryEvent => ({
    ts: "2026-12-11T10:00:00Z",
    runId: "r1",
    station,
    type,
    data,
  });

  it("writes a sentence for fix.created and the other events seen in events.db", () => {
    expect(eventLine(e("fix.created", { cardId: "F-1", criteria: ["AC-4"], title: "x" }))).toBe(
      "created a fix card F-1 for AC-4",
    );
    expect(eventLine(e("run.resume", { completed: ["understand"] }))).toBe("resumed the run");
    expect(eventLine(e("station.end", { ok: false, ms: 5, note: "plan rejected" }, "plan"))).toBe(
      "stopped at planning: plan rejected",
    );
    expect(eventLine(e("line.loop", { round: 1, why: "integration: 4 failure(s)" }))).toBe(
      "went around again (round 1): integration: 4 failure(s)",
    );
    expect(eventLine(e("model.fallback", { from: "a@p", to: "b@q", reason: "timeout" }))).toBe(
      "switched from a to b (timeout)",
    );
    expect(eventLine(e("integration.result", { passing: 2, total: 6 }, "test"))).toBe(
      "ran the full test suite: 2 of 6 passing",
    );
  });

  it("falls back to the event name in words, never JSON", () => {
    const line = eventLine(e("something.brand_new", { cardId: "C1", nested: { a: 1 } }));
    expect(line).toBe("something brand new");
    expect(line).not.toMatch(/[{}"]/);
  });

  it("shows no braces anywhere in a card's activity, even for an unknown event", async () => {
    const fetcher = makeFetcher();
    const base = fetcher.getMockImplementation() as (url: string) => Promise<unknown>;
    const withFix = vi.fn(async (url: string) => {
      const out = await base(url);
      if (!url.startsWith("/api/cards/C02")) return out;
      const card = out as { events: FactoryEvent[] };
      return {
        ...card,
        events: [
          ...card.events,
          e("fix.created", { cardId: "F-1", criteria: ["AC-4"] }),
          e("model.start", { model: "a@p" }),
          e("mystery.event", { cardId: "C02", x: 1 }),
        ],
      };
    });
    render(<App fetcher={withFix} poster={vi.fn()} pollMs={60_000} />);
    fireEvent.click(await screen.findByRole("button", { name: /C02 RTK endpoint/ }));
    const panel = await screen.findByRole("dialog", { name: "Card C02" });
    expect(await within(panel).findByText("created a fix card F-1 for AC-4")).toBeTruthy();
    expect(within(panel).getByText("mystery event")).toBeTruthy();
    expect(panel.textContent).not.toMatch(/[{}]/);
  });
});
