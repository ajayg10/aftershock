import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../packages/shared/dist/index.js";
import { generateBaselineReport } from "../packages/demo-app/dist/index.js";
import { ChaosEngine } from "../packages/chaos-engine/dist/index.js";
import {
  TelemetryCollector,
  compareBaselineVsChaos
} from "../packages/observability/dist/index.js";

const SCENARIOS = [
  {
    experimentId: "verify-db-unavailable",
    targetService: "postgres",
    failureType: "db-unavailable",
    intensity: 1,
    durationMs: 4000,
    hypothesis: "Database unavailability causes /ready and DB-backed endpoints to fail fast"
  },
  {
    experimentId: "verify-api-latency",
    targetService: "user-service",
    failureType: "api-latency",
    intensity: 500,
    durationMs: 5000,
    hypothesis: "500ms latency on user-service inflates gateway p95 latency"
  },
  {
    experimentId: "verify-network-jitter",
    targetService: "user-service",
    failureType: "network-jitter",
    intensity: 0.5,
    durationMs: 5000,
    hypothesis: "50% 503 network jitter propagates errors through order-service"
  },
  {
    experimentId: "verify-service-restart",
    targetService: "user-service",
    failureType: "service-restart",
    intensity: 1,
    durationMs: 8000,
    hypothesis: "Container restart causes transient outage followed by automated health recovery"
  },
  {
    experimentId: "verify-resource-pressure",
    targetService: "order-service",
    failureType: "resource-pressure",
    intensity: 50,
    durationMs: 4000,
    hypothesis: "Bounded 50% CPU/mem pressure remains inside cgroup limits without OOM"
  },
  {
    experimentId: "verify-sequential-chain",
    targetService: "api-gateway",
    failureType: "sequential-chain",
    intensity: 1,
    durationMs: 6000,
    hypothesis:
      "Sequential latency -> DB unavailable chain degrades traffic and rolls back cleanly",
    chainSteps: [
      {
        targetService: "user-service",
        failureType: "api-latency",
        intensity: 300,
        durationMs: 2000
      },
      { targetService: "postgres", failureType: "db-unavailable", intensity: 1, durationMs: 2000 }
    ]
  }
];

async function main() {
  const config = loadConfig({ env: { ...process.env, CHAOS_ARMED: "true" } });
  const outDir = join(config.RUNS_DIR, "sample-verification");
  mkdirSync(outDir, { recursive: true });

  const engine = new ChaosEngine(config);
  const telemetry = new TelemetryCollector(config);
  await engine.reconcileOnBoot();

  const baseline = await generateBaselineReport({
    outDir: join(config.RUNS_DIR, "baseline"),
    iterations: 18
  });

  const results = [];
  for (const scenario of SCENARIOS) {
    const { record } = await engine.startExperiment(scenario);
    let observation;
    let finalRecord;
    try {
      observation = await telemetry.observeExperiment({
        experiment: record,
        workloadIterations: 15,
        recoveryWaitMs: 500
      });
    } finally {
      finalRecord = await engine.stopExperiment(
        record.plan.experimentId,
        "all_6_verification_complete"
      );
    }
    const recovery = await telemetry.waitForRecovery(15_000);
    const updatedObs = {
      ...observation,
      experimentState: finalRecord.state,
      autoRecovered: recovery.autoRecovered,
      recoveryTimeMs: recovery.recoveryTimeMs
    };
    const comparison = compareBaselineVsChaos({
      baseline,
      experiment: finalRecord,
      observation: updatedObs
    });
    results.push({
      experimentId: finalRecord.plan.experimentId,
      failureType: finalRecord.plan.failureType,
      targetService: finalRecord.plan.targetService,
      state: finalRecord.state,
      rollbackVerified: finalRecord.rollbackVerified,
      errorRate: updatedObs.workload.errorRate,
      p95LatencyMs: updatedObs.workload.latencyMs.p95,
      autoRecovered: updatedObs.autoRecovered,
      recoveryTimeMs: updatedObs.recoveryTimeMs,
      dataIntegrityPreserved: updatedObs.dataIntegrity.ok,
      whatFailed: comparison.answers.whatFailed
    });
  }

  writeFileSync(
    join(outDir, "verification-summary.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), baseline, results }, null, 2)
  );

  const md = [
    "# AFTERSHOCK — All 6 Chaos Experiments Live Verification",
    "",
    `- **Generated At:** ${new Date().toISOString()}`,
    `- **Baseline:** errorRate=${(baseline.workload.errorRate * 100).toFixed(2)}%, p95=${baseline.workload.latencyMs.p95}ms`,
    "",
    "| Experiment | Fault Type | Target | Error Rate | p95 (ms) | Auto-Recovered | Recovery (ms) | Integrity OK |",
    "|---|---|---|---:|---:|---|---:|---|",
    ...results.map(
      (r) =>
        `| ${r.experimentId} | ${r.failureType} | ${r.targetService} | ${(r.errorRate * 100).toFixed(1)}% | ${r.p95LatencyMs} | ${r.autoRecovered} | ${r.recoveryTimeMs ?? "N/A"} | ${r.dataIntegrityPreserved} |`
    ),
    ""
  ].join("\n");

  writeFileSync(join(outDir, "VERIFICATION_REPORT.md"), md);
  console.log(JSON.stringify({ verifiedCount: results.length, results }, null, 2));

  if (results.some((r) => !r.rollbackVerified || !r.autoRecovered || !r.dataIntegrityPreserved)) {
    process.exitCode = 1;
  }
}

await main();
