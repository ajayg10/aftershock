import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from "node:fs";
import { join } from "node:path";
import {
  createLogger,
  type AppConfig,
  type ExperimentPlan,
  type ExperimentReceipt,
  type FailureType,
  type StructuredLogger,
  type TargetService
} from "@aftershock/shared";
import { DockerScopedAdapter, ProxyFaultAdapter } from "./adapters.js";
import {
  ExperimentRequestSchema,
  HARD_LIMITS,
  SafetyGuard,
  type ChaosChainStep,
  type ExperimentRequest
} from "./safety-guard.js";

export type ExperimentLifecycleState =
  | "PLANNED"
  | "DRY_RUN_LOGGED"
  | "INJECTING"
  | "ROLLING_BACK"
  | "COMPLETED"
  | "TIMED_OUT_ROLLBACK"
  | "ABORTED_ROLLBACK"
  | "ABORTED_RECONCILED"
  | "FAILED";

export interface ExperimentRecord {
  readonly plan: ExperimentPlan;
  readonly chainSteps?: readonly ChaosChainStep[];
  readonly state: ExperimentLifecycleState;
  readonly dryRun: boolean;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly rollbackVerified: boolean;
  readonly observedImpact?: Record<string, unknown>;
  readonly events: readonly {
    readonly timestamp: string;
    readonly event: string;
    readonly detail?: string;
  }[];
}

interface ActiveExecution {
  readonly experimentId: string;
  readonly rollbackStack: Array<() => Promise<void>>;
  readonly watchdog: NodeJS.Timeout;
  readonly abortController: AbortController;
  readonly stopPromise: Promise<ExperimentRecord>;
  readonly resolveStop: (rec: ExperimentRecord) => void;
}

export class ChaosEngine {
  readonly safetyGuard: SafetyGuard;
  readonly proxyAdapter: ProxyFaultAdapter;
  readonly dockerAdapter: DockerScopedAdapter;
  private readonly logger: StructuredLogger;
  private readonly experimentsDir: string;
  private readonly historyFile: string;
  private active: ActiveExecution | null = null;
  private readonly records = new Map<string, ExperimentRecord>();

  constructor(private readonly config: AppConfig) {
    this.safetyGuard = new SafetyGuard(config);
    this.proxyAdapter = new ProxyFaultAdapter(config);
    this.dockerAdapter = new DockerScopedAdapter(this.safetyGuard);
    this.logger = createLogger("chaos-engine", config.LOG_LEVEL);
    this.experimentsDir = join(config.RUNS_DIR, "experiments");
    this.historyFile = join(this.experimentsDir, "history.jsonl");
    mkdirSync(this.experimentsDir, { recursive: true });
    this.loadPersistedRecords();
  }

  private loadPersistedRecords(): void {
    if (!existsSync(this.experimentsDir)) return;
    for (const file of readdirSync(this.experimentsDir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(
          readFileSync(join(this.experimentsDir, file), "utf8")
        ) as ExperimentRecord;
        this.records.set(rec.plan.experimentId, rec);
      } catch {
        // Ignore malformed files
      }
    }
  }

  private persistRecord(record: ExperimentRecord): void {
    this.records.set(record.plan.experimentId, record);
    writeFileSync(
      join(this.experimentsDir, `${record.plan.experimentId}.json`),
      JSON.stringify(record, null, 2)
    );
  }

  private appendHistoryEvent(
    experimentId: string,
    state: ExperimentLifecycleState,
    detail?: string
  ): void {
    appendFileSync(
      this.historyFile,
      `${JSON.stringify({ timestamp: new Date().toISOString(), experimentId, state, ...(detail ? { detail } : {}) })}\n`
    );
  }

  getActiveExperimentId(): string | null {
    return this.active?.experimentId ?? null;
  }

  getExperiment(experimentId: string): ExperimentRecord | undefined {
    return this.records.get(experimentId);
  }

