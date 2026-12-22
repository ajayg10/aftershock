export interface ServiceSample {
  service: "api-gateway" | "user-service" | "order-service" | "postgres";
  healthy: boolean;
  ready: boolean;
  requestCount: number;
  errorCount: number;
  errorRate: number;
  dependencyErrors: number;
  statusCodes: Record<string, number>;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  avgLatencyMs: number;
}

export interface ResourceSample {
  container: string;
  service: string;
  cpuPercent: number;
  memoryUsageMb: number;
  memoryLimitMb: number;
  memoryPercent: number;
}

export interface TelemetrySnapshot {
  timestamp: string;
  services: ServiceSample[];
  resources: ResourceSample[];
}

export interface ReadinessResponse {
  ready: boolean;
  environment: string;
  dryRunMode: boolean;
  killSwitchEngaged: boolean;
  activeExperimentId: string | null;
  runningMissionId: string | null;
  integrations: {
    omega: { package: string; modelConfigured: boolean };
    tirion: { available: boolean; binary: string; version?: string; error?: string };
    sonarqubeCloud: { configured: boolean; hostUrl: string; projectKey: string };
  };
}

export interface ExperimentRecord {
  plan: {
    experimentId: string;
    targetService: "api-gateway" | "user-service" | "order-service" | "postgres";
    failureType:
      | "db-unavailable"
      | "api-latency"
      | "network-jitter"
      | "service-restart"
      | "resource-pressure"
      | "sequential-chain";
    intensity: number;
    durationMs: number;
    hypothesis: string;
    rollbackAction: string;
  };
  state: string;
  dryRun: boolean;
  startedAt: string;
  endedAt?: string;
  rollbackVerified: boolean;
  events: Array<{ timestamp: string; event: string; detail?: string }>;
}

export interface MissionSummary {
  missionId: string;
  hasCheckpoint: boolean;
  hasMorningReport: boolean;
  taskCount: number;
  nightshiftSummary: {
    startedAt: string;
    endedAt: string;
    cyclesCompleted: number;
    cyclesFailed: number;
    aborted: boolean;
  } | null;
  checkpoint: {
    workflowRunId: string;
    savedAt: string;
    checkpoint: {
      superstep: number;
      phase: string;
      completedNodeIds: string[];
      nextNodeIds: string[];
    };
  } | null;
  morningReport: {
    missionId: string;
    generatedAt: string;
    executiveSummary: string;
    experimentsExecuted: number;
    experiments: Array<{
      id: string;
      targetService: string;
      failureType: string;
      state: string;
      dryRun: boolean;
      rollbackVerified: boolean;
    }>;
    unresolvedRisks: string[];
  } | null;
}

export interface MissionDetails {
  missionId: string;
  incidents: Array<{
    incidentId: string;
    experimentId: string;
    severity: string;
    confidence: number;
    actionRequired: boolean;
    confirmedFindings: string[];
    hypotheses: string[];
    comparison?: {
      targetService: string;
      failureType: string;
      baselineErrorRate: number;
      chaosErrorRate: number;
      baselineP95LatencyMs: number;
      chaosP95LatencyMs: number;
      answers: {
        whatFailed: string;
        affectedServices: string[];
        failureDurationMs: number;
        autoRecovered: boolean;
        recoveryTimeMs: number | null;
        dataIntegrityPreserved: boolean;
        supportingEvidence: string[];
      };
    };
  }>;
  verifications: Array<{
    taskId: string;
    experimentId?: string;
    fixApplied?: boolean;
    testsPassed: boolean;
    sonarStatus: string;
    sonarNewBugs: number;
    sonarNewVulnerabilities: number;
    beforeErrorRate: number;
    afterErrorRate: number;
    beforeP95LatencyMs: number;
    afterP95LatencyMs: number;
    beforeFailedRequests: number;
    afterFailedRequests: number;
    recoveryTimeMs: number | null;
    verified: boolean;
    rejectionReasons: string[];
  }>;
  tasks: Array<{
    taskId: string;
    experimentId?: string;
    durationMs?: number;
    exitCode?: number;
    sessionId?: string;
    finalText?: string;
    filesChanged?: string[];
    gitDiff?: string;
    succeeded?: boolean;
    errorMessage?: string;
  }>;
  logs: Array<{
    timestamp: string;
    event: string;
    [key: string]: unknown;
  }>;
  memoryEntries?: OmegaMemoryEntry[];
  morningReportMarkdown: string | null;
}

export interface OmegaMemoryEntry {
  id: string;
  scope: string;
  agentId: string | null;
  content: string;
  tags: string[];
  importance: number;
  createdAt: string;
}

export type VectorCellStatus =
  "VERIFIED_RESILIENT" | "ROLLED_BACK" | "INCIDENT_DETECTED" | "UNTESTED" | "NOT_APPLICABLE";

