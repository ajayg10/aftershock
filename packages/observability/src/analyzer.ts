import type { TargetService } from "@aftershock/shared";
import type { BaselineReport } from "@aftershock/demo-app";
import type { ExperimentRecord } from "@aftershock/chaos-engine";
import type { ObservationPacket } from "./collector.js";

export interface BaselineVsChaosComparison {
  readonly experimentId: string;
  readonly targetService: TargetService;
  readonly failureType: string;
  readonly baselineErrorRate: number;
  readonly chaosErrorRate: number;
  readonly errorRateDelta: number;
  readonly baselineP95LatencyMs: number;
  readonly chaosP95LatencyMs: number;
  readonly p95LatencyDeltaMs: number;
  readonly baselineAvgLatencyMs: number;
  readonly chaosAvgLatencyMs: number;
  readonly failedRequests: number;
  readonly totalRequests: number;
  readonly statusCodes: Record<string, number>;
  readonly answers: {
    readonly whatFailed: string;
    readonly affectedServices: readonly TargetService[];
    readonly failureDurationMs: number;
    readonly autoRecovered: boolean;
    readonly recoveryTimeMs: number | null;
    readonly dataIntegrityPreserved: boolean;
    readonly supportingEvidence: readonly string[];
  };
}

export function compareBaselineVsChaos(options: {
  baseline: Pick<BaselineReport, "workload">;
  experiment: ExperimentRecord;
  observation: ObservationPacket;
}): BaselineVsChaosComparison {
  const { baseline, experiment, observation } = options;

  const baseErr = baseline.workload.errorRate;
  const chaosErr = observation.workload.errorRate;
  const baseP95 = baseline.workload.latencyMs.p95;
  const chaosP95 = observation.workload.latencyMs.p95;

  const affected = new Set<TargetService>();
  if (observation.workload.failureCount > 0 || chaosP95 > baseP95 * 1.5) {
    affected.add("api-gateway");
    affected.add(experiment.plan.targetService);
  }
  for (const sample of observation.samples) {
    for (const svc of sample.services) {
      if (!svc.healthy || !svc.ready || svc.errorCount > 0 || svc.dependencyErrors > 0) {
        affected.add(svc.service);
      }
    }
  }
  for (const log of observation.correlatedLogs) {
    if (log.level === "error" || (log.statusCode !== undefined && log.statusCode >= 500)) {
      if (
        log.service === "api-gateway" ||
        log.service === "user-service" ||
        log.service === "order-service"
      ) {
        affected.add(log.service);
      }
    }
  }

  const startMs = Date.parse(experiment.startedAt);
  const endMs = Date.parse(experiment.endedAt ?? observation.windowEnd);
  const failureDurationMs =
    Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, endMs - startMs) : 0;

  const errorStatuses = Object.entries(observation.workload.statusCodes)
    .filter(([code]) => Number(code) >= 500 || code === "0")
    .map(([code, count]) => `HTTP ${code}: ${count}`);

  const whatFailed =
    observation.workload.failureCount > 0
      ? `${observation.workload.failureCount}/${observation.workload.totalRequests} requests failed (${errorStatuses.join(", ")}) during ${experiment.plan.failureType} on ${experiment.plan.targetService}.`
      : chaosP95 > baseP95 * 1.5
        ? `No HTTP 5xx failures, but p95 latency degraded from ${baseP95}ms to ${chaosP95}ms during ${experiment.plan.failureType} on ${experiment.plan.targetService}.`
        : `System absorbed ${experiment.plan.failureType} on ${experiment.plan.targetService} with ${observation.workload.failureCount} failures.`;

  const supportingEvidence: string[] = [
    `Observation packet: ${observation.evidencePath}`,
    `Workload error rate: ${(baseErr * 100).toFixed(2)}% baseline -> ${(chaosErr * 100).toFixed(2)}% chaos`,
    `Workload p95 latency: ${baseP95}ms baseline -> ${chaosP95}ms chaos`,
    `Correlated error/warn logs captured: ${observation.correlatedLogs.filter((l) => l.level === "error" || l.level === "warn").length}`,
    `Data integrity: users=${observation.dataIntegrity.userCount}, orders=${observation.dataIntegrity.orderCount}, orphaned=${observation.dataIntegrity.orphanedOrders}`
  ];

  return {
    experimentId: experiment.plan.experimentId,
    targetService: experiment.plan.targetService,
    failureType: experiment.plan.failureType,
    baselineErrorRate: baseErr,
    chaosErrorRate: chaosErr,
    errorRateDelta: Number((chaosErr - baseErr).toFixed(4)),
    baselineP95LatencyMs: baseP95,
    chaosP95LatencyMs: chaosP95,
    p95LatencyDeltaMs: Number((chaosP95 - baseP95).toFixed(2)),
    baselineAvgLatencyMs: baseline.workload.latencyMs.avg,
    chaosAvgLatencyMs: observation.workload.latencyMs.avg,
    failedRequests: observation.workload.failureCount,
    totalRequests: observation.workload.totalRequests,
    statusCodes: observation.workload.statusCodes,
    answers: {
      whatFailed,
      affectedServices: [...affected],
      failureDurationMs,
      autoRecovered: observation.autoRecovered,
      recoveryTimeMs: observation.recoveryTimeMs,
      dataIntegrityPreserved: observation.dataIntegrity.ok,
      supportingEvidence
    }
  };
}
