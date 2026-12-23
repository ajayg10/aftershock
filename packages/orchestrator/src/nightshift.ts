import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelProvider } from "@future-agi/omega-core";
import type { AppConfig } from "@aftershock/shared";
import { MissionOrchestrator } from "./workflow.js";

export interface NightShiftOptions {
  readonly missionId?: string;
  readonly durationMs?: number;
  readonly cyclePauseMs?: number;
  readonly maxCycles?: number;
  /** Focus chosen by the operator; added to every cycle prompt and written to the start log. */
  readonly objective?: string;
  readonly modelProvider?: ModelProvider;
  readonly signal?: AbortSignal;
}

export interface NightShiftSummary {
  readonly missionId: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly cyclesCompleted: number;
  readonly cyclesFailed: number;
  readonly aborted: boolean;
  readonly missionDir: string;
}

export class NightShiftRunner {
  constructor(private readonly config: AppConfig) {}

  async run(options: NightShiftOptions = {}): Promise<NightShiftSummary> {
    const missionId = options.missionId ?? `nightshift-${randomUUID().slice(0, 8)}`;
    const durationMs = options.durationMs ?? 6 * 60 * 60 * 1000;
    const cyclePauseMs = options.cyclePauseMs ?? 15_000;
    const maxCycles = options.maxCycles ?? Number.POSITIVE_INFINITY;
    const objective = options.objective?.trim() ? options.objective.trim() : undefined;
    const startedAtMs = Date.now();
    const deadlineMs = startedAtMs + durationMs;

    const orchestrator = new MissionOrchestrator(this.config, missionId, {
      ...(options.modelProvider ? { modelProvider: options.modelProvider } : {}),
      missionDurationMs: durationMs
    });

    orchestrator.appendLog("nightshift_started", {
      durationMs,
      cyclePauseMs,
      maxCycles: Number.isFinite(maxCycles) ? maxCycles : "unbounded",
      ...(objective !== undefined ? { objective } : {})
    });

    let cyclesCompleted = 0;
    let cyclesFailed = 0;
    let aborted = false;
    let resumeNext: boolean = false;

    while (
      Date.now() < deadlineMs &&
      cyclesCompleted + cyclesFailed < maxCycles &&
      !options.signal?.aborted
    ) {
      if (orchestrator.chaosEngine.safetyGuard.isKillSwitchEngaged()) {
        orchestrator.appendLog("nightshift_halted_by_kill_switch");
        aborted = true;
        break;
      }

      const cycleNumber = cyclesCompleted + cyclesFailed + 1;
      try {
        const resuming: boolean = resumeNext;
        resumeNext = false;
        const result = resuming
          ? await orchestrator.resumeFromCheckpoint(options.signal)
          : await orchestrator.runCycle(
              `Autonomous Night Shift Cycle #${cycleNumber}. Plan one non-redundant controlled chaos experiment, observe telemetry, diagnose issues, recover via Tirion if needed, verify, and report.${
                objective !== undefined ? ` Operator objective: ${objective}` : ""
              }`,
              options.signal
            );
        if (result.status === "succeeded") {
          cyclesCompleted += 1;
        } else {
          cyclesFailed += 1;
          resumeNext = !resuming;
          orchestrator.appendLog("nightshift_cycle_failed_status", {
            cycleNumber,
            status: result.status,
            statusReason: result.statusReason
          });
          await orchestrator.chaosEngine.reconcileOnBoot();
        }
      } catch (error) {
        cyclesFailed += 1;
        orchestrator.appendLog("nightshift_cycle_error", {
          cycleNumber,
          error: error instanceof Error ? error.message : String(error)
        });
        await orchestrator.chaosEngine.reconcileOnBoot();
      }

      const remaining = deadlineMs - Date.now();
      if (
        remaining <= 0 ||
        cyclesCompleted + cyclesFailed >= maxCycles ||
        options.signal?.aborted
      ) {
        break;
      }

      const waitMs = Math.min(cyclePauseMs, remaining);
      await new Promise<void>((resolveWait) => {
        const timer = setTimeout(resolveWait, waitMs);
        options.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            aborted = true;
            resolveWait();
          },
          { once: true }
        );
      });
    }

    const summary: NightShiftSummary = {
      missionId,
      startedAt: new Date(startedAtMs).toISOString(),
      endedAt: new Date().toISOString(),
      cyclesCompleted,
      cyclesFailed,
      aborted: aborted || Boolean(options.signal?.aborted),
      missionDir: orchestrator.missionDir
    };

    writeFileSync(
      join(orchestrator.missionDir, "nightshift-summary.json"),
      JSON.stringify(summary, null, 2)
    );
    orchestrator.appendLog("nightshift_completed", { ...summary });
    return summary;
  }
}
