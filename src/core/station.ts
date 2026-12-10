/**
 * The station interface (M01, plans README "Shared types").
 *
 * A station is a function that reads files and writes files and events. Nothing passes
 * through chat: the next station reads what this one wrote in the run folder.
 */
import type { EventLog } from "../status/events.js";
import type { Config } from "./config.js";
import type { RunStore } from "./run-store.js";
import type { StationName } from "./schemas.js";

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export interface RunContext {
  store: RunStore;
  events: EventLog;
  config: Config;
  clock: Clock;
}

export interface StationResult {
  ok: boolean;
  /** Jump to this station next instead of the following one (e.g. back to `build` for fix cards). */
  next?: StationName;
  /** One line for the log and the event. */
  note?: string;
}

export interface Station {
  name: StationName;
  run(ctx: RunContext): Promise<StationResult>;
}
