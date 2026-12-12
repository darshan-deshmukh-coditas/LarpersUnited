import { STATION_NAMES, type StationName } from "../core/schemas.js";
/**
 * The production wiring of the line (M14.09): M02 router, M03 build loop, M07 agents, M08 tests,
 * M10 context packer, M11 reviewers, M12 release and M13 status. `factory run` and
 * `factory resume` use it; tests build their own `LineDeps`.
 */
import { createFixer, registerReplanHook, type Fixer } from "../agents/fixer.js";
import { createAcceptanceStation } from "../agents/reviewers/acceptance.js";
import { installReviewer } from "../agents/reviewers/review-card.js";
import { installPacker } from "../context/index.js";
import { createPlanStation } from "../agents/plan.js";
import { repoSummary, repoView } from "../agents/repo-view.js";
import { createSpecStation } from "../agents/spec.js";
import { createTestAuthorStation } from "../agents/test-author/station.js";
import type { Config } from "../core/config.js";
import type { RunStore } from "../core/run-store.js";
import { resolveServices, type PotatoMode } from "../core/services.js";
import type { Station, StationResult } from "../core/station.js";
import { startLoginStub, type LoginStub } from "../harness/login-target.js";
import { gates } from "../gates/index.js";
import { UiVerdictCache } from "../agents/reviewers/ui.js";
import { defaultLogin } from "./login.js";
import { criteriaOf, uiReview } from "./ui-review.js";
import {
  createDeployStation,
  createMergeGate,
  createWatchStation,
  type PotatoStubSettings,
} from "../release/index.js";
import { Budgets } from "../router/budgets.js";
import { addClaudeTestModels } from "../router/claude-cli.js";
import { loadModels, type ModelRegistry } from "../router/models.js";
import { OPENCODE_CONFIG_ENV, openCodeConfig } from "../router/opencode-config.js";
import { packsForTarget } from "../rules/target-packs.js";
import { configureModelRetry } from "../router/retry.js";
import { Router } from "../router/router.js";
import { UsageLog } from "../router/usage.js";
import type { EventLog } from "../status/events.js";
import { writeRunReport } from "../status/run-report.js";
import { attemptShare } from "./ceilings.js";
import { runCard } from "./card-loop.js";
import { readBaseline } from "./line-baseline.js";
import { createIntegrationStation } from "./integration.js";
import { CODER_POOL } from "./ladder.js";
import { createPreflightStation } from "./preflight.js";
import { buildStationList, type LineStation } from "./stations.js";
import { createChangePlanner } from "./changes.js";

/** Provider keys for the OpenCode coder. OpenCode reads z.ai's key as `ZHIPU_API_KEY`. */
export function openCodeEnv(
  env: Config["env"],
  registry?: ModelRegistry,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...(env as Record<string, string | undefined>) };
  // The coder is an agent with a shell. OpenAI is paid and is never in the coder pool: keep its key away from it.
  delete out["OPENAI_API_KEY"];
  // Pushing and PRs are the factory's job (src/github/publish.ts), never the coder's.
  delete out["GITHUB_TOKEN"];
  delete out["GH_TOKEN"];
  if (out["ZHIPU_API_KEY"] === undefined && out["ZAI_API_KEY"] !== undefined)
    out["ZHIPU_API_KEY"] = out["ZAI_API_KEY"];
  // OpenCode only knows its own Zen provider: declare the keyed NVIDIA/Groq/z.ai coder models inline.
  const config = registry === undefined ? undefined : openCodeConfig(registry, out);
  if (config !== undefined) out[OPENCODE_CONFIG_ENV] = config;
  return out;
}

