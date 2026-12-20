# NIGHTSHIFT CHAOS LAB — Implementation Plan

This phased implementation plan follows the Master Build Specification strictly phase by phase. Each phase ends with a verified working build, automated tests, and a git commit.

---

## Phase 0 — Research, Architecture & Planning (Current)

- [x] Inspect target workspace (`D:\Projects\aftershock` (`ajayg10/aftershock`)) and local toolchain (Node `v24.14.1`, npm `11.11.0`, Docker `29.10.2`, Git `2.53.0`, `gh` CLI).
- [x] Inspect official Future AGI / Omega repository (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory` v1.8.3), SDK surface, `SqliteWorkflowRunStore`, `SqliteMemoryStore`, `AgentWorkflowRunner`, and cookbooks (`39-crash-safe-workflow`, `41-nightly-scheduled-agent`, `44-crash-recovering-governed-process`, `45-triage-handoff-desk`, `46-planner-solver-verifier-team`, `51-governed-crew-roster`, `52-supervise-cli-subagents`).
- [x] Research Sonar / Tirion headless CLI (`--prompt`, `--format result-json`, `--cd`, `--mode`, `--prompt-permission-mode`, `TIRION_VORTEX_*`) and SonarQube Cloud (`@sonar/scan`, `/api/qualitygates/project_status`, `/api/issues/search`, `/api/measures/component`).
- [x] Create `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md`, `SAFETY.md`, and `AGENT_DESIGN.md`.
- [ ] Present Phase 0 architecture & plan and confirm sponsor CLI/credential readiness before Phase 1 execution.

---

## Phase 1 — Project Foundation & Sponsor Setup

- Initialize git repository and npm workspaces TypeScript project (`tsconfig.base.json`, ESLint, Prettier, Vitest / `node:test`).
- Install `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`, `@sonar/scan`, `zod`, `express` (or `fastify`), `pino`.
- Create `.env.example`, `.gitignore`, `sonar-project.properties`, `README.md`, and `.github/workflows/ci.yml`.
- Implement `packages/shared` (env validation, structured logger, correlation ID utilities) and initial `packages/integrations` (`TirionWorker`, `SonarQubeClient`, Omega smoke wiring).
- Implement `packages/control-api` health-check endpoint (`GET /health`, `GET /ready`) and verify build + lint + unit tests + initial SonarQube Cloud check.

---

## Phase 2 — Isolated Demo Application

- Build `packages/demo-app` with 4 services + controlled proxy + load generator:
  1. `api-gateway` (:4001)
  2. `user-service` (:4002)
  3. `order-service` (:4003)
  4. `postgres` (:5432, synthetic schema & seed data)
  5. `chaos-proxy` (:4000, internal HTTP routing + authenticated `/_chaos/*` fault control plane)
  6. `load-generator` (deterministic traffic with `X-Request-Id` & `X-Correlation-Id`)
- Add `docker-compose.yml` with strict container labels (`nightshift.isolated=true`), resource caps (`mem_limit: 256m`, `cpus: "0.50"`), and healthchecks.
- Add `/health`, `/ready`, `/metrics`, and structured JSON logging to every service.
- Run baseline integration tests and generate a real `baseline.json` report proving healthy normal operation.

---

## Phase 3 — Chaos Experiment Engine

- Implement `packages/chaos-engine`:
  - `SafetyGuard` (environment allowlist, dry-run default, ceiling enforcement, cooldowns).
  - `ProxyFaultAdapter` (`api-latency`, `network-jitter`, `db-unavailable` proxy mode).
  - `DockerScopedAdapter` (`service-restart`, labeled `postgres` pause/unpause, bounded `resource-pressure` CPU/memory stress within cgroup caps).
  - Sequential chain executor (`sequential-chain`) with LIFO rollback stack.
  - Watchdog timers, `POST /api/emergency-stop`, automatic rollback, and persistent experiment history.
- Test every experiment type, timeout rollback, and emergency stop against the live Docker Compose stack.

---

## Phase 4 — Observability & Evidence Collection

- Implement `TelemetryCollector` polling `/metrics`, `/health`, `/ready`, Docker container stats, and correlation-ID log streams.
- Implement `BaselineComparator` computing error rate delta, p50/p95/p99 latency delta, recovery time, failed dependency calls, and PostgreSQL data-integrity checks.
- Verify real correlated telemetry packets are captured during live experiments.

---

## Phase 5 — Omega Autonomous Agent Team

- Implement all 8 agents in `packages/orchestrator` using `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`:
  1. `Mission Controller`
  2. `Scenario Planner`
  3. `Chaos Operator`
  4. `Observability Agent`
  5. `Incident Commander`
  6. `Recovery Engineer`
  7. `Verification Agent`
  8. `Morning Reporter`
- Wire them into a typed Omega `defineWorkflow` graph with `AgentWorkflowRunner`, `SqliteWorkflowRunStore`, and `SqliteMemoryStore`.
- Write integration tests verifying structured handoffs and memory persistence.

---

## Phase 6 — Autonomous Recovery with Tirion

- Connect `Recovery Engineer` to the real `tirion` CLI via `TirionWorker` / Omega `CommandSubagentRunner`.
- Include root-cause evidence packet, correlated logs, and target file hints in the structured prompt.
- Require Tirion to implement targeted resilience fixes (e.g., retry with exponential backoff, circuit breaker, timeout handling, graceful degradation, pool limits) AND regression tests.
- Capture real `git diff` + Tirion execution logs; handle unfixable failures as `unresolved`.

---

## Phase 7 — Before-and-After Verification

- Wire `Verification Agent` to run:
  1. Regression tests (`npm test`).
  2. `@sonar/scan` + SonarQube Cloud Web API Quality Gate & Issue checks.
  3. Rebuild/restart of isolated demo container + exact replay of the triggering chaos experiment.
- Compute and persist `BeforeAfterComparison` and enforce strict pass criteria.

---

## Phase 8 — Chaos Lab Dashboard

- Build `apps/dashboard` (React + Vite + Tailwind CSS, dark control-room aesthetic) connected to `packages/control-api` live endpoints & SSE stream:
  1. Mission Control
  2. Service Topology (live health + fault propagation)
  3. Experiment Lab (configure, dry-run/arm, start/stop)
  4. Live Observability (real-time charts & event stream)
  5. Incident Room (timeline, confirmed vs hypothesis, evidence)
  6. Recovery Verification (Tirion status, diff viewer, tests, SonarQube Quality Gate, before/after charts)
  7. Mission History (experiments, agent activity, checkpoints/restarts)
  8. Morning Report (executive summary, verified fixes, unresolved risks, evidence links)

---

## Phase 9 — Persistent Missions & Pull-the-Plug Recovery

- Verify full crash-recovery using Omega `SqliteWorkflowRunStore` + atomic `checkpoint.json` + `reconcileOnBoot()`.
- Write and run the real pull-the-plug test: start mission → execute experiments → `SIGKILL` mid-flight → restart → confirm checkpoint loaded, completed experiments skipped, interrupted experiment safely rolled back & reconciled, and mission continues to completion. Preserve real logs.

---

## Phase 10 — Six-Hour Autonomous Night Shift

- Implement `NightShiftRunner` unattended mode (`--duration-hours 6`, scheduled cycles, safety pre-checks, per-step checkpoints, automatic rollback, retry policies, timestamped logs under `runs/`, automatic Morning Report).
- Execute a genuine uninterrupted 6-hour autonomous mission against the isolated Docker environment and preserve real run logs and morning report.

---

## Phase 11 — Testing, Hardening & Submission

- Run full unit + integration test suite, rollback verification, emergency stop test, Tirion & SonarQube Cloud checks, main-branch SonarQube Quality Gate check, and live dashboard verification.
- Verify zero secrets committed (`git log` / `.env` / gitleaks check).
- Finalize `README.md`, capture real screenshots & sample report from actual runs, commit actual run logs, and prepare the <3-minute demo script.
