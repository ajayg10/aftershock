import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { tool, type JsonObject, type JsonValue } from "@future-agi/omega-core";
import {
  findRepoRoot,
  type AppConfig,
  type FailureType,
  type TargetService
} from "@aftershock/shared";
import { generateBaselineReport, probeService, type BaselineReport } from "@aftershock/demo-app";
import type { ChaosEngine, ExperimentRecord } from "@aftershock/chaos-engine";
import type { SonarQubeClient, TirionWorker } from "@aftershock/integrations";
import {
  type TelemetryCollector,
  compareBaselineVsChaos,
  type BaselineVsChaosComparison,
  type ObservationPacket
} from "@aftershock/observability";

import { DEMO_APP_PATH, hasDemoAppPatch, rollbackDemoApp } from "./demo-app-git.js";

const execFileAsync = promisify(execFile);

const PLANNABLE_PAIRS: ReadonlyArray<{ targetService: TargetService; failureType: FailureType }> = [
  { targetService: "postgres", failureType: "db-unavailable" },
  { targetService: "api-gateway", failureType: "service-restart" },
  { targetService: "user-service", failureType: "service-restart" },
  { targetService: "order-service", failureType: "service-restart" },
  { targetService: "postgres", failureType: "service-restart" },
  { targetService: "api-gateway", failureType: "api-latency" },
  { targetService: "user-service", failureType: "api-latency" },
  { targetService: "order-service", failureType: "api-latency" },
  { targetService: "api-gateway", failureType: "network-jitter" },
  { targetService: "user-service", failureType: "network-jitter" },
  { targetService: "order-service", failureType: "network-jitter" },
  { targetService: "api-gateway", failureType: "resource-pressure" },
  { targetService: "user-service", failureType: "resource-pressure" },
  { targetService: "order-service", failureType: "resource-pressure" }
];

export interface MissionToolContext {
  readonly missionId: string;
  readonly missionDir: string;
  readonly config: AppConfig;
  readonly chaosEngine: ChaosEngine;
  readonly telemetry: TelemetryCollector;
  readonly tirion: TirionWorker;
  readonly sonar: SonarQubeClient;
  readonly missionStartedAtMs: number;
  readonly missionDurationMs: number;
  readonly appendLog: (event: string, data?: Record<string, unknown>) => void;
  /** Git working tree Tirion edits. Defaults to the repository root found from the cwd. */
  readonly repoRoot?: string;
}

export interface VerificationGateResult {
  readonly taskId: string;
  readonly testsPassed: boolean;
  readonly testsSummary: string;
  readonly sonarStatus: "OK" | "ERROR" | "WARN" | "NONE" | "SKIPPED_UNCONFIGURED";
  readonly sonarNewBugs: number;
  readonly sonarNewVulnerabilities: number;
  readonly beforeErrorRate: number;
  readonly afterErrorRate: number;
  readonly beforeP95LatencyMs: number;
  readonly afterP95LatencyMs: number;
  readonly beforeFailedRequests: number;
  readonly afterFailedRequests: number;
  readonly recoveryTimeMs: number | null;
  readonly verified: boolean;
  readonly rejectionReasons: readonly string[];
  readonly experimentId?: string;
  readonly fixApplied?: boolean;
  /**
   * What happened to the demo containers after a rejected patch was rolled back: "restored" when
   * demo:up rebuilt them from the restored source, "failed" when that rebuild failed (containers may
   * still run rejected code), "not_needed" when no patch had to be rolled back.
   */
  readonly restoreOutcome?: "restored" | "failed" | "not_needed";
}

function asJson(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

async function execNpmCommand(
  args: string[],
  cwd: string,
  timeoutMs = 180_000
): Promise<{ ok: boolean; output: string }> {
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  try {
    const { stdout, stderr } = await execFileAsync(npmBin, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      shell: process.platform === "win32"
    });
    return { ok: true, output: `${stdout}\n${stderr}`.slice(-4000) };
  } catch (error) {
    const errObj = error as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      output: `${errObj.stdout ?? ""}\n${errObj.stderr ?? ""}\n${errObj.message ?? ""}`.slice(-4000)
    };
  }
}

/**
 * Turns an incident id (`inc-exp-847e14f8`) into the id of its experiment (`exp-847e14f8`) by
 * removing one leading `inc-` when the rest starts with `exp-`. Every other value is returned
 * unchanged, so an id that is really unknown still fails later where the evidence is looked up.
 */
