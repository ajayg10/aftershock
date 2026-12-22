# AFTERSHOCK — NIGHTSHIFT CHAOS LAB

**Break it safely. Understand why. Make it resilient.**

AFTERSHOCK (NIGHTSHIFT CHAOS LAB) is an autonomous AI-powered chaos engineering and incident-response platform. A team of 8 autonomous agents orchestrated by **Future AGI / Omega** runs controlled failure experiments against an isolated distributed Docker Compose application, collects correlated telemetry, diagnoses root causes, delegates targeted recovery patches to **Sonar / Tirion CLI**, verifies fixes through automated regression tests, **SonarQube Cloud** quality gates, and repeat chaos experiments, and produces an evidence-backed Morning Report.

## Architecture & Design Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, data flow, and monorepo layout
- [AGENT_DESIGN.md](./AGENT_DESIGN.md) — 8-agent Omega workflow, tools, handoffs, and memory policies
- [SAFETY.md](./SAFETY.md) — Isolation boundaries, dry-run default, watchdogs, rollback, and kill switch
- [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) — Phased build roadmap
- [DEMO.md](./DEMO.md) — Under-3-minute demo script

## Prerequisites

- **Node.js** `>= 22.18.0` (built-in `node:sqlite`)
- **Docker Desktop / Docker Engine** with Docker Compose
- **Git**
- **Tirion CLI** (`tirion` on `PATH`, or `TIRION_BIN` / `%LOCALAPPDATA%\Programs\tirion\tirion.exe`) authenticated with a coding provider (`tirion auth`)
- **SonarQube Cloud** organization, project key (`ajayg10_aftershock`), and `SONAR_TOKEN`
- **Omega Model Provider** (`OMEGA_MODEL_SPEC` + vendor API key, e.g. `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY`)
- AI tools used: Tirion (main build tool), Claude Code (landing page UI).

## Setup & Running Locally

1. **Install dependencies and build everything:**

   ```bash
   npm install
   npm run build
   npm run dashboard:build
   ```

2. **Configure environment variables (never commit `.env`):**

   ```bash
   cp .env.example .env
   ```

   Configure:
   - `OMEGA_MODEL_SPEC` + provider key
   - `SONAR_TOKEN` + `SONAR_ORGANIZATION`
   - `CHAOS_ARMED=false` (default dry-run) or `CHAOS_ARMED=true` (isolated fault injection)

3. **Start the isolated demo application (Docker Compose):**

   ```bash
   npm run demo:up
   npm run demo:baseline
   npm run doctor
   ```

   Baseline outputs are saved in [runs/baseline/BASELINE_REPORT.md](./runs/baseline/BASELINE_REPORT.md).
   You can also run all 6 controlled chaos experiment types end-to-end against the isolated stack with:

   ```bash
   npm run verify:experiments
   ```

4. **Start the Control API + Dashboard:**

   ```bash
   npm start
   ```

   Open `http://127.0.0.1:4100` (or run `npm run dashboard:dev` on `http://localhost:5173`).

5. **Run an autonomous Night Shift mission (configurable duration):**
   ```bash
   npm run nightshift -- start --duration-hours 6
   ```
   Resume an interrupted mission from its last Omega checkpoint:
   ```bash
   npm run nightshift -- resume --mission-id <missionId>
   ```

## Dashboard Screens (8 Views)

1. **Mission Control** — Live mission status, 8-agent Omega workflow state, sponsor integration readiness, emergency kill switch.
2. **Service Topology** — Live dependency graph (`api-gateway`, `chaos-proxy`, `user-service`, `order-service`, `postgres`) with failure propagation highlights.
3. **Experiment Lab** — Configure and trigger all 6 controlled fault types (`db-unavailable`, `api-latency`, `network-jitter`, `service-restart`, `resource-pressure`, `sequential-chain`).
4. **Live Observability** — Real-time SSE latency/error chart, service metrics, and Docker container CPU/memory usage.
5. **Incident Room** — Evidence-backed diagnosis separating confirmed findings from hypotheses.
6. **Recovery Verification** — Tirion CLI execution output, `git diff`, regression test status, SonarQube Cloud Quality Gate, and before-vs-after replay deltas.
7. **Mission History** — Persisted experiment audit trail, superstep checkpoints, and boot reconciliation logs.
8. **Morning Report** — Executive summary, verified improvements, unresolved risks, and Markdown report artifact.

## Testing & Verification

```bash
npm run lint
npm run format:check
npm test
```

## Safety Guarantees

- `CHAOS_ARMED` defaults to `false` (dry-run).
- Target URLs must resolve to loopback (`127.0.0.1` / `localhost`).
- Docker operations verify container labels `nightshift.isolated=true` and `com.docker.compose.project=aftershock-demo`.
- Every active experiment enforces a hard duration ceiling (`120_000` ms), automatic timeout watchdog, LIFO rollback stack, boot-time reconciliation (`reconcileOnBoot`), and `POST /api/emergency-stop`.
