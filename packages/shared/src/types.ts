import { z } from "zod";

export const FailureTypeSchema = z.enum([
  "db-unavailable",
  "api-latency",
  "network-jitter",
  "service-restart",
  "resource-pressure",
  "sequential-chain"
]);

export type FailureType = z.infer<typeof FailureTypeSchema>;

export const TargetServiceSchema = z.enum([
  "api-gateway",
  "user-service",
  "order-service",
  "postgres"
]);

export type TargetService = z.infer<typeof TargetServiceSchema>;

export const SafetyLimitsSchema = z.object({
  maxDurationMs: z.number().int().positive().max(120_000),
  maxLatencyMs: z.number().int().nonnegative().max(10_000).optional(),
  maxErrorRate: z.number().min(0).max(1).optional(),
  maxCpuPercent: z.number().min(1).max(80).optional(),
  maxMemoryMb: z.number().int().min(16).max(256).optional(),
  cooldownMs: z.number().int().nonnegative().default(15_000)
});

export type SafetyLimits = z.infer<typeof SafetyLimitsSchema>;

export interface ExperimentPlan {
  readonly experimentId: string;
  readonly targetService: TargetService;
  readonly failureType: FailureType;
  readonly intensity: number;
  readonly durationMs: number;
  readonly hypothesis: string;
  readonly safetyLimits: SafetyLimits;
  readonly rollbackAction: string;
}

export interface ExperimentReceipt {
  readonly experimentId: string;
  readonly status:
    | "dry_run"
    | "completed"
    | "timed_out_rollback"
    | "aborted_rollback"
    | "aborted_reconciled"
    | "failed";
  readonly startedAt: string;
  readonly endedAt: string;
  readonly rollbackVerified: boolean;
  readonly dryRun: boolean;
  readonly details?: string;
}

export interface ServiceMetricsSnapshot {
  readonly service: TargetService;
  readonly healthy: boolean;
  readonly ready: boolean;
  readonly requestCount: number;
  readonly errorCount: number;
  readonly errorRate: number;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
  readonly p99LatencyMs: number;
  readonly capturedAt: string;
}

export interface IncidentDiagnosis {
  readonly incidentId: string;
  readonly experimentId: string;
  readonly confirmedFindings: readonly string[];
  readonly hypotheses: readonly string[];
  readonly affectedServices: readonly TargetService[];
  readonly severity: "critical" | "high" | "medium" | "low";
  readonly confidence: number;
  readonly actionRequired: boolean;
  readonly summary: string;
}

export interface SonarQualityGateReport {
  readonly projectKey: string;
  readonly branch: string;
  readonly status: "OK" | "ERROR" | "WARN" | "NONE";
  readonly conditions: readonly {
    readonly metricKey: string;
    readonly status: string;
    readonly actualValue?: string;
    readonly errorThreshold?: string;
  }[];
  readonly openIssuesCount: number;
  readonly bugsCount: number;
  readonly vulnerabilitiesCount: number;
  readonly codeSmellsCount: number;
  readonly fetchedAt: string;
}

export interface TirionExecutionResult {
  readonly taskId: string;
  readonly exitCode: number;
  readonly sessionId?: string;
  readonly finalText: string;
  readonly filesChanged: readonly string[];
  readonly gitDiff: string;
  readonly durationMs: number;
  readonly succeeded: boolean;
  readonly errorMessage?: string;
}