export interface FaultVectorCell {
  service: "api-gateway" | "user-service" | "order-service" | "postgres";
  failureType:
    | "db-unavailable"
    | "api-latency"
    | "network-jitter"
    | "service-restart"
    | "resource-pressure"
    | "sequential-chain";
  status: VectorCellStatus;
  experimentCount: number;
  latestExperimentId: string | null;
  avgErrorRate: number | null;
  maxP95LatencyMs: number | null;
  avgRecoveryTimeMs: number | null;
  lastTestedAt: string | null;
}

export interface ResilienceReport {
  generatedAt: string;
  scorecard: {
    overallScore: number;
    grade: "A+" | "A" | "B" | "C" | "D";
    faultCoveragePts: number;
    recoveryPts: number;
    dataIntegrityPts: number;
    verificationAndSonarPts: number;
    testedVectors: number;
    totalVectors: number;
    totalExperiments: number;
    verifiedRecoveries: number;
  };
  matrix: FaultVectorCell[];
}

export interface SonarStatusResponse {
  configured: boolean;
  projectKey: string;
  branch: string;
  status: string;
  openIssuesCount?: number;
  bugsCount?: number;
  vulnerabilitiesCount?: number;
  codeSmellsCount?: number;
  error?: string;
}

export interface Data {
  ready: ReadinessResponse | null;
  telemetry: TelemetrySnapshot | null;
  history: TelemetrySnapshot[];
  experiments: ExperimentRecord[];
  activeId: string | null;
  missions: MissionSummary[];
  mission: MissionSummary | undefined;
  details: MissionDetails | null;
  sonar: SonarStatusResponse | null;
  resilience: ResilienceReport | null;
  logs: LiveLog[];
  loaded: boolean;
  busy: boolean;
  act: (action: () => Promise<unknown>) => Promise<void>;
}

export interface LiveLog {
  service: string;
  timestamp: string;
  level: string;
  statusCode?: number;
  msg: string;
}

async function jsonFetch<T>(path: `/${string}`, init?: RequestInit): Promise<T> {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("://")) {
    throw new Error(`Invalid relative API path: ${path}`);
  }
  const resolved = new URL(path, window.location.origin);
  if (resolved.origin !== window.location.origin) {
    throw new Error("Cross-origin API request rejected");
  }
  const res = await fetch(`${resolved.pathname}${resolved.search}`, init);
  if (!res.ok) {
    const body = await res.text();
    let message = body || `HTTP ${res.status}`;
    try {
      message = (JSON.parse(body) as { error?: string }).error ?? message;
    } catch {
      message = body || `HTTP ${res.status}`;
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export const api = {
  getReady: () => jsonFetch<ReadinessResponse>("/ready"),
  getExperiments: () =>
    jsonFetch<{
      activeExperimentId: string | null;
      killSwitchEngaged: boolean;
      experiments: ExperimentRecord[];
    }>("/api/experiments"),
  startExperiment: (payload: Record<string, unknown>) =>
    jsonFetch<{ record: ExperimentRecord }>("/api/experiments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    }),
  stopExperiment: (id: string) =>
    jsonFetch<{ experiment: ExperimentRecord }>(`/api/experiments/${encodeURIComponent(id)}/stop`, {
      method: "POST"
    }),
  emergencyStop: (reason = "dashboard_emergency_stop") =>
    jsonFetch<{ stopped: boolean }>("/api/emergency-stop", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason })
    }),
  clearEmergencyStop: () =>
    jsonFetch<{ cleared: boolean }>("/api/emergency-stop/clear", { method: "POST" }),
  getMissions: () => jsonFetch<{ missions: MissionSummary[] }>("/api/missions"),
  getMissionDetails: (id: string) =>
    jsonFetch<MissionDetails>(`/api/missions/${encodeURIComponent(id)}/details`),
  startMission: (payload: {
    missionId?: string;
    durationHours?: number;
    maxCycles?: number;
    pauseSeconds?: number;
  }) =>
    jsonFetch<{ started: boolean; missionId: string }>("/api/missions/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    }),
  getEvidence: (id: string) =>
    jsonFetch<{ manifestSha256: string }>(`/api/missions/${encodeURIComponent(id)}/evidence`),
  getLogs: (limit = 60) => {
    const bounded = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 60)));
    return jsonFetch<{ logs: LiveLog[] }>(`/api/logs?limit=${bounded}`);
  },
  resumeMission: (id: string) =>
    jsonFetch<{ resuming: boolean; missionId: string }>(
      `/api/missions/${encodeURIComponent(id)}/resume`,
      { method: "POST" }
    ),
  getSonarStatus: () => jsonFetch<SonarStatusResponse>("/api/sonarqube/status"),
  getResilience: () => jsonFetch<ResilienceReport>("/api/resilience"),
  runBaseline: () => jsonFetch<Record<string, unknown>>("/api/baseline/run", { method: "POST" }),
  getDrill: () => jsonFetch<{ running: boolean; error: string | null }>("/api/drill"),
  runDrill: () => jsonFetch<{ started: boolean }>("/api/drill", { method: "POST" })
};
