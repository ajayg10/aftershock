# NIGHTSHIFT CHAOS LAB — Architecture

**Tagline:** _Break it safely. Understand why. Make it resilient._

## 1. System Overview

**NIGHTSHIFT CHAOS LAB** is an autonomous, crash-safe chaos engineering and incident-response platform built with TypeScript (Node.js 22.18+), **Future AGI / Omega** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`), **Sonar / Tirion CLI**, **SonarQube Cloud**, **Docker Compose**, and a **React + Vite + Tailwind CSS** control-room dashboard.

The platform runs controlled failure experiments against an isolated distributed demo application, collects correlated observability data, performs evidence-backed root-cause analysis, delegates targeted code fixes to **Tirion**, verifies fixes through automated regression tests, **SonarQube Cloud** quality gates, and repeat chaos experiments, and compiles an evidence-backed Morning Report.

```
+-----------------------------------------------------------------------------------+
|                        React + Vite + Tailwind Dashboard                          |
|  Mission Control | Topology | Experiment Lab | Observability | Incident Room      |
|  Recovery Verification | Mission History | Morning Report                         |
+-----------------------------------------+-----------------------------------------+
                                          | HTTP REST + SSE (/api/*)
+-----------------------------------------v-----------------------------------------+
|                       Control Plane API (`packages/control-api`)                  |
|  Mission lifecycle | Emergency Kill Switch | Live Metrics & Event Stream          |
+--------------------+----------------------------------------+---------------------+
                     |                                        |
+--------------------v--------------------+  +----------------v---------------------+
|   Omega Orchestrator                    |  |   Chaos Experiment Engine            |
|   (`packages/orchestrator`)             |  |   (`packages/chaos-engine`)          |
|                                         |  |                                      |
| - AgentWorkflowRunner + defineWorkflow  |  | - SafetyGuard (dry-run, allowlist,   |
| - SqliteWorkflowRunStore (checkpoints)  |  |   blast-radius, watchdog, kill)      |
| - SqliteMemoryStore (shared findings)   |  | - ProxyFaultAdapter                  |
| - 8 Specialized Omega Agents            |  | - DockerScopedAdapter                |
| - NightShiftRunner (6h autonomous loop) |  | - TelemetryCollector & Baseline Diff |
+---------+-----------------+-------------+  +----------------+---------------------+
          |                 |                                 |
          v                 v                                 v
+-----------------+ +---------------+     +-----------------------------------------+
| Tirion CLI      | | SonarQube     |     | Isolated Demo App (`docker-compose.yml`)|
| (`@omega/core`  | | Cloud         |     | Network: `nightshift_isolated`          |
| CommandSubagent | | (`@sonar/scan`|     |                                         |
| Runner)         | | + Web API)    |     | [Load Gen] -> [API Gateway :4001]       |
|                 | |               |     |                  |                      |
| Real headless   | | Quality Gate  |     |            [Chaos Proxy :4000]          |
| `tirion` worker | | & Issues API  |     |             /            \              |
+-----------------+ +---------------+     |   [User Service :4002]  [Order :4003]   |
                                          |             \            /              |
                                          |           [PostgreSQL :5432]            |
                                          +-----------------------------------------+
```

---

## 2. Monorepo Workspace Layout

The repository at `D:\Projects\aftershock` (`ajayg10/aftershock`) is organized as an npm workspaces TypeScript monorepo:

| Package / App | Path                    | Responsibility                                                                                                                                |
| ------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared        | `packages/shared`       | Canonical domain types, Zod/JSON schemas, structured JSONL logger, env loader, correlation ID helpers                                         |
| Demo App      | `packages/demo-app`     | Isolated distributed app (`api-gateway`, `user-service`, `order-service`, `postgres`, `chaos-proxy`, `load-generator`) + `docker-compose.yml` |
| Chaos Engine  | `packages/chaos-engine` | `SafetyGuard`, fault adapters, watchdog & rollback manager, `TelemetryCollector`, baseline-vs-chaos analyzer                                  |
| Integrations  | `packages/integrations` | Real `TirionWorker` (headless CLI + diff capture) and `SonarQubeClient` (`@sonar/scan` + SonarQube Cloud Web API)                             |
| Orchestrator  | `packages/orchestrator` | Omega 8-agent workflow (`defineWorkflow`, `AgentWorkflowRunner`), `SqliteWorkflowRunStore`, `SqliteMemoryStore`, `NightShiftRunner`           |
| Control API   | `packages/control-api`  | HTTP + Server-Sent Events (SSE) API server bridging the orchestrator, chaos engine, and dashboard                                             |
| Dashboard     | `apps/dashboard`        | React + Vite + Tailwind CSS dark engineering control-room web UI (8 screens)                                                                  |
| Run Logs      | `runs/`                 | Append-only JSONL execution logs, SQLite checkpoint/memory stores, snapshots, and generated Morning Reports                                   |

---

## 3. Core Data Flow (End-to-End Loop)

1. **Preflight & Baseline (`BaselineCollector` + `LoadGenerator`)**
   - `SafetyGuard` validates Docker Compose project isolation (`nightshift-chaos-lab`), container labels (`nightshift.isolated=true`), non-production target URLs (`127.0.0.1` / Compose internal DNS), and dry-run status.
   - Deterministic `load-generator` runs synthetic traffic (`GET /users/:id`, `POST /orders`, `GET /orders/:id`) with unique `X-Request-Id` and `X-Correlation-Id` headers.
   - `TelemetryCollector` records healthy baseline metrics (RPS, error rate, p50/p95/p99 latency, service `/health` & `/ready`, PostgreSQL row invariants, CPU/memory usage) and persists `baseline.json`.

2. **Mission & Experiment Planning (`Mission Controller` → `Scenario Planner`)**
   - `Mission Controller` initializes a mission in `SqliteWorkflowRunStore`, verifies mission budget and time remaining, and invokes `Scenario Planner`.
   - `Scenario Planner` reads the service topology, baseline telemetry, and prior experiment memory from `SqliteMemoryStore`, and selects the next safe, non-redundant experiment (e.g., `db-unavailable`, `api-latency`, `network-jitter`, `service-restart`, `resource-pressure`, or `sequential-chain`).

3. **Controlled Failure Injection (`Chaos Operator`)**
   - `Chaos Operator` requests approval from `SafetyGuard` (checks active fault count == 0, duration ≤ max ceiling, blast radius ≤ limit, dry-run unlocked).
   - Fault is injected via `ProxyFaultAdapter` (HTTP control plane on `chaos-proxy`) or `DockerScopedAdapter` (labeled container pause/restart/stress).
   - Watchdog timer arms automatically for `durationMs + graceMs`; any manual `emergency-stop`, timeout, or crash triggers immediate rollback.

4. **Observability & Evidence Correlation (`Observability Agent`)**
   - During and after the fault window (including recovery window), `TelemetryCollector` streams service metrics, HTTP status distributions, dependency failure counts, container stats, and structured logs tagged with `correlationId` and `experimentId`.
   - `Observability Agent` computes baseline-vs-chaos deltas, calculates exact recovery time (`timeToRecoverMs`), checks PostgreSQL synthetic data integrity, and produces a structured `ObservationPacket`.

5. **Root-Cause Diagnosis (`Incident Commander`)**
   - `Incident Commander` analyzes `ObservationPacket`, distinguishes **confirmed findings** (backed by log/metric evidence) from **hypotheses**, assigns severity (`critical|high|medium|low`) and confidence (`0.0–1.0`), and emits a `RecoveryTask` specification (or closes as resilient if error/latency budgets held).

6. **Autonomous Recovery (`Recovery Engineer` + Tirion)**
   - `Recovery Engineer` invokes `TirionWorker` (real `tirion` CLI in headless mode via Omega `CommandSubagentRunner` / `LocalSandbox`) passing the root-cause evidence, relevant logs, and target files inside the workspace.
   - Captures actual `git diff`, Tirion session ID, execution logs, and modified files. Never marks its own fix as verified.
   - If Tirion cannot produce a clean diff or exits non-zero, the incident is recorded as `unresolved`.

7. **Independent Verification (`Verification Agent` + Tests + SonarQube Cloud)**
   - `Verification Agent` runs:
     1. Unit and integration regression test suites (`npm test`).
     2. Real `@sonar/scan` static analysis against SonarQube Cloud (`https://sonarcloud.io`), then polls `GET /api/qualitygates/project_status` and `GET /api/issues/search`.
     3. Rebuilds/restarts affected isolated demo container(s) and repeats the **exact original chaos experiment** under equivalent load conditions.
   - Computes before-vs-after comparison (error rate, p95 latency, recovery time, failed requests, tests pass/fail, SonarQube Quality Gate `OK`/`ERROR`).
   - Only marks recovery `verified` if tests pass, SonarQube Quality Gate is `OK` (with zero new blockers/vulnerabilities), and chaos replay meets improvement thresholds.

8. **Checkpointing & Reporting (`Morning Reporter`)**
   - Every Omega workflow superstep emits `workflow.checkpointed`, persisted atomically via `SqliteWorkflowRunStore` and `runs/<missionId>/checkpoint.json`.
   - `Morning Reporter` compiles `MORNING_REPORT.md` and `morning-report.json` linking every claim to concrete experiment IDs, telemetry snapshots, git diffs, test logs, and SonarQube analysis IDs.

---

## 4. Sponsor Integration Architecture

### 4.1 Future AGI / Omega (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`)

- **Agent Definitions:** Built with `agent()` / `AgentSpec` and `tool()` from `@future-agi/omega-core`.
- **Workflow & Handoffs:** Built with `defineWorkflow()`, `inputStep()`, `agentStep()`, `toolStep()`, `decisionStep()`, `outputStep()`, `workflowEdge()`, and executed by `AgentWorkflowRunner` (plus `app.run(..., { maxHandoffs })` / `OMEGA_HANDOFF_TOOL_NAME` for dynamic specialist routing).
- **Model Routing:** Uses `createProviderFromModel()` / `gatewayModel()` configured via environment variables (no hardcoded keys).
- **Crash-Safe Persistence:** Uses `SqliteWorkflowRunStore.open(dbPath)` + `onEvent` handler listening for `workflow.checkpointed` and resuming with `runner.resume(workflow, { input }, { checkpoint })`.
- **Memory & Governance:** Uses `SqliteMemoryStore` with explicit agent `MemoryPolicy` (`enabled: true`, `scopes: ["session", "workspace", "agent"]`, `writeUserMessages: true`, `writeAssistantMessages: true`) and `SqliteOmegaAuditLogStore`.
- **CLI Subagent Supervision:** Uses Omega `CommandSubagentRunner` / `SubagentSupervisor` / `LocalSandbox` (`inheritEnv: false` + explicit allowlisted env) to run Tirion securely.

### 4.2 Sonar / Tirion

- Invoked programmatically via `tirion --prompt "<structured-task>" --format result-json --cd <repo> --prompt-permission-mode fail-on-ask` (and `--mode ask` for read-only analysis).
- Guided by workspace context and evidence files under `runs/<missionId>/tasks/`.
- Produces real file edits verified by `git status --porcelain` and `git diff`.

### 4.3 SonarQube Cloud

- Configured in `sonar-project.properties` (`sonar.host.url=https://sonarcloud.io`, `sonar.organization`, `sonar.projectKey`).
- Executed via `@sonar/scan` (`npx @sonar/scan` / `scan()` ESM API) locally and in GitHub Actions.
- Inspected programmatically via SonarQube Cloud Web API (`Authorization: Basic <base64(SONAR_TOKEN + ':')>`):
  - `GET /api/qualitygates/project_status?projectKey=...&branch=...`
  - `GET /api/issues/search?projectKeys=...&resolved=false`
  - `GET /api/measures/component?component=...&metricKeys=...`

---

## 5. Persistence & Artifact Storage

All runtime state is persisted under `D:\Projects\aftershock\runs\<missionId>\`:

- `workflow.sqlite` — Omega `SqliteWorkflowRunStore` checkpoints & step history
- `memory.sqlite` — Omega `SqliteMemoryStore` cross-step incident & experiment memory
- `audit.sqlite` — Omega `SqliteOmegaAuditLogStore` tamper-evident event log
- `checkpoint.json` — Latest atomic crash-recovery pointer (written via temp-file + `renameSync`)
- `mission.log.jsonl` — Append-only timestamped structured execution events
- `baseline.json` — Pre-chaos baseline telemetry & data-integrity snapshot
- `experiments/<expId>.json` — Full experiment spec, telemetry series, before/after diff, rollback receipt
- `tasks/<taskId>/` — Incident evidence packet, Tirion stdout/JSON, `fix.patch`, test output, SonarQube report
- `MORNING_REPORT.md` & `morning-report.json` — Final mission deliverables