  listHistory(): ExperimentRecord[] {
    return [...this.records.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async reconcileOnBoot(): Promise<{ reconciledIds: string[] }> {
    const reconciledIds: string[] = [];
    try {
      await this.proxyAdapter.resetAll();
    } catch {
      // Proxy might not be running during offline unit tests
    }
    await this.dockerAdapter.ensureAllHealthy();

    for (const [id, rec] of this.records) {
      if (rec.state === "INJECTING" || rec.state === "ROLLING_BACK" || rec.state === "PLANNED") {
        const updated: ExperimentRecord = {
          ...rec,
          state: "ABORTED_RECONCILED",
          endedAt: new Date().toISOString(),
          rollbackVerified: true,
          events: [
            ...rec.events,
            {
              timestamp: new Date().toISOString(),
              event: "boot_reconciliation",
              detail: "Interrupted experiment safely rolled back on startup"
            }
          ]
        };
        this.persistRecord(updated);
        this.appendHistoryEvent(id, "ABORTED_RECONCILED", "Boot reconciliation");
        reconciledIds.push(id);
      }
    }
    return { reconciledIds };
  }

  async startExperiment(
    rawInput: ExperimentRequest,
    options?: { waitForCompletion?: boolean; observedImpact?: Record<string, unknown> }
  ): Promise<{ record: ExperimentRecord; receipt?: ExperimentReceipt }> {
    const parsed = ExperimentRequestSchema.parse(rawInput);
    this.safetyGuard.validatePlan(parsed, this.getActiveExperimentId());

    const experimentId = parsed.experimentId ?? `exp-${randomUUID().slice(0, 8)}`;
    const dryRun = parsed.dryRun ?? !this.config.CHAOS_ARMED;
    const rollbackAction = this.describeRollback(parsed.failureType, parsed.targetService);

    const plan: ExperimentPlan = {
      experimentId,
      targetService: parsed.targetService,
      failureType: parsed.failureType,
      intensity: parsed.intensity,
      durationMs: parsed.durationMs,
      hypothesis: parsed.hypothesis,
      safetyLimits: parsed.safetyLimits ?? {
        maxDurationMs: HARD_LIMITS.maxDurationMs,
        maxLatencyMs: HARD_LIMITS.maxLatencyMs,
        maxErrorRate: HARD_LIMITS.maxErrorRate,
        maxCpuPercent: HARD_LIMITS.maxCpuPercent,
        maxMemoryMb: HARD_LIMITS.maxMemoryMb,
        cooldownMs: 15_000
      },
      rollbackAction
    };

    const startedAt = new Date().toISOString();
    let record: ExperimentRecord = {
      plan,
      ...(parsed.chainSteps ? { chainSteps: parsed.chainSteps } : {}),
      state: dryRun ? "DRY_RUN_LOGGED" : "PLANNED",
      dryRun,
      startedAt,
      rollbackVerified: dryRun,
      events: [{ timestamp: startedAt, event: "planned", detail: `dryRun=${dryRun}` }]
    };

    if (dryRun) {
      record = {
        ...record,
        endedAt: new Date().toISOString(),
        events: [
          ...record.events,
          {
            timestamp: new Date().toISOString(),
            event: "dry_run_completed",
            detail: "CHAOS_ARMED=false"
          }
        ]
      };
      this.persistRecord(record);
      this.appendHistoryEvent(experimentId, "DRY_RUN_LOGGED", "Dry-run mode");
      return {
        record,
        receipt: {
          experimentId,
          status: "dry_run",
          startedAt,
          endedAt: record.endedAt ?? startedAt,
          rollbackVerified: true,
          dryRun: true,
          details: "Validated by SafetyGuard in dry-run mode (CHAOS_ARMED=false)"
        }
      };
    }

    const rollbackStack: Array<() => Promise<void>> = [];
    const abortController = new AbortController();
    let resolveStop!: (rec: ExperimentRecord) => void;
    const stopPromise = new Promise<ExperimentRecord>((res) => {
      resolveStop = res;
    });

    const watchdog = setTimeout(() => {
      void this.stopExperiment(experimentId, "timeout_watchdog", "TIMED_OUT_ROLLBACK");
    }, plan.durationMs);
    watchdog.unref();

    this.active = {
      experimentId,
      rollbackStack,
      watchdog,
      abortController,
      stopPromise,
      resolveStop
    };

    record = {
      ...record,
      state: "INJECTING",
      events: [...record.events, { timestamp: new Date().toISOString(), event: "injecting_fault" }]
    };
    this.persistRecord(record);
    this.appendHistoryEvent(
      experimentId,
      "INJECTING",
      `${plan.failureType} on ${plan.targetService}`
    );

    try {
      if (plan.failureType === "sequential-chain") {
        if (!parsed.chainSteps) {
          throw new Error("sequential-chain requires chainSteps");
        }
        void this.executeSequentialChain(
          experimentId,
          parsed.chainSteps,
          rollbackStack,
          abortController.signal
        );
      } else {
        await this.injectSingleFault(
          plan.targetService,
          plan.failureType,
          plan.intensity,
          plan.durationMs,
          rollbackStack
        );
      }
    } catch (error) {
      this.logger.error({ err: error, experimentId }, "Fault injection failed; rolling back");
      const failed = await this.stopExperiment(
        experimentId,
        error instanceof Error ? error.message : String(error),
        "FAILED"
      );
      return {
        record: failed,
        receipt: {
          experimentId,
          status: "failed",
          startedAt,
          endedAt: failed.endedAt ?? new Date().toISOString(),
          rollbackVerified: failed.rollbackVerified,
          dryRun: false,
          details: error instanceof Error ? error.message : String(error)
        }
      };
    }

    if (options?.waitForCompletion) {
      const finished = await stopPromise;
      if (options.observedImpact) {
        const withImpact = { ...finished, observedImpact: options.observedImpact };
        this.persistRecord(withImpact);
      }
      return {
        record: this.records.get(experimentId) ?? finished,
        receipt: {
          experimentId,
          status: finished.state === "TIMED_OUT_ROLLBACK" ? "timed_out_rollback" : "completed",
          startedAt,
          endedAt: finished.endedAt ?? new Date().toISOString(),
          rollbackVerified: finished.rollbackVerified,
          dryRun: false
        }
      };
    }

    return { record };
  }

  private async executeSequentialChain(
    experimentId: string,
    steps: readonly ChaosChainStep[],
    rollbackStack: Array<() => Promise<void>>,
    signal: AbortSignal
  ): Promise<void> {
    try {
      for (const step of steps) {
        if (signal.aborted) return;
        const stepRollback: Array<() => Promise<void>> = [];
        await this.injectSingleFault(
          step.targetService,
          step.failureType,
          step.intensity,
          step.durationMs,
          stepRollback
        );
        for (const fn of stepRollback) rollbackStack.push(fn);
        await new Promise<void>((resolveWait) => {
          const timer = setTimeout(resolveWait, step.durationMs);
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolveWait();
            },
            { once: true }
          );
        });
        while (stepRollback.length > 0) {
          const fn = stepRollback.pop();
          if (fn) await fn().catch(() => undefined);
        }
      }
      if (!signal.aborted) {
        await this.stopExperiment(experimentId, "sequential_chain_completed", "COMPLETED");
      }
    } catch (error) {
      await this.stopExperiment(
        experimentId,
        error instanceof Error ? error.message : String(error),
        "FAILED"
      );
    }
  }