export function incidentIdToExperimentId(id: string): string {
  const prefix = "inc-";
  return id.startsWith(prefix) && id.slice(prefix.length).startsWith("exp-")
    ? id.slice(prefix.length)
    : id;
}

/** Minimum p95 latency reduction a replay must show when the original run had no errors. */
const MIN_P95_IMPROVEMENT_RATIO = 0.2;

/**
 * Compares the replayed chaos experiment with the original run. Returns the rejection reason, or
 * undefined when the replay shows a measured improvement: a lower error rate, or, when the original
 * run had no errors, a p95 latency at least 20 percent lower.
 */
export function replayRejectionReason(
  before: { readonly errorRate: number; readonly p95LatencyMs: number },
  after: { readonly errorRate: number; readonly p95LatencyMs: number }
): string | undefined {
  if (after.errorRate > before.errorRate) {
    return `Replay error rate worsened (${before.errorRate} -> ${after.errorRate})`;
  }
  if (before.errorRate > 0) {
    return after.errorRate < before.errorRate
      ? undefined
      : `Replay error rate did not improve (${before.errorRate} -> ${after.errorRate})`;
  }
  const improved =
    after.p95LatencyMs < before.p95LatencyMs &&
    after.p95LatencyMs <= before.p95LatencyMs * (1 - MIN_P95_IMPROVEMENT_RATIO);
  return improved
    ? undefined
    : `Replay p95 latency did not improve by at least 20% (${before.p95LatencyMs} ms -> ${after.p95LatencyMs} ms)`;
}

