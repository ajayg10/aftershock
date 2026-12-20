import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from "node:fs";
import { join } from "node:path";
import {
  agentStep,
  createOmega,
  defineWorkflow,
  inputStep,
  outputStep,
  workflowEdge,
  type AgentWorkflowCheckpoint,
  type AgentWorkflowRunOutput,
  type AgentWorkflowStepResult,
  type AgentWorkflowStreamEvent,
  type ModelProvider,
  type OmegaWorkflow
} from "@future-agi/omega-core";
import type { AppConfig } from "@aftershock/shared";
import { ChaosEngine } from "@aftershock/chaos-engine";
import {
  SonarQubeClient,
  TirionWorker,
  openOmegaMissionStores,
  resolveOmegaModelProvider
} from "@aftershock/integrations";
import { TelemetryCollector } from "@aftershock/observability";
import { createChaosLabAgents, type ChaosLabAgentRoster } from "./agents.js";
import { createChaosLabTools, type MissionToolContext } from "./tools.js";

export interface SavedMissionCheckpoint {
  readonly missionId: string;
  readonly workflowRunId: string;
  readonly savedAt: string;
  readonly checkpoint: AgentWorkflowCheckpoint;
  readonly steps: readonly AgentWorkflowStepResult[];
  readonly checkpoints: readonly AgentWorkflowCheckpoint[];
}

export function buildChaosMissionWorkflow(roster: ChaosLabAgentRoster): OmegaWorkflow {
  return defineWorkflow({
    id: "aftershock-chaos-mission",
    name: "AFTERSHOCK Autonomous Chaos & Recovery Mission",
    steps: [
      inputStep("input"),
      agentStep("mission_controller", roster.missionController, {
        input: "{{input}}"
      }),
      agentStep("scenario_planner", roster.scenarioPlanner, {
        input: "Mission Controller Directive:\n{{nodes.mission_controller.content}}"
      }),
      agentStep("chaos_operator", roster.chaosOperator, {
        input: "Approved Scenario Plan:\n{{nodes.scenario_planner.content}}"
      }),
      agentStep("observability_agent", roster.observabilityAgent, {
        input: "Chaos Execution Receipt:\n{{nodes.chaos_operator.content}}"
      }),
      agentStep("incident_commander", roster.incidentCommander, {
        input: "Observability Evidence:\n{{nodes.observability_agent.content}}"
      }),
      agentStep("recovery_engineer", roster.recoveryEngineer, {
        input: "Incident Diagnosis:\n{{nodes.incident_commander.content}}"
      }),
      agentStep("verification_agent", roster.verificationAgent, {
        input:
          "Recovery Attempt:\n{{nodes.recovery_engineer.content}}\n\n" +
          "Original Diagnosis:\n{{nodes.incident_commander.content}}"
      }),
      agentStep("morning_reporter", roster.morningReporter, {
        input:
          "Verification Outcome:\n{{nodes.verification_agent.content}}\n\n" +
          "Incident Diagnosis:\n{{nodes.incident_commander.content}}"
      }),
      outputStep("final", { inputFrom: "nodes.morning_reporter.content" })
    ],
    edges: [
      workflowEdge("input", "mission_controller"),
      workflowEdge("mission_controller", "scenario_planner"),
      workflowEdge("scenario_planner", "chaos_operator"),
      workflowEdge("chaos_operator", "observability_agent"),
      workflowEdge("observability_agent", "incident_commander"),
      workflowEdge("incident_commander", "recovery_engineer"),
      workflowEdge("recovery_engineer", "verification_agent"),
      workflowEdge("verification_agent", "morning_reporter"),
      workflowEdge("morning_reporter", "final")
    ]
  });
}

export class MissionOrchestrator {
  readonly missionDir: string;
  readonly chaosEngine: ChaosEngine;
  readonly telemetry: TelemetryCollector;
  readonly tirion: TirionWorker;
  readonly sonar: SonarQubeClient;
  private readonly logFile: string;
  private readonly checkpointFile: string;
  private readonly checkpointsLogFile: string;

  constructor(
    private readonly config: AppConfig,
    readonly missionId: string,
    private readonly options: {
      readonly modelProvider?: ModelProvider;
      readonly missionDurationMs?: number;
    } = {}
  ) {
    this.missionDir = join(config.RUNS_DIR, "missions", missionId);
    mkdirSync(this.missionDir, { recursive: true });
    this.logFile = join(this.missionDir, "mission.log.jsonl");
    this.checkpointFile = join(this.missionDir, "checkpoint.json");
    this.checkpointsLogFile = join(this.missionDir, "checkpoints.jsonl");
    this.chaosEngine = new ChaosEngine(config);
    this.telemetry = new TelemetryCollector(config);
    this.tirion = new TirionWorker(config);
    this.sonar = new SonarQubeClient(config);
  }

  appendLog(event: string, data?: Record<string, unknown>): void {
    appendFileSync(
      this.logFile,
      `${JSON.stringify({ timestamp: new Date().toISOString(), missionId: this.missionId, event, ...(data ?? {}) })}\n`
    );
  }

  readSavedCheckpoint(): SavedMissionCheckpoint | undefined {
    if (!existsSync(this.checkpointFile)) return undefined;
    return JSON.parse(readFileSync(this.checkpointFile, "utf8")) as SavedMissionCheckpoint;
  }