export function makeRouter(store: RunStore, events: EventLog, config: Config): Router {
  const registry = loadModels();
  if (config.env.FACTORY_TEST_CLAUDE === "1") addClaudeTestModels(registry);
  const budgets = new Budgets(new Map([...registry.providers].map(([name, p]) => [name, p])));
  // One flaky model must not end the run: transient model errors are retried (models.retry).
  configureModelRetry({
    ...config.factory.models.retry,
    onRetry: (e) =>
      events.append({
        runId: store.runId,
        station: (STATION_NAMES as readonly string[]).includes(e.station ?? "")
          ? (e.station as StationName)
          : "build",
        type: "model.retry",
        data: e,
      }),
  });
  return new Router({
    registry,
    budgets,
    log: new UsageLog(store, events),
    env: config.env,
    timeoutMs: config.factory.models.callTimeoutSeconds * 1000,
  });
}

/**
 * M05's Potato stub for the preview. When `services.potato` is `stub`, M12's `previewEnv` needs
 * `potatoStub` settings or deploy stops on a question; the stub starts on first use (deploy, or a
 * watch rollback on resume) and is shared until `stop`. Other modes start nothing.
 */
export interface PreviewPotato {
  /** The `potatoStub` dep for M12's deploy and watch (empty unless Potato is `stub`). */
  deps(): Promise<{ potatoStub?: PotatoStubSettings }>;
  stop(): Promise<void>;
}

export function previewPotato(
  mode: PotatoMode,
  appUrl: string,
  start: (appUrl: string) => Promise<LoginStub> = startLoginStub,
): PreviewPotato {
  let running: Promise<LoginStub> | undefined;
  return {
    async deps() {
      if (mode !== "stub") return {};
      running ??= start(appUrl);
      let stub: LoginStub;
      try {
        stub = await running;
      } catch (error) {
        running = undefined;
        throw error;
      }
      return {
        potatoStub: {
          baseUrl: stub.env.POTATO_BASE_URL,
          clientId: stub.env.POTATO_CLIENT_ID,
          clientSecret: stub.env.POTATO_CLIENT_SECRET,
          redirectUri: stub.env.POTATO_REDIRECT_URI,
        },
      };
    },
    async stop() {
      const was = running;
      running = undefined;
      const stub = await was?.catch(() => undefined);
      await stub?.stub.stop();
    },
  };
}

/**
 * Run `teardown` when the line ends: a station fails or throws (the pipeline stops there), or the
 * last station finishes without looping back. A loop back to `build` keeps things running.
 */
export function withTeardown(stations: LineStation[], teardown: () => Promise<void>): LineStation[] {
  const last = stations.at(-1);
  const quietly = () => teardown().catch(() => undefined);
  return stations.map((station) => ({
    ...station,
    async run(ctx): Promise<StationResult> {
      let result: StationResult;
      try {
        result = await station.run(ctx);
      } catch (error) {
        await quietly();
        throw error;
      }
      if (!result.ok || (station === last && result.next === undefined)) await quietly();
      return result;
    },
  }));
}

