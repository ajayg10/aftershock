# NIGHTSHIFT CHAOS LAB — Agent Design & Handoff Protocol

This document defines the 8 autonomous agents orchestrated by **Future AGI / Omega** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`), their strict tool permissions, structured handoff payloads, memory policies, and failure handling.

---

## 1. Orchestration Pattern

The agent team is NOT 8 isolated LLM calls. It runs as a governed **Omega Directed Workflow Graph** (`defineWorkflow` + `AgentWorkflowRunner`) combined with explicit tool-mediated handoffs (`OMEGA_HANDOFF_TOOL_NAME` where dynamic routing is needed) and shared typed state persisted at every superstep via `SqliteWorkflowRunStore`.

```
  [inputStep]
       |
       v
  [1. Mission Controller] <---------------------------------------------+
       |  (MissionState + Budget + Safety Clearance)                    |
       v                                                                |
  [2. Scenario Planner]                                                 |
       |  (ExperimentPlan)                                              |
       v                                                                |
  [3. Chaos Operator] ---> [SafetyGuard & Rollback Watchdog]            |
       |  (ExperimentExecutionReceipt)                                  |
       v                                                                |
  [4. Observability Agent]                                              |
       |  (ObservationPacket: logs, metrics, baseline delta)            |
       v                                                                |
  [5. Incident Commander]                                               |
       |  (IncidentDiagnosis: confirmed vs hypothesis, severity)        |
       +--- (no actionable issue / resilient) --------------------------+
       |  (confirmed issue -> RecoveryTask)                             |
       v                                                                |
  [6. Recovery Engineer] ---> [Tirion CLI (CommandSubagentRunner)]      |
       |  (RecoveryPatchResult: git diff, sessionId, exitCode)          |
       +--- (Tirion failed / empty diff -> mark unresolved) ------------+
       |                                                                |
       v                                                                |
  [7. Verification Agent] ---> [Tests + @sonar/scan + Replay Chaos]     |
       |  (VerificationVerdict: verified | rejected)                    |
       +--- (cycle budget remaining) -----------------------------------+
       |
       | (budget exhausted / mission complete / kill requested)
       v
  [8. Morning Reporter] ---> [MORNING_REPORT.md + morning-report.json]
       |
       v
  [outputStep]