  private createEventSaver(
    workflowRunsSave: (cp: AgentWorkflowCheckpoint, runId: string) => void
  ): (event: AgentWorkflowStreamEvent) => void {
    const steps: AgentWorkflowStepResult[] = [];
    const checkpoints: AgentWorkflowCheckpoint[] = [];

    return (event) => {
      if (event.kind === "workflow.step.finished" && event.step) {
        steps.push(event.step);
        this.appendLog("workflow_step_finished", {
          nodeId: event.nodeId,
          superstep: event.step.superstep,
          status: event.step.status
        });
      }
      if (event.kind === "workflow.checkpointed" && event.checkpoint) {
        checkpoints.push(event.checkpoint);
        const payload: SavedMissionCheckpoint = {
          missionId: this.missionId,
          workflowRunId: event.workflowRunId,
          savedAt: new Date().toISOString(),
          checkpoint: event.checkpoint,
          steps: [...steps],
          checkpoints: [...checkpoints]
        };
        const tmp = `${this.checkpointFile}.tmp`;
        writeFileSync(tmp, JSON.stringify(payload, null, 2));
        renameSync(tmp, this.checkpointFile);
        appendFileSync(
          this.checkpointsLogFile,
          `${JSON.stringify({
            timestamp: payload.savedAt,
            superstep: event.checkpoint.superstep,
            phase: event.checkpoint.phase,
            completedNodeIds: event.checkpoint.completedNodeIds,
            nextNodeIds: event.checkpoint.nextNodeIds
          })}\n`
        );
        workflowRunsSave(event.checkpoint, event.workflowRunId);
      }
    };
  }

  private async setupOmegaApp(missionStartedAtMs: number) {
    const stores = await openOmegaMissionStores(this.missionDir);
    const model = this.options.modelProvider ?? resolveOmegaModelProvider(this.config);
    const toolCtx: MissionToolContext = {
      missionId: this.missionId,
      missionDir: this.missionDir,
      config: this.config,
      chaosEngine: this.chaosEngine,
      telemetry: this.telemetry,
      tirion: this.tirion,
      sonar: this.sonar,
      missionStartedAtMs,
      missionDurationMs: this.options.missionDurationMs ?? 6 * 60 * 60 * 1000,
      appendLog: (e, d) => this.appendLog(e, d)
    };
    const tools = createChaosLabTools(toolCtx);
    const roster = createChaosLabAgents(model, tools, "aftershock-lab");
    const workflow = buildChaosMissionWorkflow(roster);
    const app = createOmega({
      providers: [model],
      memory: stores.memory,
      agents: [...roster.all]
    });

    return { stores, workflow, app };
  }

  async runCycle(prompt: string, signal?: AbortSignal): Promise<AgentWorkflowRunOutput> {
    const startedMs = Date.now();
    this.appendLog("mission_cycle_started", { prompt });
    const { stores, workflow, app } = await this.setupOmegaApp(startedMs);

    try {
      const onEvent = this.createEventSaver((cp, runId) => {
        this.appendLog("checkpoint_persisted", {
          workflowRunId: runId,
          superstep: cp.superstep,
          completedNodeIds: cp.completedNodeIds,
          nextNodeIds: cp.nextNodeIds
        });
      });

      const result = await app.runWorkflow(workflow, prompt, {
        sessionId: this.missionId,
        workspaceId: "aftershock-lab",
        userId: "aftershock-operator",
        onEvent,
        ...(signal ? { signal } : {})
      });

      await stores.workflowRuns.save({
        workflow: workflow.workflow,
        input: { input: prompt, sessionId: this.missionId, workspaceId: "aftershock-lab" },
        run: result
      });

      this.appendLog("mission_cycle_finished", {
        status: result.status,
        supersteps: result.supersteps
      });
      return result;
    } finally {
      stores.close();
    }
  }

  async resumeFromCheckpoint(signal?: AbortSignal): Promise<AgentWorkflowRunOutput> {
    const saved = this.readSavedCheckpoint();
    if (!saved) {
      throw new Error(`No saved checkpoint found for mission '${this.missionId}'`);
    }

    const reconciled = await this.chaosEngine.reconcileOnBoot();
    this.appendLog("mission_resumed_from_checkpoint", {
      previousWorkflowRunId: saved.workflowRunId,
      superstep: saved.checkpoint.superstep,
      completedNodeIds: saved.checkpoint.completedNodeIds,
      nextNodeIds: saved.checkpoint.nextNodeIds,
      reconciledExperiments: reconciled.reconciledIds
    });

    const { stores, workflow, app } = await this.setupOmegaApp(Date.now());
    try {
      const onEvent = this.createEventSaver((cp, runId) => {
        this.appendLog("checkpoint_persisted", {
          workflowRunId: runId,
          superstep: cp.superstep,
          completedNodeIds: cp.completedNodeIds,
          nextNodeIds: cp.nextNodeIds
        });
      });

      const input = (saved.checkpoint.state.input as string) ?? "Resume chaos mission";
      const result = await app.resumeWorkflow(workflow, input, {
        checkpoint: saved.checkpoint,
        previousSteps: saved.steps,
        previousCheckpoints: saved.checkpoints,
        sessionId: this.missionId,
        workspaceId: "aftershock-lab",
        userId: "aftershock-operator",
        onEvent,
        ...(signal ? { signal } : {})
      });

      await stores.workflowRuns.save({
        workflow: workflow.workflow,
        input: { input, sessionId: this.missionId, workspaceId: "aftershock-lab" },
        run: result,
        metadata: { resumedFromWorkflowRunId: saved.workflowRunId }
      });

      this.appendLog("mission_resume_finished", {
        status: result.status,
        supersteps: result.supersteps
      });
      return result;
    } finally {
      stores.close();
    }
  }
}