  private async injectSingleFault(
    targetService: TargetService,
    failureType: Exclude<FailureType, "sequential-chain">,
    intensity: number,
    durationMs: number,
    rollbackStack: Array<() => Promise<void>>
  ): Promise<void> {
    switch (failureType) {
      case "db-unavailable": {
        const ruleId = await this.proxyAdapter.addRule({
          target: "postgres",
          kind: "unavailable",
          durationMs
        });
        rollbackStack.push(() => this.proxyAdapter.removeRule(ruleId));
        return;
      }
      case "api-latency": {
        const targets: Array<"user-service" | "order-service"> =
          targetService === "api-gateway"
            ? ["user-service", "order-service"]
            : [targetService === "postgres" ? "user-service" : targetService];
        for (const t of targets) {
          const ruleId = await this.proxyAdapter.addRule({
            target: t,
            kind: "latency",
            latencyMs: Math.round(intensity),
            durationMs
          });
          rollbackStack.push(() => this.proxyAdapter.removeRule(ruleId));
        }
        return;
      }
      case "network-jitter": {
        const targets: Array<"user-service" | "order-service"> =
          targetService === "api-gateway"
            ? ["user-service", "order-service"]
            : [targetService === "postgres" ? "user-service" : targetService];
        for (const t of targets) {
          const ruleId = await this.proxyAdapter.addRule({
            target: t,
            kind: "error",
            errorRate: Math.min(1, Math.max(0, intensity)),
            statusCode: 503,
            durationMs
          });
          rollbackStack.push(() => this.proxyAdapter.removeRule(ruleId));
        }
        return;
      }
      case "service-restart": {
        await this.dockerAdapter.restartService(targetService);
        rollbackStack.push(() => this.dockerAdapter.ensureAllHealthy());
        return;
      }
      case "resource-pressure": {
        const handle = await this.dockerAdapter.startResourcePressure(targetService, {
          durationMs,
          cpuPercent: intensity
        });
        rollbackStack.push(handle.stop);
        return;
      }
    }
  }

