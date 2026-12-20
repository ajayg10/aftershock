# AFTERSHOCK — NIGHTSHIFT CHAOS LAB

**Break it safely. Understand why. Make it resilient.**

AFTERSHOCK (NIGHTSHIFT CHAOS LAB) is an autonomous AI-powered chaos engineering and incident-response platform. A team of 8 autonomous agents orchestrated by **Future AGI / Omega** runs controlled failure experiments against an isolated distributed Docker Compose application, correlates telemetry, diagnoses root causes, delegates targeted recovery patches to **Sonar / Tirion**, verifies fixes via automated regression tests, **SonarQube Cloud** quality gates, and repeat chaos experiments, and compiles an evidence-backed Morning Report.

## Architecture & Design Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, data flow, and workspace structure
- [AGENT_DESIGN.md](./AGENT_DESIGN.md) — 8-agent Omega workflow, tools, handoffs, and memory policies
- [SAFETY.md](./SAFETY.md) — Isolation boundaries, dry-run default, watchdogs, rollback, and kill switch
- [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) — Phased implementation roadmap

## Prerequisites

- **Node.js** `>=22.18.0` (uses built-in `node:sqlite`)
- **Docker** & **Docker Compose** (for the isolated target environment)
- **Git**
- **Tirion CLI** (`tirion` on `PATH` or `TIRION_BIN`) for autonomous recovery coding tasks
- **SonarQube Cloud** account, organization key, project key, and `SONAR_TOKEN`
- **LLM API Key** configured for Omega (`OMEGA_MODEL_SPEC` + matching provider key)

## Quick Start (Phase 1 Foundation)

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Configure environment variables (never commit `.env`):**

   ```bash
   cp .env.example .env
   ```

   Fill in `OMEGA_MODEL_SPEC`, your model provider API key, `SONAR_TOKEN`, `SONAR_ORGANIZATION`, and `SONAR_PROJECT_KEY`.

3. **Build, lint, and run tests:**

   ```bash
   npm run build
   npm run lint
   npm test
   ```

4. **Start the Control API health-check server:**
   ```bash
   npm --workspace=@aftershock/control-api start
   ```
   Check `GET http://127.0.0.1:4100/health` and `GET http://127.0.0.1:4100/ready`.

## Safety First

- `CHAOS_ARMED` defaults to `false` (dry-run mode).
- Only `isolated-docker` targets bearing `nightshift.isolated=true` are allowed.
- Every experiment enforces hard duration ceilings, automatic rollback watchdogs, boot-time fault reconciliation, and an immediate `POST /api/emergency-stop` kill switch.
