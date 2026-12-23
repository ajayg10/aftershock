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

## AI Tools Used

- **Tirion CLI** with Claude Sonnet: main build tool, and the coding agent that writes recovery patches during missions
- **Claude Code**: landing page UI, reviewing Tirion's changes, small manual edits, and running and recording the missions
- **Google Gemini** (Flash-Lite): model behind the 8 Omega agents in the recorded missions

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

## Dashboard Routes

| Route           | Question it answers                                                                          |
| --------------- | -------------------------------------------------------------------------------------------- |
| `/app`          | What is happening right now? Services, agents, resilience score, last events.                |
| `/app/coverage` | What have we tried to break? The 4 services by 6 faults matrix, with a run button per cell.  |
| `/app/fixes`    | What was fixed, and who checked it? One row per incident, from fault to kept or rolled back. |
| `/app/crew`     | What did the agents do and remember? Steps, resumes and Omega's memory.                      |
| `/app/plug`     | What if the process dies? A live pull-the-plug drill (`POST /api/drill`).                    |
| `/app/live`     | What do the services report? Latency, errors, containers and logs.                           |
| `/app/report`   | What do I need to know this morning? A printable report and an evidence manifest download.   |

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

## License

Released under the [MIT License](./LICENSE).
