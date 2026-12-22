import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@aftershock/shared";
import { ChaosEngine } from "@aftershock/chaos-engine";
import { generateBaselineReport, type BaselineReport } from "@aftershock/demo-app";
import { TelemetryCollector, compareBaselineVsChaos, type ObservationPacket } from "../index.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) {
    fn();
  }
});

describe("observability collector and baseline-vs-chaos comparison", () => {
  it("computes accurate baseline-vs-chaos answers from real observation data", () => {
    const baseline = {
      workload: {
        gatewayUrl: "http://127.0.0.1:4001",
        startedAt: "2026-12-20T16:00:00.000Z",
        endedAt: "2026-12-20T16:00:02.000Z",
        durationMs: 2000,
        totalRequests: 30,
        successCount: 30,
        failureCount: 0,
        errorRate: 0,
        statusCodes: { "200": 20, "201": 10 },
        latencyMs: { avg: 80, p50: 75, p95: 180, p99: 190, max: 195 },
        createdOrderIds: [],
        correlationIds: [],
        sampleFailures: []
      }
    } satisfies Pick<BaselineReport, "workload">;

    const observation: ObservationPacket = {
      experimentId: "exp-obs-1",
      collectedAt: "2026-12-20T16:05:05.000Z",
      windowStart: "2026-12-20T16:05:00.000Z",
      windowEnd: "2026-12-20T16:05:05.000Z",
      experimentState: "COMPLETED",
      samples: [],
      workload: {
        ...baseline.workload,
        successCount: 18,
        failureCount: 12,
        errorRate: 0.4,
        statusCodes: { "200": 12, "201": 6, "502": 12 },
        latencyMs: { avg: 220, p50: 150, p95: 620, p99: 900, max: 950 }
      },
      dataIntegrity: {
        ok: true,
        userCount: 6,
        orderCount: 15,
        orphanedOrders: 0,
        invalidAmounts: 0
      },
      recoveryTimeMs: 420,
      autoRecovered: true,
      correlatedLogs: [
        {
          service: "order-service",
          timestamp: "2026-12-20T16:05:01.000Z",
          level: "error",
          correlationId: "corr-1",
          statusCode: 502,
          msg: "user-service returned 503"
        }
      ],
      evidencePath: "/tmp/exp-obs-1.json"
    };

    const comparison = compareBaselineVsChaos({
      baseline,
      experiment: {
        plan: {
          experimentId: "exp-obs-1",
          targetService: "user-service",
          failureType: "network-jitter",
          intensity: 0.5,
          durationMs: 5000,
          hypothesis: "Jitter on user-service causes 502s in order-service",
          safetyLimits: { maxDurationMs: 120_000, cooldownMs: 15_000 },
          rollbackAction: "reset proxy"
        },
        state: "COMPLETED",
        dryRun: false,
        startedAt: "2026-12-20T16:05:00.000Z",
        endedAt: "2026-12-20T16:05:05.000Z",
        rollbackVerified: true,
        events: []
      },
      observation
    });

    expect(comparison.errorRateDelta).toBe(0.4);
    expect(comparison.p95LatencyDeltaMs).toBe(440);
    expect(comparison.answers.affectedServices).toContain("user-service");
    expect(comparison.answers.affectedServices).toContain("order-service");
    expect(comparison.answers.autoRecovered).toBe(true);
    expect(comparison.answers.dataIntegrityPreserved).toBe(true);
    expect(comparison.answers.whatFailed).toContain("12/30 requests failed");
  });

  it("collects real correlated telemetry and logs during a live Docker network-jitter experiment", async () => {
    const cfg = loadConfig();
    let up = false;
    try {
      const r = await fetch(`${cfg.DEMO_GATEWAY_URL}/ready`, { signal: AbortSignal.timeout(1000) });
      up = r.ok;
    } catch {
      up = false;
    }
    if (!up) return;

    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-obs-live-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const armedCfg = loadConfig({
      env: { ...process.env, RUNS_DIR: runsDir, CHAOS_ARMED: "true" }
    });
    const engine = new ChaosEngine(armedCfg);
    const collector = new TelemetryCollector(armedCfg);
    const baseline = await generateBaselineReport({
      outDir: join(runsDir, "baseline"),
      iterations: 12
    });

    const { record } = await engine.startExperiment({
      experimentId: "obs-live-jitter-1",
      targetService: "user-service",
      failureType: "network-jitter",
      intensity: 0.6,
      durationMs: 15_000,
      hypothesis: "503 jitter on user-service causes gateway & order failures"
    });

    // Collect telemetry while chaos is active, then stop/rollback and measure recovery
    const windowStart = new Date().toISOString();
    const packetDuring = await collector.observeExperiment({
      experiment: record,
      workloadIterations: 15,
      recoveryWaitMs: 500
    });
    // Read the proxy's own counters before stopping: stopping removes the rule and its count.
    const proxyRules = await engine.proxyAdapter.listRules();
    const stopped = await engine.stopExperiment("obs-live-jitter-1");
    const recovery = await collector.waitForRecovery(10_000);
    const finalPacket: ObservationPacket = {
      ...packetDuring,
      windowStart,
      experimentState: stopped.state,
      autoRecovered: recovery.autoRecovered,
      recoveryTimeMs: recovery.recoveryTimeMs
    };

    const comparison = compareBaselineVsChaos({
      baseline,
      experiment: stopped,
      observation: finalPacket
    });

    expect(existsSync(packetDuring.evidencePath)).toBe(true);
    const saved = JSON.parse(readFileSync(packetDuring.evidencePath, "utf8")) as ObservationPacket;
    expect(saved.workload.totalRequests).toBe(15);

    // Proof the fault was really injected and hit live traffic: the chaos proxy holds an active
    // error rule for user-service and counted faulted requests under it. This must hold whether or
    // not the system masks the fault, so a run without injection can never pass.
    const jitterRule = proxyRules.find((r) => r.target === "user-service" && r.kind === "error");
    expect(jitterRule, "chaos proxy has no active jitter rule for user-service").toBeDefined();
    expect(
      jitterRule?.injectedCount,
      "chaos proxy reports no injection count: rebuild the demo stack with npm run demo:up"
    ).toBeDefined();
    expect(jitterRule?.injectedCount ?? 0).toBeGreaterThan(0);

    if (comparison.failedRequests > 0) {
      // Fault visible to users: failures are reported and attributed to the faulted service.
      expect(comparison.answers.affectedServices).toContain("user-service");
    } else {
      // Fault absorbed (for example by retries): every request still succeeded.
      expect(finalPacket.workload.successCount).toBe(finalPacket.workload.totalRequests);
    }
    expect(comparison.answers.autoRecovered).toBe(true);
    expect(comparison.answers.dataIntegrityPreserved).toBe(true);
  }, 30_000);
});
