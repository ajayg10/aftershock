import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { scriptedModel } from "@future-agi/omega-core/testing";
import { loadConfig } from "@aftershock/shared";
import { MissionOrchestrator } from "../index.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) {
    fn();
  }
});

function createOrchestratorScriptedModel(options?: {
  hangOnAgent?: string;
  onSignalFile?: string;
}) {
  return scriptedModel({
    id: "scripted-chaos-team",
    turns: Array(24).fill(
      (request: { agent: { id: string }; messages: Array<{ role: string; content?: string }> }) => {
        const id = request.agent.id;
        const hasToolResult = request.messages.some((m) => m.role === "tool");

        if (id === "mission-controller") {
          if (!hasToolResult) {
            return {
              content: "",
              toolCalls: [{ id: "tc-mc-1", name: "check_mission_budget", arguments: {} }]
            };
          }
          return {
            content: JSON.stringify({
              missionAuthorized: true,
              targetEnv: "isolated-docker",
              nextAgent: "scenario-planner"
            })
          };
        }

        if (id === "scenario-planner") {
          if (!hasToolResult) {
            return {
              content: "",
              toolCalls: [{ id: "tc-sp-1", name: "list_past_experiments", arguments: {} }]
            };
          }
          return {
            content: JSON.stringify({
              targetService: "user-service",
              failureType: "api-latency",
              intensity: 400,
              durationMs: 2000,
              hypothesis: "400ms latency on user-service increases gateway p95 latency"
            })
          };
        }

        if (id === "chaos-operator") {
          if (options?.hangOnAgent === "chaos-operator") {
            return new Promise(() => undefined);
          }
          return {
            content: JSON.stringify({
              experimentId: "exp-dry-scripted",
              state: "DRY_RUN_LOGGED",
              dryRun: true
            })
          };
        }

        if (id === "observability-agent") {
          if (options?.hangOnAgent === "observability-agent") {
            return new Promise(() => undefined);
          }
          return {
            content: JSON.stringify({
              experimentId: "exp-dry-scripted",
              whatFailed: "Dry-run simulation only",
              autoRecovered: true
            })
          };
        }

        if (id === "incident-commander") {
          return {
            content: JSON.stringify({
              incidentId: "inc-dry-1",
              severity: "low",
              confidence: 0.9,
              ACTION_REQUIRED: false
            })
          };
        }

        if (id === "recovery-engineer") {
          return {
            content: JSON.stringify({
              status: "skipped_no_action_required",
              filesChanged: []
            })
          };
        }

        if (id === "verification-agent") {
          return {
            content: JSON.stringify({
              verified: false,
              reason: "No patch applied in dry-run"
            })
          };
        }

        if (id === "morning-reporter") {
          if (!hasToolResult) {
            return {
              content: "",
              toolCalls: [
                {
                  id: "tc-mr-1",
                  name: "write_morning_report",
                  arguments: {
                    executiveSummary: "8-agent Omega workflow completed cleanly.",
                    unresolvedRisks: ["Dry-run mode active (CHAOS_ARMED=false)"]
                  }
                }
              ]
            };
          }
          return { content: "Morning report written and verified." };
        }

        return { content: "ok" };
      }
    )
  });
}

