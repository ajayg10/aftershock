import { execFile } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  FailureTypeSchema,
  SafetyLimitsSchema,
  TargetServiceSchema,
  type AppConfig,
  type TargetService
} from "@aftershock/shared";

const execFileAsync = promisify(execFile);

export const HARD_LIMITS = {
  maxDurationMs: 120_000,
  maxLatencyMs: 10_000,
  maxErrorRate: 1.0,
  maxCpuPercent: 80,
  maxMemoryMb: 128,
  minCooldownMs: 0
} as const;

export const ALLOWED_COMPOSE_PROJECT = "aftershock-demo";

export const CONTAINER_MAP: Record<TargetService, string> = {
  "api-gateway": "aftershock-api-gateway",
  "user-service": "aftershock-user-service",
  "order-service": "aftershock-order-service",
  postgres: "aftershock-postgres"
};

export const ChaosChainStepSchema = z.object({
  targetService: TargetServiceSchema,
  failureType: FailureTypeSchema.exclude(["sequential-chain"]),
  intensity: z.number().min(0).max(10_000),
  durationMs: z.number().int().min(500).max(HARD_LIMITS.maxDurationMs)
});

export type ChaosChainStep = z.infer<typeof ChaosChainStepSchema>;

export const ExperimentRequestSchema = z.object({
  experimentId: z.string().min(1).optional(),
  targetService: TargetServiceSchema,
  failureType: FailureTypeSchema,
  intensity: z.number().min(0),
  durationMs: z.number().int().min(500),
  hypothesis: z.string().min(3),
  safetyLimits: SafetyLimitsSchema.optional(),
  chainSteps: z.array(ChaosChainStepSchema).min(2).max(5).optional(),
  dryRun: z.boolean().optional()
});

export type ExperimentRequest = z.infer<typeof ExperimentRequestSchema>;

export class SafetyViolationError extends Error {
  override readonly name = "SafetyViolationError";
}

export class SafetyGuard {
  private readonly lockFile: string;

  constructor(private readonly config: AppConfig) {
    this.lockFile = join(config.RUNS_DIR, "KILL_SWITCH.lock");
  }

  isKillSwitchEngaged(): boolean {
    return existsSync(this.lockFile);
  }

  engageKillSwitch(reason: string): void {
    mkdirSync(this.config.RUNS_DIR, { recursive: true });
    writeFileSync(
      this.lockFile,
      JSON.stringify({ engagedAt: new Date().toISOString(), reason }, null, 2)
    );
  }

  clearKillSwitch(): boolean {
    if (!existsSync(this.lockFile)) return false;
    unlinkSync(this.lockFile);
    return true;
  }

  validateEnvironment(): void {
    if (this.config.CHAOS_ALLOWED_ENV !== "isolated-docker") {
      throw new SafetyViolationError(
        `Environment '${this.config.CHAOS_ALLOWED_ENV}' is not an approved isolated environment.`
      );
    }
    if (this.isKillSwitchEngaged()) {
      throw new SafetyViolationError(
        "Emergency kill switch is engaged. Clear the kill switch before starting experiments."
      );
    }
  }

  validatePlan(input: ExperimentRequest, activeExperimentId: string | null): void {
    this.validateEnvironment();

    if (activeExperimentId !== null) {
      throw new SafetyViolationError(
        `Concurrent fault limit reached: experiment '${activeExperimentId}' is already active.`
      );
    }

    if (input.durationMs > HARD_LIMITS.maxDurationMs) {
      throw new SafetyViolationError(
        `durationMs ${input.durationMs} exceeds hard ceiling ${HARD_LIMITS.maxDurationMs}`
      );
    }

    if (input.failureType === "api-latency" && input.intensity > HARD_LIMITS.maxLatencyMs) {
      throw new SafetyViolationError(
        `api-latency intensity ${input.intensity}ms exceeds ${HARD_LIMITS.maxLatencyMs}ms`
      );
    }

    if (input.failureType === "network-jitter" && input.intensity > HARD_LIMITS.maxErrorRate) {
      throw new SafetyViolationError(`network-jitter errorRate ${input.intensity} exceeds 1.0`);
    }

    if (input.failureType === "resource-pressure" && input.intensity > HARD_LIMITS.maxCpuPercent) {
      throw new SafetyViolationError(
        `resource-pressure intensity ${input.intensity}% exceeds ${HARD_LIMITS.maxCpuPercent}%`
      );
    }

    if (
      input.failureType === "sequential-chain" &&
      (!input.chainSteps || input.chainSteps.length < 2)
    ) {
      throw new SafetyViolationError("sequential-chain requires at least 2 chainSteps");
    }
  }

  async assertContainerIsolated(service: TargetService): Promise<string> {
    const containerName = CONTAINER_MAP[service];
    const { stdout } = await execFileAsync(
      "docker",
      ["inspect", "--format", "{{json .Config.Labels}}", containerName],
      { timeout: 5000, windowsHide: true }
    );
    const labels = JSON.parse(stdout.trim()) as Record<string, string>;
    if (labels["nightshift.isolated"] !== "true") {
      throw new SafetyViolationError(
        `Refusing to target container '${containerName}': missing label nightshift.isolated=true`
      );
    }
    if (labels["com.docker.compose.project"] !== ALLOWED_COMPOSE_PROJECT) {
      throw new SafetyViolationError(
        `Refusing to target container '${containerName}': unexpected compose project '${labels["com.docker.compose.project"]}'`
      );
    }
    return containerName;
  }
}