export function createChaosLabTools(ctx: MissionToolContext) {
  const repoRoot = ctx.repoRoot ?? findRepoRoot();
  const tasksDir = join(ctx.missionDir, "tasks");
  const incidentsDir = join(ctx.missionDir, "incidents");
  const verificationsDir = join(ctx.missionDir, "verifications");
  mkdirSync(tasksDir, { recursive: true });
  mkdirSync(incidentsDir, { recursive: true });
  mkdirSync(verificationsDir, { recursive: true });

  const checkMissionBudget = tool({
    name: "check_mission_budget",
    description: "Inspect mission elapsed time, remaining budget, and safety kill-switch state.",
    inputSchema: {},
    execute: () => {
      const elapsedMs = Date.now() - ctx.missionStartedAtMs;
      const remainingMs = Math.max(0, ctx.missionDurationMs - elapsedMs);
      return asJson({
        missionId: ctx.missionId,
        elapsedMs,
        remainingMs,
        killSwitchEngaged: ctx.chaosEngine.safetyGuard.isKillSwitchEngaged(),
        chaosArmed: ctx.config.CHAOS_ARMED,
        allowedEnvironment: ctx.config.CHAOS_ALLOWED_ENV
      });
    }
  });

  const reconcileEnvironmentSafety = tool({
    name: "reconcile_environment_safety",
    description:
      "Reconcile any leftover fault rules or paused containers and verify demo services are ready.",
    inputSchema: {},
    execute: async () => {
      const reconciled = await ctx.chaosEngine.reconcileOnBoot();
      const [gw, usr, ord] = await Promise.all([
        probeService("api-gateway", ctx.config.DEMO_GATEWAY_URL),
        probeService("user-service", ctx.config.DEMO_USER_SERVICE_URL),
        probeService("order-service", ctx.config.DEMO_ORDER_SERVICE_URL)
      ]);
      const allReady = gw.ready && usr.ready && ord.ready;
      ctx.appendLog("environment_reconciled", {
        allReady,
        reconciledIds: reconciled.reconciledIds
      });
      return asJson({
        allReady,
        reconciledIds: reconciled.reconciledIds,
        services: [gw, usr, ord]
      });
    }
  });

  const getServiceTopology = tool({
    name: "get_service_topology",
    description: "Get the isolated demo application service dependency graph and live health.",
    inputSchema: {},
    execute: async () => {
      const sample = await ctx.telemetry.sampleServices();
      return asJson({
        topology: {
          "api-gateway": ["user-service", "order-service"],
          "order-service": ["user-service", "postgres"],
          "user-service": ["postgres"],
          "chaos-proxy": ["user-service", "order-service", "postgres"]
        },
        liveSample: sample
      });
    }
  });

  const getBaselineMetrics = tool({
    name: "get_baseline_metrics",
    description: "Load or measure healthy pre-chaos baseline workload and service metrics.",
    inputSchema: {
      refresh: { type: "boolean", description: "Whether to run a fresh baseline check." }
    },
    execute: async (input: JsonObject) => {
      const baselineFile = join(ctx.config.RUNS_DIR, "baseline", "baseline-report.json");
      if (!input.refresh && existsSync(baselineFile)) {
        return asJson(JSON.parse(readFileSync(baselineFile, "utf8")) as BaselineReport);
      }
      const report = await generateBaselineReport({
        outDir: join(ctx.config.RUNS_DIR, "baseline"),
        iterations: 18
      });
      return asJson(report);
    }
  });

  const listPastExperiments = tool({
    name: "list_past_experiments",
    description: "List previously executed chaos experiments so the planner avoids redundant runs.",
    inputSchema: {},
    execute: () => {
      const fullHistory = ctx.chaosEngine.listHistory();
      const testedKeys = new Set(
        fullHistory.map((rec) => `${rec.plan.targetService}:${rec.plan.failureType}`)
      );
      const untestedPairs = PLANNABLE_PAIRS.filter(
        (pair) => !testedKeys.has(`${pair.targetService}:${pair.failureType}`)
      );
      const history = fullHistory.map((rec) => ({
        experimentId: rec.plan.experimentId,
        targetService: rec.plan.targetService,
        failureType: rec.plan.failureType,
        intensity: rec.plan.intensity,
        durationMs: rec.plan.durationMs,
        state: rec.state,
        startedAt: rec.startedAt
      }));
      return asJson({ count: history.length, experiments: history.slice(0, 25), untestedPairs });
    }
  });

  const executeChaosExperiment = tool({
    name: "execute_chaos_experiment",
    description:
      "Run a controlled chaos experiment against the isolated Docker environment, collect correlated telemetry while active, roll back, and measure recovery.",
    inputSchema: {
      targetService: {
        type: "string",
        enum: ["api-gateway", "user-service", "order-service", "postgres"]
      },
      failureType: {
        type: "string",
        enum: [
          "db-unavailable",
          "api-latency",
          "network-jitter",
          "service-restart",
          "resource-pressure"
        ]
      },
      intensity: {
        type: "number",
        description:
          "Fault strength; the unit depends on failureType. api-latency: added delay in milliseconds (0.5 means 0.5 ms, which is useless; use tens or hundreds of ms, at most 10000). " +
          "network-jitter: share of failed requests from 0 to 1 (1 is a total outage that no retry can fix; 0.2 to 0.5 is a partial fault). " +
          "resource-pressure: CPU percent, at most 80. Other failure types ignore it."
      },
      durationMs: { type: "integer" },
      hypothesis: { type: "string" }
    },
    execute: async (input: JsonObject) => {
      const targetService = String(input.targetService) as TargetService;
      const failureType = String(input.failureType) as FailureType;
      const intensity = Number(input.intensity ?? 1);
      const durationMs = Math.min(30_000, Math.max(1000, Number(input.durationMs ?? 8000)));
      const hypothesis = String(input.hypothesis ?? "Measure service resilience under fault");

      ctx.appendLog("experiment_starting", { targetService, failureType, intensity, durationMs });
      const { record } = await ctx.chaosEngine.startExperiment({
        targetService,
        failureType,
        intensity,
        durationMs,
        hypothesis
      });

      const expId = record.plan.experimentId;
      let observation: ObservationPacket;
      let finalRecord: ExperimentRecord;

      try {
        observation = await ctx.telemetry.observeExperiment({
          experiment: record,
          workloadIterations: 18,
          recoveryWaitMs: 500
        });
      } finally {
        finalRecord = record.dryRun
          ? record
          : await ctx.chaosEngine.stopExperiment(expId, "orchestrator_window_complete");
      }

      const recovery = await ctx.telemetry.waitForRecovery(15_000);
      const finalObservation: ObservationPacket = {
        ...observation,
        experimentState: finalRecord.state,
        autoRecovered: recovery.autoRecovered,
        recoveryTimeMs: recovery.recoveryTimeMs
      };
      writeFileSync(finalObservation.evidencePath, JSON.stringify(finalObservation, null, 2));

      ctx.appendLog("experiment_finished", {
        experimentId: expId,
        state: finalRecord.state,
        errorRate: finalObservation.workload.errorRate,
        recoveryTimeMs: finalObservation.recoveryTimeMs
      });

      return asJson({
        experiment: finalRecord,
        observation: finalObservation
      });
    }
  });

  const analyzeObservationEvidence = tool({
    name: "analyze_observation_evidence",
    description:
      "Compare an experiment observation packet against baseline metrics and save an evidence-backed incident diagnosis.",
    inputSchema: {
      experimentId: { type: "string" }
    },
    execute: (input: JsonObject) => {
      const expId = incidentIdToExperimentId(String(input.experimentId ?? ""));
      const exp = ctx.chaosEngine.getExperiment(expId);
      const obsPath = join(ctx.config.RUNS_DIR, "observations", `${expId}.json`);
      const baselinePath = join(ctx.config.RUNS_DIR, "baseline", "baseline-report.json");
      if (!exp || !existsSync(obsPath) || !existsSync(baselinePath)) {
        throw new Error(`Missing experiment, observation, or baseline evidence for '${expId}'`);
      }

      const observation = JSON.parse(readFileSync(obsPath, "utf8")) as ObservationPacket;
      const baseline = JSON.parse(readFileSync(baselinePath, "utf8")) as BaselineReport;
      const comparison: BaselineVsChaosComparison = compareBaselineVsChaos({
        baseline,
        experiment: exp,
        observation
      });

      const actionRequired = comparison.failedRequests > 0 || comparison.p95LatencyDeltaMs > 500;
      const severity =
        comparison.chaosErrorRate >= 0.4
          ? "critical"
          : comparison.chaosErrorRate >= 0.1
            ? "high"
            : actionRequired
              ? "medium"
              : "low";

      const incidentId = `inc-${expId}`;
      const diagnosis = {
        incidentId,
        experimentId: expId,
        severity,
        confidence: comparison.failedRequests > 0 ? 0.92 : 0.78,
        actionRequired,
        comparison,
        confirmedFindings: [
          comparison.answers.whatFailed,
          `Affected services: ${comparison.answers.affectedServices.join(", ") || "none"}`,
          `Auto-recovered: ${comparison.answers.autoRecovered} (${comparison.answers.recoveryTimeMs ?? "N/A"}ms)`
        ],
        hypotheses: actionRequired
          ? [
              `Single-attempt upstream HTTP calls and missing retry/circuit-breaker handling in order-service/api-gateway amplify transient ${exp.plan.failureType} faults.`
            ]
          : ["Existing timeouts and pooling absorbed the fault within acceptable error budgets."],
        targetFiles: [
          "packages/demo-app/src/order-service.ts",
          "packages/demo-app/src/api-gateway.ts",
          "packages/demo-app/src/service-kit.ts"
        ]
      };

      writeFileSync(join(incidentsDir, `${incidentId}.json`), JSON.stringify(diagnosis, null, 2));
      ctx.appendLog("incident_diagnosed", { incidentId, severity, actionRequired });
      return asJson(diagnosis);
    }
  });

  const invokeTirionRecovery = tool({
    name: "invoke_tirion_recovery",
    description:
      "Invoke the real Sonar Tirion coding agent CLI headlessly with incident evidence to implement a targeted resilience improvement and regression tests.",
    inputSchema: {
      incidentId: { type: "string" },
      experimentId: { type: "string" },
      recommendedFix: { type: "string" }
    },
    execute: async (input: JsonObject) => {
      const incidentId = String(input.incidentId ?? "");
      const experimentId = incidentIdToExperimentId(String(input.experimentId ?? ""));
      const recommendedFix = String(input.recommendedFix ?? "");
      const taskId = `task-${incidentId}`;
      const taskDir = join(tasksDir, taskId);

      // Evidence: the saved incident, else the saved observation of the experiment. Without either
      // Tirion would have nothing to work from, so do not start it.
      const incFile = join(incidentsDir, `${incidentId}.json`);
      const obsFile = join(ctx.config.RUNS_DIR, "observations", `${experimentId}.json`);
      let evidenceText: string | undefined;
      if (existsSync(incFile)) {
        evidenceText = readFileSync(incFile, "utf8");
      } else if (experimentId.length > 0 && existsSync(obsFile)) {
        evidenceText = readFileSync(obsFile, "utf8");
      }
      if (evidenceText === undefined) {
        const reason =
          `No evidence found for incident '${incidentId}' (expected ${incFile}) or ` +
          `experiment '${experimentId}' (expected ${obsFile}); Tirion was not started.`;
        ctx.appendLog("tirion_skipped_no_evidence", { taskId, incidentId, experimentId });
        return asJson({
          incidentId,
          experimentId,
          status: "unresolved",
          reason,
          filesChanged: []
        });
      }
      mkdirSync(taskDir, { recursive: true });
      writeFileSync(join(taskDir, "evidence.json"), evidenceText);

      const prompt = [
        `You are fixing a confirmed resilience issue uncovered by AFTERSHOCK Chaos Lab.`,
        `Incident ID: ${incidentId}, Experiment ID: ${experimentId}`,
        `Recommended improvement: ${recommendedFix}`,
        `Evidence packet path: ${join(taskDir, "evidence.json")}`,
        `Instructions:`,
        `1. Inspect packages/demo-app/src/order-service.ts, api-gateway.ts, and service-kit.ts.`,
        `2. Implement a clean, targeted resilience improvement (such as bounded retry with exponential backoff on transient 502/503/network errors, circuit breaker, or graceful fallback) without breaking baseline API contracts.`,
        `3. Add or update unit tests in packages/demo-app/src/__tests__/ covering the recovery behavior.`,
        `4. Run npm run build and npx vitest run packages/demo-app to verify your changes compile and pass. Do not run the full test suite: the verification gate runs it after you finish.`,
        `5. The verification gate replays the same fault and only accepts the patch if the error rate drops, or p95 latency drops by at least 20 percent when there were no errors.`
      ].join("\n");

      await rollbackDemoApp(repoRoot);

      ctx.appendLog("tirion_invoked", { taskId, incidentId });
      const result = await ctx.tirion.runTask({
        taskId,
        prompt,
        workspaceDir: repoRoot,
        mode: "build"
      });

      writeFileSync(join(taskDir, "tirion-result.json"), JSON.stringify(result, null, 2));
      writeFileSync(join(taskDir, "fix.patch"), result.gitDiff);

      ctx.appendLog("tirion_completed", {
        taskId,
        succeeded: result.succeeded,
        exitCode: result.exitCode,
        filesChanged: result.filesChanged
      });

      return asJson({
        incidentId,
        experimentId,
        ...result,
        status:
          result.succeeded && result.filesChanged.length > 0
            ? "ready_for_verification"
            : "unresolved"
      });
    }
  });

  /**
   * Discards a rejected patch and rebuilds the demo containers from the restored source, so the
   * running stack and dist never keep the rejected code. Never throws.
   */
  async function rollbackAndRestoreContainers(
    taskId: string,
    reason: string
  ): Promise<{ restored: boolean; output: string }> {
    await rollbackDemoApp(repoRoot);
    const upRes = await execNpmCommand(["run", "demo:up"], repoRoot, 180_000);
    ctx.appendLog("verification_rollback_restore", {
      taskId,
      reason,
      restored: upRes.ok,
      ...(upRes.ok ? {} : { output: upRes.output.slice(-600) })
    });
    return { restored: upRes.ok, output: upRes.output };
  }

  const runVerificationGate = tool({
    name: "run_verification_gate",
    description:
      "Independently verify a recovery attempt by running the build and test coverage, SonarQube Cloud analysis, rebuilding the demo container, and replaying the original chaos experiment. A rejected patch is rolled back and the demo containers are rebuilt from the restored source.",
    inputSchema: {
      taskId: { type: "string" },
      experimentId: { type: "string" }
    },
    execute: async (input: JsonObject) => {
      const taskId = String(input.taskId ?? "");
      const experimentId = incidentIdToExperimentId(String(input.experimentId ?? ""));
      const fixApplied = await hasDemoAppPatch(repoRoot);
      const state = { restoreAttempted: false };
      try {
        return await evaluateGate(taskId, experimentId, fixApplied, state);
      } catch (error) {
        if (fixApplied && !state.restoreAttempted) {
          state.restoreAttempted = true;
          await rollbackAndRestoreContainers(taskId, "gate_threw");
        }
        throw error;
      }
    }
  });

  async function evaluateGate(
    taskId: string,
    experimentId: string,
    fixApplied: boolean,
    state: { restoreAttempted: boolean }
  ): Promise<JsonValue> {
    const rejectionReasons: string[] = [];
    if (!fixApplied) {
      rejectionReasons.push("No patch applied: no changes or new files under packages/demo-app");
    }

    const origExp = ctx.chaosEngine.getExperiment(experimentId);
    const origObsPath = join(ctx.config.RUNS_DIR, "observations", `${experimentId}.json`);
    if (!origExp || !existsSync(origObsPath)) {
      throw new Error(`Original experiment '${experimentId}' evidence not found`);
    }
    const origObs = JSON.parse(readFileSync(origObsPath, "utf8")) as ObservationPacket;

    // 1. Build & regression tests. Coverage runs here so the SonarQube scan below reads fresh
    // coverage for the new code instead of old or missing reports.
    const buildRes = await execNpmCommand(["run", "build"], repoRoot);
    const testRes = buildRes.ok
      ? await execNpmCommand(["run", "test:coverage"], repoRoot, 360_000)
      : { ok: false, output: buildRes.output };
    if (!testRes.ok) {
      rejectionReasons.push("Regression tests or TypeScript build failed");
    }

    // 2. SonarQube Cloud scan & Quality Gate check (never mocked)
    let sonarStatus: VerificationGateResult["sonarStatus"] = "SKIPPED_UNCONFIGURED";
    let sonarNewBugs = 0;
    let sonarNewVulnerabilities = 0;

    if (ctx.sonar.isConfigured()) {
      try {
        await ctx.sonar.runScan(repoRoot);
        const qg = await ctx.sonar.getQualityGateReport();
        sonarStatus = qg.status;
        sonarNewBugs = qg.bugsCount;
        sonarNewVulnerabilities = qg.vulnerabilitiesCount;
        if (qg.status !== "OK") {
          rejectionReasons.push(`SonarQube Quality Gate status is ${qg.status}`);
        }
      } catch (error) {
        sonarStatus = "ERROR";
        rejectionReasons.push(
          `SonarQube analysis failed: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    } else {
      rejectionReasons.push(
        "SonarQube Cloud is not configured (SONAR_TOKEN / SONAR_ORGANIZATION missing)"
      );
    }

    // 3. Rebuild isolated demo stack and replay the exact original chaos experiment
    let afterErrorRate = origObs.workload.errorRate;
    let afterP95LatencyMs = origObs.workload.latencyMs.p95;
    let afterFailedRequests = origObs.workload.failureCount;
    let recoveryTimeMs = origObs.recoveryTimeMs;

    if (buildRes.ok) {
      const upRes = await execNpmCommand(["run", "demo:up"], repoRoot, 180_000);
      if (!upRes.ok) {
        rejectionReasons.push("Failed to rebuild isolated demo containers after patch");
      } else {
        const replayId = `${experimentId}-verify`;
        const { record } = await ctx.chaosEngine.startExperiment({
          experimentId: replayId,
          targetService: origExp.plan.targetService,
          failureType: origExp.plan.failureType,
          intensity: origExp.plan.intensity,
          durationMs: origExp.plan.durationMs,
          hypothesis: `Verification replay of ${experimentId}`
        });
        let replayObs: ObservationPacket;
        try {
          replayObs = await ctx.telemetry.observeExperiment({
            experiment: record,
            workloadIterations: 18,
            recoveryWaitMs: 500
          });
        } finally {
          if (!record.dryRun) {
            await ctx.chaosEngine.stopExperiment(replayId, "verification_replay_complete");
          }
        }
        const rec = await ctx.telemetry.waitForRecovery(15_000);
        afterErrorRate = replayObs.workload.errorRate;
        afterP95LatencyMs = replayObs.workload.latencyMs.p95;
        afterFailedRequests = replayObs.workload.failureCount;
        recoveryTimeMs = rec.recoveryTimeMs;

        const replayRejection = replayRejectionReason(
          {
            errorRate: origObs.workload.errorRate,
            p95LatencyMs: origObs.workload.latencyMs.p95
          },
          { errorRate: afterErrorRate, p95LatencyMs: afterP95LatencyMs }
        );
        if (replayRejection !== undefined) {
          rejectionReasons.push(replayRejection);
        }
      }
    }

    const verified =
      fixApplied && testRes.ok && sonarStatus === "OK" && rejectionReasons.length === 0;
    let restoreOutcome: NonNullable<VerificationGateResult["restoreOutcome"]> = "not_needed";
    if (fixApplied) {
      if (verified) {
        await execFileAsync("git", ["add", DEMO_APP_PATH], {
          cwd: repoRoot,
          timeout: 10_000,
          windowsHide: true
        }).catch(() => undefined);
      } else {
        // The containers may be running the rejected code: restore source, then dist and containers.
        state.restoreAttempted = true;
        const restore = await rollbackAndRestoreContainers(taskId, "patch_rejected");
        restoreOutcome = restore.restored ? "restored" : "failed";
        if (!restore.restored) {
          rejectionReasons.push(
            "Failed to restore demo containers after rolling back the rejected patch (demo:up failed); " +
              "containers may still run the rejected code"
          );
        }
      }
    }

    const result: VerificationGateResult = {
      taskId,
      testsPassed: testRes.ok,
      testsSummary: testRes.output.slice(-600),
      sonarStatus,
      sonarNewBugs,
      sonarNewVulnerabilities,
      beforeErrorRate: origObs.workload.errorRate,
      afterErrorRate,
      beforeP95LatencyMs: origObs.workload.latencyMs.p95,
      afterP95LatencyMs,
      beforeFailedRequests: origObs.workload.failureCount,
      afterFailedRequests,
      recoveryTimeMs,
      verified,
      rejectionReasons,
      experimentId,
      fixApplied,
      restoreOutcome
    };

    writeFileSync(join(verificationsDir, `${taskId}.json`), JSON.stringify(result, null, 2));
    ctx.appendLog("verification_completed", {
      taskId,
      verified,
      restoreOutcome,
      rejectionReasons
    });
    return asJson(result);
  }

  const writeMorningReport = tool({
    name: "write_morning_report",
    description:
      "Compile and save MORNING_REPORT.md and morning-report.json from real persisted mission evidence.",
    inputSchema: {
      executiveSummary: { type: "string" },
      unresolvedRisks: { type: "array", items: { type: "string" } }
    },
    execute: (input: JsonObject) => {
      const executiveSummary = String(
        input.executiveSummary ?? "Autonomous chaos mission completed."
      );
      const unresolvedRisks = Array.isArray(input.unresolvedRisks)
        ? input.unresolvedRisks.map(String)
        : [];

      const experiments = ctx.chaosEngine.listHistory();
      const reportJson = {
        missionId: ctx.missionId,
        generatedAt: new Date().toISOString(),
        executiveSummary,
        experimentsExecuted: experiments.length,
        experiments: experiments.map((e) => ({
          id: e.plan.experimentId,
          targetService: e.plan.targetService,
          failureType: e.plan.failureType,
          state: e.state,
          dryRun: e.dryRun,
          rollbackVerified: e.rollbackVerified
        })),
        unresolvedRisks,
        artifactsDir: ctx.missionDir
      };

      const mdLines = [
        `# AFTERSHOCK — Morning Report (${ctx.missionId})`,
        "",
        `**Tagline:** Break it safely. Understand why. Make it resilient.`,
        `- **Generated At:** ${reportJson.generatedAt}`,
        `- **Experiments Executed:** ${reportJson.experimentsExecuted}`,
        "",
        "## Executive Summary",
        "",
        executiveSummary,
        "",
        "## Experiments",
        "",
        "| Experiment ID | Target | Fault Type | State | Rollback Verified |",
        "|---|---|---|---|---|",
        ...reportJson.experiments.map(
          (e) =>
            `| ${e.id} | ${e.targetService} | ${e.failureType} | ${e.state} | ${e.rollbackVerified} |`
        ),
        "",
        "## Unresolved Risks",
        "",
        ...(unresolvedRisks.length > 0
          ? unresolvedRisks.map((r) => `- ${r}`)
          : ["- None reported"]),
        ""
      ];

      const mdPath = join(ctx.missionDir, "MORNING_REPORT.md");
      const jsonPath = join(ctx.missionDir, "morning-report.json");
      writeFileSync(jsonPath, JSON.stringify(reportJson, null, 2));
      writeFileSync(mdPath, mdLines.join("\n"));
      ctx.appendLog("morning_report_written", { mdPath, jsonPath });

      return asJson({
        missionId: ctx.missionId,
        markdownPath: mdPath,
        jsonPath,
        experimentsExecuted: reportJson.experimentsExecuted
      });
    }
  });

  return {
    checkMissionBudget,
    reconcileEnvironmentSafety,
    getServiceTopology,
    getBaselineMetrics,
    listPastExperiments,
    executeChaosExperiment,
    analyzeObservationEvidence,
    invokeTirionRecovery,
    runVerificationGate,
    writeMorningReport
  };
}
