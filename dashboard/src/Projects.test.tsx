import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AddTaskInline, sameTarget } from "./AddTaskInline";
import { TaskList, type Project, type Task } from "./Projects";

afterEach(cleanup);

const task = (over: Partial<Task>): Task => ({
  id: "t1",
  projectId: "p1",
  title: "Add dark mode",
  text: "Add dark mode",
  status: "queued",
  createdAt: "2026-12-12T10:00:00Z",
  updatedAt: "2026-12-12T10:00:00Z",
  ...over,
});

describe("TaskList", () => {
  it("renders status, run link, branch, PR link, error and Cancel only for queued tasks", () => {
    const onOpenRun = vi.fn();
    const onCancel = vi.fn();
    render(
      <TaskList
        now={new Date("2026-12-12T10:05:00Z")}
        onOpenRun={onOpenRun}
        onCancel={onCancel}
        tasks={[
          task({ id: "t1", title: "Queued one" }),
          task({
            id: "t2",
            title: "Built one",
            status: "done",
            runId: "r9",
            branch: "factory/r9",
            prUrl: "https://github.com/o/r/pull/3",
            createdAt: "2026-12-12T09:00:00Z",
          }),
          task({
            id: "t3",
            title: "Broken one",
            status: "failed",
            error: "lint failed",
            createdAt: "2026-12-12T08:00:00Z",
          }),
        ]}
      />,
    );
    const queued = screen.getByRole("listitem", { name: "Task Queued one" });
    expect(queued.textContent).toMatch(/Queued/);
    expect(queued.textContent).toMatch(/5m ago/);
    fireEvent.click(within(queued).getByRole("button", { name: "Cancel Queued one" }));
    expect(onCancel).toHaveBeenCalledWith("t1");

    const done = screen.getByRole("listitem", { name: "Task Built one" });
    expect(within(done).queryByRole("button", { name: /Cancel/ })).toBeNull();
    expect(done.textContent).toMatch(/factory\/r9/);
    expect(
      within(done)
        .getByRole("link", { name: /Pull request/ })
        .getAttribute("href"),
    ).toBe("https://github.com/o/r/pull/3");
    fireEvent.click(within(done).getByRole("button", { name: "Open run r9" }));
    expect(onOpenRun).toHaveBeenCalledWith("r9");

    expect(screen.getByRole("listitem", { name: "Task Broken one" }).textContent).toMatch(/lint failed/);
  });

  it("shows an empty state", () => {
    render(<TaskList tasks={[]} onOpenRun={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText("No tasks yet")).toBeTruthy();
  });
});

describe("AddTaskInline", () => {
  it("matches targets across slash style and case", () => {
    expect(sameTarget("C:\\work\\app\\", "c:/work/app")).toBe(true);
  });

  it("creates the project from the run's target when none exists, then posts the task", async () => {
    const project: Project = {
      id: "p1",
      name: "app",
      target: "/work/app",
      defaultBranch: "main",
      createdAt: "x",
      queued: 0,
      running: 0,
      done: 0,
    };
    const poster = vi.fn(async (url: string) => (url === "/api/projects" ? project : task({})));
    const fetcher = vi.fn(async () => [
      task({ id: "t7", title: "Fix footer", runId: "r1", status: "merged-into-run" }),
    ]);
    render(
      <AddTaskInline
        runId="r1"
        target="/work/app"
        live
        projects={[]}
        fetcher={fetcher}
        poster={poster}
        pollMs={60_000}
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Add task to this run" }), {
      target: { value: "Fix footer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add task" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/running run will pick it up/);
    expect(poster).toHaveBeenNthCalledWith(1, "/api/projects", { source: "/work/app" });
    expect(poster).toHaveBeenNthCalledWith(2, "/api/projects/p1/tasks", { text: "Fix footer" });
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Added tasks" }).textContent).toMatch(/Fix footer/),
    );
  });
});
