import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scriptedModel } from "@future-agi/omega-core/testing";
import { loadConfig } from "@aftershock/shared";
import { ChaosEngine } from "@aftershock/chaos-engine";
import { NightShiftRunner, type NightShiftSummary } from "../index.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) {
    fn();
  }
});

function createCycleModel(options?: { failFirstCycle?: boolean }) {
  let seenControllers = 0;
  return scriptedModel({
    id: "nightshift-test-model",
    turns: Array(40).fill(
      (req: { agent: { id: string }; messages: Array<{ role: string; content?: string }> }) => {
        const id = req.agent.id;
        const hasTool = req.messages.some((m) => m.role === "tool");

        if (id === "mission-controller") {
          seenControllers += 1;
          if (options?.failFirstCycle && seenControllers === 1) {
            throw new Error("Simulated transient controller error on cycle 1");
          }
          return { content: JSON.stringify({ authorized: true, cycleCheck: seenControllers }) };
        }

        if (id === "morning-reporter") {
          if (!hasTool) {
            return {
              content: "",
              toolCalls: [
                {
                  id: `tc-mr-${Date.now()}`,
                  name: "write_morning_report",
                  arguments: {
                    executiveSummary: "Night Shift cycle completed.",
                    unresolvedRisks: []
                  }
                }
              ]
            };
          }
          return { content: "Report written." };
        }

        return { content: JSON.stringify({ agent: id, ok: true }) };
      }
    )
  });
}

function readLog(missionDir: string): Array<Record<string, unknown>> {
  return readFileSync(join(missionDir, "mission.log.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("NightShiftRunner unattended multi-cycle mode", () => {
  it("runs multiple scheduled cycles and persists nightshift-summary.json", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-ns-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const cfg = loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } });
    const runner = new NightShiftRunner(cfg);

    const summary: NightShiftSummary = await runner.run({
      missionId: "ns-multi-1",
      durationMs: 20_000,
      cyclePauseMs: 50,
      maxCycles: 2,
      modelProvider: createCycleModel()
    });

    expect(summary.cyclesCompleted).toBe(2);
    expect(summary.cyclesFailed).toBe(0);
    expect(summary.aborted).toBe(false);
    expect(existsSync(join(summary.missionDir, "nightshift-summary.json"))).toBe(true);
    expect(existsSync(join(summary.missionDir, "MORNING_REPORT.md"))).toBe(true);

    const logText = readFileSync(join(summary.missionDir, "mission.log.jsonl"), "utf8");
    expect(logText).toContain("nightshift_started");
    expect(logText).toContain("nightshift_completed");
  });

  it("adds the operator objective to the cycle prompt and the nightshift_started log", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-ns-obj-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const cfg = loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } });
    const summary = await new NightShiftRunner(cfg).run({
      missionId: "ns-objective-1",
      durationMs: 20_000,
      cyclePauseMs: 20,
      maxCycles: 1,
      objective: "Test network-jitter on order-service",
      modelProvider: createCycleModel()
    });

    const events = readLog(summary.missionDir);
    expect(events.find((e) => e.event === "nightshift_started")?.objective).toBe(
      "Test network-jitter on order-service"
    );
    const prompt = String(events.find((e) => e.event === "mission_cycle_started")?.prompt);
    expect(prompt).toContain("Autonomous Night Shift Cycle #1");
    expect(prompt).toContain("Operator objective: Test network-jitter on order-service");
  });

  it("keeps the prompt and log unchanged without an objective", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-ns-noobj-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const cfg = loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } });
    const summary = await new NightShiftRunner(cfg).run({
      missionId: "ns-no-objective-1",
      durationMs: 20_000,
      cyclePauseMs: 20,
      maxCycles: 1,
      modelProvider: createCycleModel()
    });

    const events = readLog(summary.missionDir);
    expect(events.find((e) => e.event === "nightshift_started")).not.toHaveProperty("objective");
    const prompt = String(events.find((e) => e.event === "mission_cycle_started")?.prompt);
    expect(prompt).not.toContain("Operator objective");
  });

  it("recovers from a cycle error and respects emergency kill switch", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-ns-err-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const cfg = loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } });
    const runner = new NightShiftRunner(cfg);

    const recovered = await runner.run({
      missionId: "ns-recover-1",
      durationMs: 20_000,
      cyclePauseMs: 20,
      maxCycles: 2,
      modelProvider: createCycleModel({ failFirstCycle: true })
    });
    expect(recovered.cyclesFailed).toBe(1);
    expect(recovered.cyclesCompleted).toBe(1);

    const engine = new ChaosEngine(cfg);
    await engine.emergencyStop("nightshift_halt_test");

    const halted = await runner.run({
      missionId: "ns-halted-1",
      durationMs: 10_000,
      cyclePauseMs: 20,
      maxCycles: 2,
      modelProvider: createCycleModel()
    });
    expect(halted.aborted).toBe(true);
    expect(halted.cyclesCompleted).toBe(0);
  });
});