```

---

## 2. Agent Specifications

### 2.1 Mission Controller (`mission-controller`)

- **Role:** Overnight mission orchestrator, budget enforcer, and safety gatekeeper.
- **Responsibilities:**
  - Initializes mission state (`missionId`, target budget, `endAt`, safety mode).
  - Reconciles interrupted checkpoints on restart (cleans stale faults, skips completed steps).
  - Enforces per-cycle and total mission budgets (time, max experiments, max Tirion invocations).
  - Gates transitions between cycles and triggers `Morning Reporter` when complete or stopped.
- **Omega Tools:** `check_mission_budget`, `reconcile_environment_safety`, `record_mission_event`
- **Memory Policy:** `enabled: true`, `scopes: ["session", "workspace"]`, `writeUserMessages: true`, `writeAssistantMessages: true`
- **Handoff Output (`MissionDirective`):** `{ missionId, cycleIndex, remainingBudgetMs, environmentStatus, approvedNextStep }`

### 2.2 Scenario Planner (`scenario-planner`)

- **Role:** Chaos experiment architect.
- **Responsibilities:**
  - Reads service topology, baseline metrics, and prior experiments from `SqliteMemoryStore` so it never repeats identical redundant experiments without reason.
  - Selects the next failure type (`db-unavailable`, `api-latency`, `network-jitter`, `service-restart`, `resource-pressure`, or `sequential-chain`), target service, intensity, and duration strictly within `SAFETY.md` bounds.
- **Omega Tools:** `get_service_topology`, `get_baseline_metrics`, `list_past_experiments`
- **Handoff Output (`ExperimentPlan`):** `{ experimentId, targetService, failureType, intensity, durationMs, hypothesis, safetyLimits, rollbackAction }`

### 2.3 Chaos Operator (`chaos-operator`)

- **Role:** Controlled fault executor.
- **Responsibilities:**
  - Submits `ExperimentPlan` to `SafetyGuard.authorize()` (blocks if dry-run unless explicitly armed, or if any fault is active).
  - Triggers fault injection via `ProxyFaultAdapter` or `DockerScopedAdapter`.
  - Monitors execution window and ensures automatic rollback executes before returning.
  - Never executes arbitrary shell commands or touches host-level networking.
- **Omega Tools:** `authorize_and_start_experiment`, `await_experiment_window`, `stop_and_rollback_experiment`
- **Handoff Output (`ExperimentReceipt`):** `{ experimentId, status, startedAt, endedAt, rollbackVerified, dryRun, faultEvents }`

### 2.4 Observability Agent (`observability-agent`)

- **Role:** Telemetry collector and anomaly correlator.
- **Responsibilities:**
  - Queries `TelemetryCollector` for the experiment window + recovery tail (`[startedAt - 10s, endedAt + 30s]`).
  - Aggregates HTTP status codes, p50/p95/p99 latency, error rate, failed dependency calls, Docker CPU/mem stats, and correlation-ID log traces.
  - Runs PostgreSQL data-integrity assertions (no orphaned orders, no negative balances).
  - Computes exact baseline-vs-chaos deltas and recovery duration.
- **Omega Tools:** `collect_experiment_telemetry`, `compare_baseline_vs_chaos`, `check_data_integrity`, `query_correlated_logs`
- **Handoff Output (`ObservationPacket`):** `{ experimentId, correlationIds, baselineSummary, chaosSummary, recoveryTimeMs, affectedServices, dataIntegrityOk, anomalies, rawEvidencePaths }`

### 2.5 Incident Commander (`incident-commander`)

- **Role:** Root-cause analyst and severity triager.
- **Responsibilities:**
  - Evaluates `ObservationPacket` against SLO thresholds (error rate spike, cascading timeout, unhandled 500s, slow recovery).
  - Separates **confirmed findings** (directly observed in telemetry/logs) from **hypotheses**.
  - Assigns `severity` (`critical | high | medium | low`) and `confidence` (`0.0–1.0`).
  - Decides whether code remediation is warranted and produces a concrete `RecoveryTask` with target files, root cause, and acceptance criteria.
- **Omega Tools:** `inspect_service_source`, `recall_prior_incidents`, `create_recovery_task`
- **Handoff Output (`IncidentDiagnosis`):** `{ incidentId, experimentId, confirmedFindings, hypotheses, affectedServices, severity, confidence, actionRequired, recoveryTask? }`

### 2.6 Recovery Engineer (`recovery-engineer`)

- **Role:** Autonomous code remediation worker powered by **Tirion**.
- **Responsibilities:**
  - Receives `RecoveryTask` from `Incident Commander`.
  - Checks out/records clean git baseline ref before editing.
  - Invokes `TirionWorker` (`tirion --prompt ... --format result-json --prompt-permission-mode fail-on-ask`) via Omega `CommandSubagentRunner` with full root-cause evidence, target file paths, and requirement to add regression tests.
  - Captures actual `git diff`, changed file list, Tirion stdout/JSON, and session ID.
  - **Strict Governance Rule:** May NEVER mark its own patch as verified; always hands off to `Verification Agent`. If Tirion fails or produces an empty/unsafe diff, reverts dirty working changes and marks the incident `unresolved`.
- **Omega Tools:** `invoke_tirion_fix`, `capture_git_diff`, `revert_unverified_patch`
- **Handoff Output (`RecoveryAttempt`):** `{ taskId, incidentId, tirionSessionId, exitCode, patchPath, filesChanged, diffSummary, status: "ready_for_verification" | "failed_to_patch" }`

### 2.7 Verification Agent (`verification-agent`)

- **Role:** Independent quality, SonarQube, and chaos-replay gatekeeper.
- **Responsibilities:**
  - Executes automated unit + integration regression tests (`npm test`).
  - Executes `@sonar/scan` against SonarQube Cloud and inspects real results via `GET /api/qualitygates/project_status` and `GET /api/issues/search`.
  - Rebuilds/restarts affected isolated demo service container(s) so the patched code is live.
  - Re-runs the **exact original `ExperimentPlan`** under equivalent synthetic load.
  - Computes before-vs-after metrics (`errorRateDelta`, `p95LatencyDeltaMs`, `recoveryTimeDeltaMs`, `failedRequestsDelta`).
  - Approves (`verified`) ONLY if all 3 gates pass: (1) tests pass, (2) SonarQube Quality Gate is `OK` with zero new bugs/vulnerabilities, (3) chaos replay demonstrates measurable resilience improvement without regressions. Otherwise marks `rejected` and triggers rollback of the unverified patch (or flags `unresolved` for Morning Report).
- **Omega Tools:** `run_regression_tests`, `run_sonarqube_scan_and_check`, `rebuild_demo_service`, `replay_chaos_experiment`, `compute_before_after_comparison`, `rollback_git_patch`
- **Handoff Output (`VerificationResult`):** `{ taskId, incidentId, testsPassed, sonarQualityGate, sonarNewIssues, beforeMetrics, afterMetrics, verdict: "verified" | "rejected", rejectionReasons }`

### 2.8 Morning Reporter (`morning-reporter`)

- **Role:** Evidence-backed executive & engineering summarizer.
- **Responsibilities:**
  - Reads all persisted mission checkpoints, `ExperimentReceipt`s, `ObservationPacket`s, `IncidentDiagnosis`es, `RecoveryAttempt`s, `VerificationResult`s, and restart/reconciliation audit events.
  - Generates `MORNING_REPORT.md` and `morning-report.json` with clickable evidence references.
  - Explicitly surfaces unresolved risks, rejected fixes, and crash-recovery events without fabricating metrics.
- **Omega Tools:** `load_mission_ledger`, `write_morning_report`
- **Handoff Output (`MorningReportArtifact`):** `{ missionId, markdownPath, jsonPath, summaryStats }`

---

## 3. Inter-Agent State & Checkpointing Contract

- Every workflow transition runs as an Omega superstep inside `AgentWorkflowRunner`.
- `onEvent` captures `workflow.checkpointed` and atomically writes `checkpoint.json` (temp + rename) alongside `SqliteWorkflowRunStore`.
- All `ExperimentPlan`, `ObservationPacket`, `IncidentDiagnosis`, `RecoveryAttempt`, and `VerificationResult` objects are validated with Zod schemas before handoff.
- On process crash & restart (`runner.resume()`), completed supersteps are never re-executed; if the crash occurred during `chaos-operator` (`activeExperimentId != null`), `reconcileOnBoot()` rolls back any active fault injection immediately and records a `crash_reconciled` audit event before resuming.