describe("Omega 8-agent MissionOrchestrator & crash-safe recovery", () => {
  it("executes all 8 Omega agents with structured handoffs and writes MORNING_REPORT.md", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-orch-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const cfg = loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } });
    const orch = new MissionOrchestrator(cfg, "mission-test-1", {
      modelProvider: createOrchestratorScriptedModel()
    });

    const out = await orch.runCycle("Run autonomous dry-run verification cycle");
    expect(out.status).toBe("succeeded");

    const agentSteps = out.steps.filter((s) => s.kind === "agent").map((s) => s.nodeId);
    expect(agentSteps).toEqual([
      "mission_controller",
      "scenario_planner",
      "chaos_operator",
      "observability_agent",
      "incident_commander",
      "recovery_engineer",
      "verification_agent",
      "morning_reporter"
    ]);

    expect(existsSync(join(orch.missionDir, "MORNING_REPORT.md"))).toBe(true);
    expect(existsSync(join(orch.missionDir, "morning-report.json"))).toBe(true);
    expect(existsSync(join(orch.missionDir, "checkpoint.json"))).toBe(true);
    expect(existsSync(join(orch.missionDir, "workflow.sqlite"))).toBe(true);
    expect(existsSync(join(orch.missionDir, "memory.sqlite"))).toBe(true);
  });

  it("survives a real SIGKILL crash mid-workflow and resumes without repeating completed steps", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-crash-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const workerScript = resolve(
      process.cwd(),
      "packages/orchestrator/dist/__tests__/crash-worker.js"
    );
    // If Vitest runs from TS source directly, run node with the compiled dist worker or inline esm
    expect(existsSync(resolve(process.cwd(), "packages/orchestrator/dist/index.js"))).toBe(true);

    const sharedUrl = pathToFileURL(resolve(process.cwd(), "packages/shared/dist/index.js")).href;
    const orchUrl = pathToFileURL(
      resolve(process.cwd(), "packages/orchestrator/dist/index.js")
    ).href;
    const inlineRunner = `
      import { loadConfig } from ${JSON.stringify(sharedUrl)};
      import { MissionOrchestrator } from ${JSON.stringify(orchUrl)};
      import { scriptedModel } from "@future-agi/omega-core/testing";

      const runsDir = process.argv[1];
      const model = scriptedModel({
        id: "crash-model",
        turns: Array(20).fill((req) => {
          if (req.agent.id === "observability-agent") {
            return new Promise(() => {});
          }
          return { content: JSON.stringify({ agent: req.agent.id, ok: true }) };
        })
      });
      const cfg = loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } });
      const orch = new MissionOrchestrator(cfg, "crash-mission-1", { modelProvider: model });
      await orch.runCycle("Crash recovery test");
    `;

    let childErr = "";
    const child = spawn(process.execPath, ["--input-type=module", "-e", inlineRunner, runsDir], {
      cwd: process.cwd(),
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true
    });
    child.stderr.on("data", (chunk: Buffer) => {
      childErr += chunk.toString();
    });
    const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((res) =>
      child.once("exit", (code, signal) => res({ code, signal }))
    );

    const cpFile = join(runsDir, "missions", "crash-mission-1", "checkpoint.json");
    const deadline = Date.now() + 15_000;
    let reachedChaosOp = false;
    while (Date.now() < deadline) {
      if (existsSync(cpFile)) {
        try {
          const cp = JSON.parse(readFileSync(cpFile, "utf8")) as {
            checkpoint: { completedNodeIds: string[] };
          };
          if (cp.checkpoint.completedNodeIds.includes("chaos_operator")) {
            reachedChaosOp = true;
            break;
          }
        } catch {
          // Wait for atomic rename
        }
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(reachedChaosOp, `child stderr: ${childErr}`).toBe(true);

    // Pull the plug!
    child.kill("SIGKILL");
    await exitPromise;

    const cfg = loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } });
    const resumedOrch = new MissionOrchestrator(cfg, "crash-mission-1", {
      modelProvider: createOrchestratorScriptedModel()
    });
    const savedBeforeResume = resumedOrch.readSavedCheckpoint();
    expect(savedBeforeResume).toBeDefined();
    expect(savedBeforeResume?.checkpoint.completedNodeIds).toContain("mission_controller");
    expect(savedBeforeResume?.checkpoint.completedNodeIds).toContain("chaos_operator");

    const resumed = await resumedOrch.resumeFromCheckpoint();
    expect(resumed.status).toBe("succeeded");

    // Verify completed steps BEFORE the crash were NOT re-executed after the crash superstep
    const crashSuperstep = savedBeforeResume!.checkpoint.superstep;
    const ranAfterResume = resumed.steps
      .filter((s) => s.superstep > crashSuperstep)
      .map((s) => s.nodeId);
    expect(ranAfterResume).not.toContain("mission_controller");
    expect(ranAfterResume).not.toContain("scenario_planner");
    expect(ranAfterResume).not.toContain("chaos_operator");
    expect(ranAfterResume).toContain("observability_agent");
    expect(ranAfterResume).toContain("morning_reporter");

    const logLines = readFileSync(join(resumedOrch.missionDir, "mission.log.jsonl"), "utf8");
    expect(logLines).toContain("mission_resumed_from_checkpoint");
    expect(existsSync(join(resumedOrch.missionDir, "MORNING_REPORT.md"))).toBe(true);
    void workerScript;
  }, 30_000);
});
