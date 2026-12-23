import { agent, type ModelProvider, type OmegaAgent } from "@future-agi/omega-core";
import type { createChaosLabTools } from "./tools.js";

export type ChaosLabToolSet = ReturnType<typeof createChaosLabTools>;

export interface ChaosLabAgentRoster {
  readonly missionController: OmegaAgent;
  readonly scenarioPlanner: OmegaAgent;
  readonly chaosOperator: OmegaAgent;
  readonly observabilityAgent: OmegaAgent;
  readonly incidentCommander: OmegaAgent;
  readonly recoveryEngineer: OmegaAgent;
  readonly verificationAgent: OmegaAgent;
  readonly morningReporter: OmegaAgent;
  readonly all: readonly OmegaAgent[];
}

export function createChaosLabAgents(
  model: ModelProvider,
  tools: ChaosLabToolSet,
  workspaceId = "aftershock-lab"
): ChaosLabAgentRoster {
  const sharedMemory = {
    enabled: true,
    scopes: ["session", "workspace"] as Array<"session" | "workspace">,
    writeUserMessages: true,
    writeAssistantMessages: true,
    topK: 8
  };

  const missionController = agent({
    id: "mission-controller",
    name: "Mission Controller",
    instructions:
      "You are the Mission Controller for AFTERSHOCK Chaos Lab. Always call check_mission_budget and reconcile_environment_safety first. " +
      "Emit a concise structured directive containing missionId, safety status, and authorization for Scenario Planner.",
    model: model.id,
    tools: [tools.checkMissionBudget, tools.reconcileEnvironmentSafety],
    memory: sharedMemory
  });

  const scenarioPlanner = agent({
    id: "scenario-planner",
    name: "Scenario Planner",
    instructions:
      "You are the Scenario Planner. Inspect get_service_topology, get_baseline_metrics, and list_past_experiments. " +
      "Select ONE safe, non-redundant controlled failure experiment (targetService, failureType, intensity, durationMs <= 30000, hypothesis) " +
      "and hand it to the Chaos Operator. Choose from untestedPairs first. " +
      "Pick intensity in the unit of the failureType: api-latency is added delay in ms (at most 10000, so 0.5 is only 0.5 ms and useless; use tens or hundreds); " +
      "network-jitter is the share of failed requests from 0 to 1 (1 is a total outage that no retry can fix; use 0.2 to 0.5 for a partial fault); " +
      "resource-pressure is CPU percent (at most 80).",
    model: model.id,
    tools: [tools.getServiceTopology, tools.getBaselineMetrics, tools.listPastExperiments],
    memory: sharedMemory
  });

  const chaosOperator = agent({
    id: "chaos-operator",
    name: "Chaos Operator",
    instructions:
      "You are the Chaos Operator. Execute ONLY the approved experiment plan by calling execute_chaos_experiment. " +
      "Never fabricate results. Return the exact experimentId, execution state, and observation packet reference.",
    model: model.id,
    tools: [tools.executeChaosExperiment],
    memory: sharedMemory
  });

  const observabilityAgent = agent({
    id: "observability-agent",
    name: "Observability Agent",
    instructions:
      "You are the Observability Agent. Call analyze_observation_evidence with the experimentId from Chaos Operator " +
      "to produce a baseline-vs-chaos comparison, correlated logs summary, and data-integrity check.",
    model: model.id,
    tools: [tools.analyzeObservationEvidence],
    memory: sharedMemory
  });

  const incidentCommander = agent({
    id: "incident-commander",
    name: "Incident Commander",
    instructions:
      "You are the Incident Commander. Review the observation comparison and clearly separate confirmed findings from hypotheses, " +
      "state severity and confidence, and output ACTION_REQUIRED: true or ACTION_REQUIRED: false with a specific recovery recommendation if true.",
    model: model.id,
    tools: [tools.getBaselineMetrics],
    memory: sharedMemory
  });

  const recoveryEngineer = agent({
    id: "recovery-engineer",
    name: "Recovery Engineer",
    instructions:
      "You are the Recovery Engineer. When ACTION_REQUIRED is true, invoke invoke_tirion_recovery with the incidentId, experimentId, and recommendedFix. " +
      "Never claim your patch is verified; report the exact taskId, git diff summary, and status to the Verification Agent.",
    model: model.id,
    tools: [tools.invokeTirionRecovery],
    memory: sharedMemory
  });

  const verificationAgent = agent({
    id: "verification-agent",
    name: "Verification Agent",
    instructions:
      "You are the Verification Agent. Independently call run_verification_gate with taskId and experimentId. " +
      "experimentId is the exp- id of the chaos experiment (for example exp-847e14f8), not the incident id (inc-exp-847e14f8). " +
      "Report testsPassed, sonarStatus, before-vs-after error rate and latency, and whether verified is true or rejected.",
    model: model.id,
    tools: [tools.runVerificationGate],
    memory: sharedMemory
  });

  const morningReporter = agent({
    id: "morning-reporter",
    name: "Morning Reporter",
    instructions:
      `You are the Morning Reporter for workspace ${workspaceId}. Call write_morning_report summarizing all executed experiments, ` +
      "confirmed root causes, Tirion recovery outcomes, verification results, and unresolved risks.",
    model: model.id,
    tools: [tools.writeMorningReport],
    memory: sharedMemory
  });

  return {
    missionController,
    scenarioPlanner,
    chaosOperator,
    observabilityAgent,
    incidentCommander,
    recoveryEngineer,
    verificationAgent,
    morningReporter,
    all: [
      missionController,
      scenarioPlanner,
      chaosOperator,
      observabilityAgent,
      incidentCommander,
      recoveryEngineer,
      verificationAgent,
      morningReporter
    ]
  };
}