/** The real station list for one run. */
export function defaultLine(store: RunStore, events: EventLog, config: Config): LineStation[] {
  const cfg = config.factory;
  let router: Router | undefined;
  const getRouter = () => (router ??= makeRouter(store, events, config));
  const lazy = <T extends Station>(make: () => T, name: T["name"]): Station => {
    let made: T | undefined;
    return { name, run: (ctx) => (made ??= make()).run(ctx) };
  };
  // The fixer gets the repo map so fix cards name files that exist (run 3's F-1 cards named src/routes/items.*).
  const fixer = () =>
    createFixer({
      router: getRouter(),
      store,
      budgetTokens: cfg.card.maxTokens,
      view: repoView(store.target),
    });
  const services = resolveServices(config);
  const uiCache = new UiVerdictCache();
  const fixerDep: Pick<Fixer, "fromFailures"> = { fromFailures: (f, s) => fixer().fromFailures(f, s) };
  const coderModels = () => (getRouter().registry.pools.get(CODER_POOL) ?? []).map((m) => m.ref);
  // M10: the packer builds each coder prompt (map, rules, Sunset docs, failure note).
  // Codisoc's backend/frontend conventions are asked of a Codisoc app only (see target-packs.ts).
  const packs = packsForTarget(store.target);
  installPacker({ runDir: store.dir, services: { sunset: services.sunset, potato: services.potato }, packs });
  // M07: rung 4 of the ladder re-plans (split or widen) instead of the stub that always parks.
  registerReplanHook({
    fromFailures: (f, s) => fixer().fromFailures(f, s),
    replan: (c, n) => fixer().replan(c, n),
  });
  // M05: the stub the preview logs in against when Potato is `stub` (M12 `previewEnv`).
  const potato = previewPotato(services.potato, `http://localhost:${String(cfg.release.previewPort)}`);
  const stations = buildStationList(cfg, {
    preflight: createPreflightStation({ router: getRouter }),
    spec: lazy(() => createSpecStation({ router: getRouter(), repoSummary }), "specify"),
    sealedTests: lazy(() => createTestAuthorStation({ router: getRouter() }), "test"),
    plan: lazy(() => createPlanStation({ router: getRouter() }), "plan"),
    runCard: (card) =>
      runCard(
        {
          store,
          events,
          usage: new UsageLog(store, events),
          router: getRouter(),
          baseline: readBaseline(store),
          sunset: services.sunset,
          limits: cfg.card,
          // Per-rung time share: a slow attempt ends and the ladder moves up (ceilings.ts).
          sessionTimeoutMs: attemptShare(cfg.card).minutes * 60_000,
          // The 4-minute default stall cap clipped every session of the slow event model (~12-15 tokens/s):
          // a card gets its whole per-attempt share before it counts as stalled.
          stallMs: Math.max(4, attemptShare(cfg.card).minutes) * 60_000,
          // `.env` is parsed into config.env, not process.env: hand the keys to the OpenCode child.
          opencode: { env: openCodeEnv(config.env, getRouter().registry) },
        },
        card,
      ),
    integration: {
      run: (ctx) => createIntegrationStation({ fixer: fixer(), login: defaultLogin }).run(ctx),
    },
    acceptance: {
      name: "review",
      run: (ctx) =>
        createAcceptanceStation({ router: getRouter(), fixer: fixerDep, coderModel: coderModels() }).run(ctx),
    },
    // Every check the build loop ran on each card (recorded when a card lands), plus the two stations.
    mergeGate: createMergeGate({
      required: [...gates.names({ sunset: services.sunset }), "integration", "acceptance"],
    }),
    deploy: {
      name: "deploy",
      run: async (ctx) => createDeployStation({ fixer: fixerDep, ...(await potato.deps()) }).run(ctx),
    },
    // Watch rolls back through the preview too, so it needs the same stub settings.
    watch: {
      name: "watch",
      run: async (ctx) =>
        createWatchStation({ fixer: fixerDep, router: getRouter(), ...(await potato.deps()) }).run(ctx),
    },
    fixer: fixerDep,
    // Change requests added while the run goes: new criteria in SPEC.md and `CR<n>-` cards (changes.ts).
    planChange: (ctx, change) => createChangePlanner({ router: getRouter() })(ctx, change),
    report: (s) => writeRunReport(s, new Date(), { team: cfg.team }),
    // M11: card review on a family other than the coder's; `ui` adds the UI reviewer (cut-2).
    installReviewers: ({ ui }) => {
      const criteria = criteriaOf(store);
      installReviewer({
        router: getRouter(),
        store,
        events,
        criteria,
        packs,
        services: { potato: services.potato, sunset: services.sunset },
        config: { ui: { enabled: ui } },
        // The UI reviewer's screenshots come from the card's worktree (cut-2: skipped when ui is off).
        ...(ui
          ? uiReview({
              store,
              events,
              router: getRouter(),
              sunset: services.sunset,
              criteria,
              cache: uiCache,
            })
          : {}),
      });
    },
  });
  return withTeardown(stations, () => potato.stop());
}
