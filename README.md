# AFTERSHOCK — NIGHTSHIFT CHAOS LAB

> **Break it safely. Understand why. Make it resilient.**

**AFTERSHOCK** is an autonomous, AI-powered chaos engineering and self-healing platform. Instead of waiting for real outages to wake up engineers at 3:00 AM, AFTERSHOCK runs controlled "fire drills" inside an isolated practice environment, watches what breaks, diagnoses _why_ it broke, hands the evidence to an AI coding agent (**Tirion**) to patch the code, checks the fix with automated tests and **SonarQube Cloud**, replays the exact same failure to prove the fix actually helps, and leaves an evidence-backed **Morning Report** waiting by breakfast.

---

## Plain-English Overview (No Engineering Degree Needed)

Think of how fire safety works in a modern building:

1. **Practice on a model building, never the real one:** AFTERSHOCK spins up a small distributed practice app (an API Gateway, User Service, Order Service, and PostgreSQL Database) inside isolated Docker containers on your machine. Nothing ever touches production systems or real user data.
2. **Pull one controlled switch at a time:** An AI **Chaos Operator** injects one safe, time-limited fault — like slowing responses down, dropping network calls, stopping a service, or hiding the database.
3. **Measure what actually happened:** An **Observability Agent** watches the gauges — failed requests, latency spikes, service logs, and whether any database records got corrupted.
4. **Separate facts from guesses:** An **Incident Commander** records what is **confirmed by telemetry** versus what is only a **hypothesis**.
5. **Fix the weak spot automatically:** A **Recovery Engineer** passes the incident evidence to **Tirion** (Sonar's coding agent), which inspects the app and writes a targeted resilience fix (like retries with backoff or a circuit breaker) plus regression tests.
6. **Verify strictly — never take the coder's word for it:** A separate **Verification Agent** builds and runs all tests, scans the code on **SonarQube Cloud**, rebuilds the container, and **replays the identical failure**. If tests fail, SonarQube flags issues, or the replay does not measurably improve, the patch is automatically rolled back.
7. **Survive sudden crashes ("Pull-the-Plug" Recovery):** Every step is saved to disk. If the process is killed mid-mission or a machine sleeps, AFTERSHOCK cleans up any active fault first, reads its saved checkpoint, and resumes without repeating completed steps.

---

## How Everything Fits Together

```mermaid
flowchart LR
    A["1. Healthy Baseline<br/>(Practice App + Traffic)"] --> B["2. Plan & Inject Fault<br/>(Chaos Proxy / Docker)"]
    B --> C["3. Collect Telemetry<br/>(Logs, Latency, Errors)"]
    C --> D["4. Root-Cause Diagnosis<br/>(Confirmed vs Hypothesis)"]
    D --> E["5. Tirion Writes Fix<br/>(fix.patch + Tests)"]
    E --> F{"6. Verification Gate<br/>Tests + SonarQube + Replay"}
    F -- "Pass + Measurable Improvement" --> G["7. Keep Fix & Verify Cell"]
    F -- "Fail or No Improvement" --> H["Rollback Patch & Report Unresolved"]
    G --> I["8. Morning Report & Audit Trail"]
    H --> I
```

### Core Technologies & Sponsors

| Sponsor / Technology                                                                                   | Role in AFTERSHOCK                              | How It Works Under the Hood (No Mocks)                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Future AGI / Omega** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`) | Orchestration & crash-safe memory               | Coordinates the 8-agent workflow (`defineWorkflow`, `agentStep`, `workflowEdge`), saves superstep checkpoints to `workflow.sqlite` + `checkpoint.json`, stores shared memory in `memory.sqlite`, and runs CLI subagents inside `CommandSubagentRunner` + `LocalSandbox`. |
| **Sonar / Tirion CLI** (`tirion`)                                                                      | Primary build agent & autonomous recovery coder | Invoked headlessly by Recovery Engineer (`--prompt --format result-json --prompt-permission-mode fail-on-ask --mode build`); real git diffs and outputs are captured in `fix.patch` and `tirion-result.json`.                                                            |
| **SonarQube Cloud** (`@sonar/scan` + REST API)                                                         | Static analysis & Quality Gate guard            | Scans `ajayg10_aftershock` (`https://sonarcloud.io`), queries `/api/qualitygates/project_status` and `/api/issues/search`, and blocks acceptance unless Quality Gate is `OK`.                                                                                            |
| **Docker Compose + Node.js + PostgreSQL**                                                              | Isolated practice app                           | Runs `api-gateway`, `chaos-proxy`, `user-service`, `order-service`, and `postgres` with isolation labels and strict CPU/RAM limits (`0.50` CPU, `256m` RAM).                                                                                                             |
| **React + Vite + Tailwind CSS**                                                                        | Landing page & control-room UI                  | Serves the overview landing page at `/` and a 7-page operations console under `/app` backed by Express REST + Server-Sent Events (SSE).                                                                                                                                  |

### AI Tools Used

- **Tirion (App & CLI)** with Claude Sonnet: main build tool (including UI changes and core feature development), and the headless coding agent that writes recovery patches during missions.
- **Claude Code**: used for small manual edits and recording the missions.
- **Google Gemini** (Flash-Lite): model behind the 8 Omega agents in the recorded missions.

---

## Meet the 8-Agent Omega Team

Each Night Shift cycle passes structured handoffs through 8 distinct Omega agents:

1. **Mission Controller** — Starts or resumes a mission, checks safety preflight & time budget, and ensures lingering faults are cleared first.
2. **Scenario Planner** — Reads the architecture, baseline health, and past experiments (`untestedPairs`) to pick one safe, non-redundant experiment.
3. **Chaos Operator** — Executes the approved fault via `ChaosEngine`, enforces the timer limit, and performs rollback afterward.
4. **Observability Agent** — Collects correlated HTTP status codes, latency percentiles, container CPU/RAM metrics, and PostgreSQL data-integrity checks.
5. **Incident Commander** — Compares chaos telemetry against baseline metrics, separates confirmed evidence from hypotheses, and decides whether a fix is required.
6. **Recovery Engineer** — Resets any unverified working-tree changes, prepares the incident packet, and invokes **Tirion** to implement a fix and regression test. Never self-verifies.
7. **Verification Agent** — Runs builds & tests, triggers a live **SonarQube Cloud** check, rebuilds the container, replays the original experiment, and keeps the fix only if all checks pass with measurable improvement.
8. **Morning Reporter** — Compiles `MORNING_REPORT.md` and `morning-report.json` grounded strictly in recorded files and logs.

---

## Controlled Faults & Coverage Matrix

Faults run inside the isolated Docker network via `chaos-proxy` or container-scoped controls — never dangerous host-level commands:

| Fault Type          | Target Scope                                   | Plain-English Meaning                                     |
| ------------------- | ---------------------------------------------- | --------------------------------------------------------- |
| `db-unavailable`    | `postgres`                                     | Database becomes unreachable / refuses connections        |
| `api-latency`       | `api-gateway`, `user-service`, `order-service` | Slow upstream responses (latency spikes)                  |
| `network-jitter`    | `api-gateway`, `user-service`, `order-service` | Intermittent `502`/`503` drops and flaky network calls    |
| `service-restart`   | All 4 services                                 | Sudden service restart / temporary downtime               |
| `resource-pressure` | `api-gateway`, `user-service`, `order-service` | High CPU & memory pressure inside strict container limits |
| `sequential-chain`  | `api-gateway`                                  | Multiple controlled faults injected sequentially          |

In the Coverage Matrix (`4 services × 6 faults = 24 cells`), physically non-applicable combinations (such as latency directly on `postgres`) are marked **Not Applicable (`—`)**, leaving **15 applicable test vectors** scored individually from each cell's latest evidence.

---

## Dashboard Routes

Start the server and open `http://127.0.0.1:4100` (editorial overview at `/`, live operations console under `/app`):

| Route           | Question It Answers                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `/app`          | What is happening right now? Live services, active agents, resilience score, and recent events.     |
| `/app/coverage` | What have we tried to break? The 4 services × 6 faults matrix, with a run button per cell.          |
| `/app/fixes`    | What was fixed, and who checked it? One row per incident, from fault to kept or rolled back.        |
| `/app/crew`     | What did the agents do and remember? Workflow steps, checkpoint resumes, and Omega's memory.        |
| `/app/plug`     | What if the process dies? A live pull-the-plug crash & recovery drill (`POST /api/drill`).          |
| `/app/live`     | What do the services report? Real-time SSE latency, error rates, containers, and logs.              |
| `/app/report`   | What do I need to know this morning? A printable Morning Report and downloadable evidence manifest. |

---

## Recorded Runs (Real Evidence)

Raw logs, reports, patches, and verification gate results live in [runs/missions](./runs/missions). Nothing in them was edited.

- **[nightshift-6h-1223-c](./runs/missions/nightshift-6h-1223-c)**: 6 hours unattended on 23 December 2026 — `7` cycles finished, `0` failed. No fix was verified because the Verification Agent passed an incident ID where the gate expected an experiment ID, so patches were rolled back before replay. The narrative summary calls one incident resolved; the raw log and gate JSON accurately show it was rolled back.
- **[mission-jitter-1223](./runs/missions/mission-jitter-1223)**: Single cycle run right after fixing that ID mismatch, injecting `network-jitter` (`40%` failures on `order-service`). **Tirion** added retries with exponential backoff and a circuit breaker (`packages/demo-app`), and replaying the identical fault dropped failed requests from **6 of 18 to 0 of 18**.
- **[nightshift-6h-1223-b](./runs/missions/nightshift-6h-1223-b)**: Interrupted when the laptop slept, then resumed cleanly from its Omega checkpoint. One patch in it was marked verified under the older rule even though all 18 requests still failed; the verification gate now strictly requires measured improvement (`03781eb`). _(Earlier 22 December runs also used the older rule.)_
- **[pull-the-plug-drill](./runs/missions/pull-the-plug-drill)**: Kills a real process mid-workflow and resumes from a saved checkpoint (using scripted agent replies for deterministic drill verification).
- **[BASELINE_REPORT.md](./runs/baseline/BASELINE_REPORT.md)**: Pre-chaos healthy baseline (`0.00%` error rate, `0` orphaned orders).

---

## Safety Guarantees

- `CHAOS_ARMED` defaults to `false` (dry-run mode until explicitly armed after preflight).
- Target URLs must resolve to loopback (`127.0.0.1` / `localhost`).
- Docker operations verify container labels `nightshift.isolated=true` and `com.docker.compose.project=aftershock-demo`.
- Every experiment enforces a hard duration ceiling (`120_000` ms), automatic timeout watchdog, reverse LIFO rollback stack, boot-time reconciliation (`reconcileOnBoot()`), and `POST /api/emergency-stop` (`KILL_SWITCH.lock`).
- Patches stay local and are never auto-deployed to production.

---

## Repository Structure

```text
aftershock/
├── apps/dashboard/            # React + Vite + Tailwind landing page (/) & control room (/app/*)
├── packages/
│   ├── shared/                # Types, Zod env loader, correlation IDs, structured logger
│   ├── demo-app/              # Isolated microservices, chaos-proxy, postgres, load generator
│   ├── chaos-engine/          # SafetyGuard, fault adapters, watchdogs, rollback, kill switch
│   ├── observability/         # Telemetry collector & baseline-vs-chaos analyzer
│   ├── integrations/          # Omega SQLite stores/providers, headless TirionWorker, SonarQubeClient
│   ├── orchestrator/          # 8-agent Omega workflow, tools, NightShiftRunner, CLI
│   └── control-api/           # Express REST + SSE server, resilience scorecard, static UI host
├── scripts/                   # doctor, verify:experiments, drill:pull-the-plug, export:memory
├── runs/                      # Baselines, experiment records, observations, and NightShift evidence
├── ARCHITECTURE.md            # System design, data flow, and monorepo layout
├── AGENT_DESIGN.md            # 8-agent Omega workflow, tools, handoffs, and memory policies
├── SAFETY.md                  # Isolation boundaries, dry-run default, watchdogs, and kill switch
├── IMPLEMENTATION_PLAN.md     # Phased build roadmap
└── DEMO.md                    # Under-3-minute demo script
```

---

## Setup & Running Locally

### Prerequisites

- **Node.js** `>= 22.18.0` (built-in `node:sqlite`)
- **Docker Desktop / Docker Engine** with Docker Compose
- **Git**
- **Tirion CLI** (`tirion` on `PATH`, or `TIRION_BIN` / `%LOCALAPPDATA%\Programs\tirion\tirion.exe`) authenticated with a coding provider (`tirion auth`)
- **SonarQube Cloud** organization, project key (`ajayg10_aftershock`), and `SONAR_TOKEN`
- **Omega Model Provider** (`OMEGA_MODEL_SPEC` + matching vendor API key such as `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY`)

### 1. Install dependencies and build everything

```bash
npm install
npm run build
npm run dashboard:build
```

### 2. Configure environment variables (never commit `.env`)

```bash
cp .env.example .env
```

Configure `OMEGA_MODEL_SPEC` + provider key, `SONAR_TOKEN` + `SONAR_ORGANIZATION`, and `CHAOS_ARMED=false` (dry-run) or `CHAOS_ARMED=true` (isolated fault injection).

### 3. Start the isolated practice stack & verify readiness

```bash
npm run demo:up
npm run demo:baseline
npm run doctor
```

Optionally verify all 6 fault types end-to-end against the Docker stack:

```bash
npm run verify:experiments
```

### 4. Start the Control API & Dashboard

```bash
npm start
```

Open `http://127.0.0.1:4100` (or `npm run dashboard:dev` on `http://localhost:5173`).

### 5. Run or resume an autonomous Night Shift mission

```bash
npm run nightshift -- start --duration-hours 6
npm run nightshift -- resume --mission-id <missionId>
```

Export SQLite mission memory to portable `memory.json` files:

```bash
npm run export:memory
```

---

## Testing & Verification

```bash
npm run lint
npm run format:check
npm test
```

## License

Released under the [MIT License](./LICENSE).