  async stopExperiment(
    experimentId: string,
    reason = "manual_stop",
    finalState: ExperimentLifecycleState = "COMPLETED"
  ): Promise<ExperimentRecord> {
    const active = this.active;
    if (!active || active.experimentId !== experimentId) {
      const existing = this.records.get(experimentId);
      if (!existing) {
        throw new Error(`Experiment '${experimentId}' not found`);
      }
      return existing;
    }

    clearTimeout(active.watchdog);
    active.abortController.abort();
    this.active = null;

    let rec = this.records.get(experimentId);
    if (!rec) {
      throw new Error(`Missing record for active experiment '${experimentId}'`);
    }
    rec = {
      ...rec,
      state: "ROLLING_BACK",
      events: [
        ...rec.events,
        { timestamp: new Date().toISOString(), event: "rolling_back", detail: reason }
      ]
    };
    this.persistRecord(rec);

    let rollbackOk = true;
    while (active.rollbackStack.length > 0) {
      const rollbackFn = active.rollbackStack.pop();
      if (!rollbackFn) continue;
      try {
        await rollbackFn();
      } catch (err) {
        rollbackOk = false;
        this.logger.error({ err, experimentId }, "Rollback action failed");
      }
    }
    try {
      await this.proxyAdapter.resetAll();
    } catch {
      // Ignore if proxy unavailable
    }

    const resolvedState =
      finalState === "TIMED_OUT_ROLLBACK" ||
      finalState === "ABORTED_ROLLBACK" ||
      finalState === "FAILED"
        ? finalState
        : "COMPLETED";

    const finished: ExperimentRecord = {
      ...rec,
      state: resolvedState,
      endedAt: new Date().toISOString(),
      rollbackVerified: rollbackOk,
      events: [
        ...rec.events,
        {
          timestamp: new Date().toISOString(),
          event: "rollback_finished",
          detail: `state=${resolvedState}, rollbackVerified=${rollbackOk}`
        }
      ]
    };

    this.persistRecord(finished);
    this.appendHistoryEvent(experimentId, resolvedState, reason);
    active.resolveStop(finished);
    return finished;
  }

  async emergencyStop(reason = "operator_emergency_stop"): Promise<{
    killedExperimentId: string | null;
    proxyRulesCleared: number;
  }> {
    this.safetyGuard.engageKillSwitch(reason);
    const activeId = this.active?.experimentId ?? null;
    if (activeId) {
      await this.stopExperiment(activeId, reason, "ABORTED_ROLLBACK");
    }
    let proxyRulesCleared = 0;
    try {
      proxyRulesCleared = await this.proxyAdapter.resetAll();
    } catch {
      proxyRulesCleared = 0;
    }
    await this.dockerAdapter.ensureAllHealthy();
    this.logger.warn({ activeId, proxyRulesCleared, reason }, "EMERGENCY KILL SWITCH ENGAGED");
    return { killedExperimentId: activeId, proxyRulesCleared };
  }

  clearEmergencyStop(): boolean {
    return this.safetyGuard.clearKillSwitch();
  }

  private describeRollback(failureType: FailureType, targetService: TargetService): string {
    switch (failureType) {
      case "db-unavailable":
        return "Remove postgres fault rule via chaos-proxy /_chaos/reset and verify /ready";
      case "api-latency":
      case "network-jitter":
        return `Remove ${targetService} fault rule via chaos-proxy and restore baseline routing`;
      case "service-restart":
        return `Verify container for ${targetService} is running and passes /health & /ready`;
      case "resource-pressure":
        return `Terminate bounded stress worker in ${targetService} container`;
      case "sequential-chain":
        return "Execute LIFO rollback stack across all chain steps and reset chaos-proxy";
    }
  }
}
