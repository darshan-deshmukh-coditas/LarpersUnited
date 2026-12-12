#!/usr/bin/env node
/**
 * The factory home screen: `npm run dashboard` (after `npm run build`), or `node dist/status/home.js
 * [--port 4317]`. A long-lived dashboard server bound to 127.0.0.1 that lists every run in the run
 * index, starts new runs, takes answers to the factory's questions and resumes stopped runs. No CLI
 * is needed once it is up: open http://127.0.0.1:4317.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { config, loadConfig, setConfig } from "../core/config.js";
import { autoAnswerSettings } from "./auto-answer.js";
import { DEFAULT_PORT, startDashboard, type DashboardServer } from "./server.js";

export async function startHome(argv: readonly string[] = []): Promise<DashboardServer> {
  setConfig(loadConfig());
  const settings = config().factory;
  const flag = argv.indexOf("--port");
  const port =
    flag >= 0 ? Number.parseInt(argv[flag + 1] ?? "", 10) : settings.dashboard.port || DEFAULT_PORT;
  return startDashboard({
    port: Number.isFinite(port) ? port : DEFAULT_PORT,
    team: settings.team,
    focusAt: settings.run.focusAt,
    freezeAt: settings.run.freezeAt,
    // Projects and task queues: the dispatcher starts the next queued task when a project is free.
    tasks: { log: (message) => process.stdout.write(`${message}\n`) },
    ...(settings.run.windowMinutes === undefined ? {} : { windowMinutes: settings.run.windowMinutes }),
    // Unattended runs: open questions take their default answer after humans.autoAnswerSeconds.
    autoAnswer: autoAnswerSettings(settings.humans),
  });
}

function isEntryScript(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryScript()) {
  try {
    const server = await startHome(process.argv.slice(2));
    process.stdout.write(`factory dashboard on http://127.0.0.1:${String(server.port)}\n`);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    process.stderr.write(
      code === "EADDRINUSE"
        ? "factory dashboard: the port is already in use (is the dashboard already running?)\n"
        : `factory dashboard: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
