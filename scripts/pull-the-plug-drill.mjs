import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scriptedModel } from "@future-agi/omega-core/testing";
import { loadConfig } from "../packages/shared/dist/index.js";
import { MissionOrchestrator } from "../packages/orchestrator/dist/index.js";

const MISSION_ID = "pull-the-plug-drill";

function createDrillModel({ hangOnAgent }) {
  return scriptedModel({
    id: "drill-orchestrator-model",
    turns: Array(30).fill((req) => {
      const id = req.agent.id;
      const hasTool = req.messages.some((m) => m.role === "tool");
      const lastTool = [...req.messages].reverse().find((m) => m.role === "tool");

      if (id === hangOnAgent) {
        return new Promise(() => {});
      }

      if (id === "mission-controller") {
        if (!hasTool) {
          return {
            content: "",
            toolCalls: [{ id: "tc-mc", name: "reconcile_environment_safety", arguments: {} }]
          };
        }
        return {
          content: JSON.stringify({
            missionId: MISSION_ID,
            authorized: true,
            environment: "isolated-docker"
          })
        };
      }

      if (id === "scenario-planner") {
        if (!hasTool) {
          return {
            content: "",
            toolCalls: [
              { id: "tc-sp", name: "get_baseline_metrics", arguments: { refresh: false } }
            ]
          };
        }
        return {
          content: JSON.stringify({
            targetService: "user-service",
            failureType: "network-jitter",
            intensity: 0.5,
            durationMs: 6000,
            hypothesis:
              "50% 503 network jitter on user-service causes cascading 502s in order-service"
          })
        };
      }

      if (id === "chaos-operator") {
        if (!hasTool) {
          return {
            content: "",
            toolCalls: [
              {
                id: "tc-co",
                name: "execute_chaos_experiment",
                arguments: {
                  targetService: "user-service",
                  failureType: "network-jitter",
                  intensity: 0.5,
                  durationMs: 6000,
                  hypothesis:
                    "50% 503 network jitter on user-service causes cascading 502s in order-service"
                }
              }
            ]
          };
        }
        const parsed = JSON.parse(lastTool.content);
        return {
          content: JSON.stringify({
            experimentId: parsed.experiment.plan.experimentId,
            state: parsed.experiment.state,
            errorRate: parsed.observation.workload.errorRate
          })
        };
      }

      if (id === "observability-agent") {
        if (!hasTool) {
          const userMsg = req.messages.find((m) => m.role === "user")?.content ?? "";
          const match = /"experimentId":"([^"]+)"/.exec(userMsg);
          const experimentId = match?.[1] ?? "";
          return {
            content: "",
            toolCalls: [
              {
                id: "tc-oa",
                name: "analyze_observation_evidence",
                arguments: { experimentId }
              }
            ]
          };
        }
        return { content: lastTool.content };
      }

      if (id === "incident-commander") {
        const userMsg = req.messages.find((m) => m.role === "user")?.content ?? "";
        const match = /"incidentId":"([^"]+)"/.exec(userMsg);
        const expMatch = /"experimentId":"([^"]+)"/.exec(userMsg);
        return {
          content: JSON.stringify({
            incidentId: match?.[1] ?? "inc-unknown",
            experimentId: expMatch?.[1] ?? "exp-unknown",
            severity: "critical",
            confidence: 0.92,
            ACTION_REQUIRED: true,
            note: "Confirmed cascading 502 failures in order-service/api-gateway during user-service 503 jitter"
          })
        };
      }

      if (id === "recovery-engineer") {
        return {
          content: JSON.stringify({
            status: "unresolved_pending_provider_auth",
            reason:
              "Tirion CLI installed (0.5.0.983) — awaiting provider auth for live patch generation"
          })
        };
      }

      if (id === "verification-agent") {
        return {
          content: JSON.stringify({
            verified: false,
            reason: "Recovery patch pending Tirion provider auth"
          })
        };
      }

      if (id === "morning-reporter") {
        if (!hasTool) {
          return {
            content: "",
            toolCalls: [
              {
                id: "tc-mr",
                name: "write_morning_report",
                arguments: {
                  executiveSummary:
                    "Pull-the-plug drill executed real network-jitter chaos against isolated Docker Compose, survived SIGKILL mid-workflow, reconciled environment on reboot, resumed from superstep checkpoint without repeating prior experiments, and compiled verified telemetry.",
                  unresolvedRisks: [
                    "order-service lacks retry/backoff on transient user-service 503 responses",
                    "Configure Tirion provider auth & SONAR_TOKEN in .env to enable automated patch & Quality Gate verification"
                  ]
                }
              }
            ]
          };
        }
        return { content: lastTool.content };
      }

      return { content: "ok" };
    })
  });
}

async function runParent() {
  const config = loadConfig({ env: { ...process.env, CHAOS_ARMED: "true" } });
  const missionDir = join(config.RUNS_DIR, "missions", MISSION_ID);
  rmSync(missionDir, { recursive: true, force: true });

  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--child"], {
    cwd: resolve(process.cwd()),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });

  const exitPromise = new Promise((r) => child.once("exit", r));
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d.toString();
  });

  const cpFile = join(missionDir, "checkpoint.json");
  const deadline = Date.now() + 45_000;
  let readyToKill = false;

  while (Date.now() < deadline) {
    if (existsSync(cpFile)) {
      try {
        const cp = JSON.parse(readFileSync(cpFile, "utf8"));
        if (cp.checkpoint.completedNodeIds.includes("observability_agent")) {
          readyToKill = true;
          break;
        }
      } catch {
        // Wait for atomic checkpoint write
      }
    }
    if (child.exitCode !== null) {
      throw new Error(`Child exited early (${child.exitCode}): ${stderr}`);
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  if (!readyToKill) {
    child.kill("SIGKILL");
    throw new Error(`Timed out waiting for observability_agent checkpoint. stderr: ${stderr}`);
  }

  child.kill("SIGKILL");
  await exitPromise;
  appendFileSync(
    join(missionDir, "mission.log.jsonl"),
    `${JSON.stringify({ timestamp: new Date().toISOString(), missionId: MISSION_ID, event: "process_killed", pid: child.pid })}\n`
  );

  const orch = new MissionOrchestrator(config, MISSION_ID, {
    modelProvider: createDrillModel({ hangOnAgent: undefined })
  });
  const savedBefore = orch.readSavedCheckpoint();
  const resumed = await orch.resumeFromCheckpoint();

  console.log(
    JSON.stringify(
      {
        missionId: MISSION_ID,
        killedAfterNodes: savedBefore?.checkpoint.completedNodeIds,
        resumedStatus: resumed.status,
        ranAfterResume: resumed.steps
          .filter((s) => s.superstep > (savedBefore?.checkpoint.superstep ?? -1))
          .map((s) => s.nodeId),
        morningReportPath: join(orch.missionDir, "MORNING_REPORT.md")
      },
      null,
      2
    )
  );
}

async function runChild() {
  const config = loadConfig({ env: { ...process.env, CHAOS_ARMED: "true" } });
  const orch = new MissionOrchestrator(config, MISSION_ID, {
    modelProvider: createDrillModel({ hangOnAgent: "incident-commander" })
  });
  await orch.runCycle("Pull-the-plug live Docker chaos drill");
}

if (process.argv.includes("--child")) {
  await runChild();
} else {
  await runParent();
}
