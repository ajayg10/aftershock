# NIGHTSHIFT CHAOS LAB — Safety & Guardrails Specification

Chaos engineering is dangerous if unbounded. **NIGHTSHIFT CHAOS LAB** enforces defense-in-depth safety controls in code so neither an autonomous agent nor a human misconfiguration can harm production systems, external networks, or host stability.

---

## 1. Non-Negotiable Safety Rules

1. **Isolated Targets Only:** Experiments may ONLY target the local isolated Docker Compose environment (`nightshift-chaos-lab`) or an explicitly allowlisted staging profile (`CHAOS_ALLOWED_ENV=isolated-docker`). Production URLs, public IPs, and third-party domains are rejected at schema & network validation layers.
2. **Dry-Run Default:** `CHAOS_ARMED` defaults to `false` (dry-run). When `false`, the Chaos Engine validates plans, runs preflight checks, and logs simulated fault boundaries without injecting real failures. Real injection requires explicit `CHAOS_ARMED=true` AND passing environment preflight checks.
3. **Zero Host-Level Destructive Commands:** No `iptables`, `tc` on host interfaces, `rm -rf`, `kill -9` on host PIDs, or un-scoped `docker rm`. All faults operate through:
   - The in-network `chaos-proxy` HTTP control plane, OR
   - `DockerScopedAdapter` targeting ONLY containers bearing **both** label `com.docker.compose.project=nightshift-chaos-lab` AND `nightshift.isolated=true`.
4. **Synthetic Data Only:** The isolated PostgreSQL database (`postgres`) is seeded strictly with deterministic synthetic users and orders. No production credentials, PII, or external databases may be connected.
5. **No Auto-Deploy to Production:** Tirion recovery patches are applied only inside the local workspace/branch, tested locally, and scanned by SonarQube Cloud. Deployment pipelines to production do not exist.

---

## 2. Hard Experiment Safety Limits

Every experiment MUST specify and pass `SafetyGuard.validate(plan)` before execution:

| Parameter             | Hard Ceiling                        | Description                                                             |
| --------------------- | ----------------------------------- | ----------------------------------------------------------------------- |
| `maxDurationMs`       | `120_000` ms (2 min)                | Maximum single-fault duration; watchdog auto-rolls back at `durationMs` |
| `maxLatencyMs`        | `10_000` ms                         | Upper bound on injected proxy latency                                   |
| `maxErrorRate`        | `1.0` (100% only on isolated route) | Controlled HTTP fault injection ratio                                   |
| `maxCpuPercent`       | `80%` of container quota            | Container CPU limit (`cpus: "0.50"` in `docker-compose.yml`)            |
| `maxMemoryMb`         | `256` MB                            | Container memory cap (`mem_limit: 256m` in `docker-compose.yml`)        |
| `maxConcurrentFaults` | `1` (unless sequential chain)       | Only one active fault at a time; sequential chains execute step-by-step |
| `cooldownMs`          | `15_000` ms                         | Mandatory recovery/observation cooldown between experiments             |

---

## 3. Experiment Lifecycle & State Machine

```
  [PLANNED] ---> [PREFLIGHT_CHECK] ---> [DRY_RUN_LOGGED] (if CHAOS_ARMED=false)
                        |
                        | (SafetyGuard pass & CHAOS_ARMED=true)
                        v
                    [INJECTING] ---> (Watchdog Timer Armed)
                        |
        +---------------+---------------+
        | (normal end)  | (timeout)     | (emergency kill / SIGINT / crash)
        v               v               v
  [ROLLING_BACK]  [TIMED_OUT_ROLLBACK] [ABORTED_ROLLBACK]
        |               |               |
        +---------------+---------------+
                        |
                        v
                [VERIFYING_HEALTH] (all services /health == 200)
                        |
                        v
                   [COMPLETED] / [FAILED_ROLLBACK_ESCALATION]
```

Every transition is persisted immediately to `runs/<missionId>/mission.log.jsonl` and `audit.sqlite`.

---

## 4. Watchdog, Rollback & Emergency Kill Switch

### 4.1 Automatic Watchdog

- When an experiment enters `INJECTING`, `ChaosEngine` registers an unref'd high-priority `setTimeout` watchdog at `durationMs + 2_000ms` (plus an external process lease timestamp persisted to disk).
- If the experiment is not cleanly stopped by `durationMs`, the watchdog invokes `rollback(experimentId)` unconditionally.

### 4.2 Rollback Procedures by Fault Type

1. `db-unavailable`: `POST chaos-proxy /_chaos/reset` (or `docker unpause` on labeled `postgres` if paused) + wait for `/ready` 200 OK.
2. `api-latency`: Clear latency rule on `chaos-proxy` (`DELETE /_chaos/rules/:id`).
3. `network-jitter`: Clear error/reset rule on `chaos-proxy` (`DELETE /_chaos/rules/:id`).
4. `service-restart`: Ensure target labeled container is `running` (`docker start` if stopped) and passes `/health` + `/ready`.
5. `resource-pressure`: Send `POST /_chaos/stress/stop` (or `AbortSignal` / kill stress worker inside labeled container) + verify container memory/CPU return below 50% threshold.
6. `sequential-chain`: Execute rollback stack in reverse LIFO order (`resetAll()`).

### 4.3 Emergency Kill Switch (`POST /api/emergency-stop` & CLI `stop`)

- Immediately sets global `killSwitchEngaged = true` in memory and on disk (`runs/KILL_SWITCH.lock`).
- Aborts active `NightShiftRunner` and Omega `AbortController`.
- Calls `ProxyFaultAdapter.resetAll()` and `DockerScopedAdapter.ensureAllHealthy()`.
- Refuses any new experiments until the operator explicitly clears the kill switch (`POST /api/emergency-stop/clear`).

### 4.4 Crash-Recovery Fault Reconciliation ("Pull-the-Plug" Safety)

- Because `activeExperiment` is written to `checkpoint.json` _before_ fault injection begins, a `SIGKILL` or power loss during an experiment leaves the fault state recorded on disk.
- On next startup, `reconcileOnBoot()` runs **before** any agent resumes:
  1. Checks `checkpoint.json` / `experiments/*.json` for any experiment in `INJECTING` or `ROLLING_BACK`.
  2. Executes `ProxyFaultAdapter.resetAll()` and `DockerScopedAdapter.ensureAllHealthy()`.
  3. Marks the interrupted experiment as `aborted_reconciled` so it is never silently treated as completed or repeated destructively.
  4. Logs a `boot_reconciliation` event to `audit.sqlite` and `mission.log.jsonl`.

---

## 5. Secrets & Code Security

- All credentials (`SONAR_TOKEN`, LLM API keys, `CHAOS_CONTROL_TOKEN`) live strictly in `.env` (gitignored) or CI secrets.
- `.env.example` contains placeholder keys only.
- Tirion runs with `--prompt-permission-mode fail-on-ask` inside an explicit workspace root (`D:\Projects\aftershock`) and never receives unrelated filesystem access.
- GitHub Actions runs tests, secret/lint checks, and SonarQube Cloud analysis on every push and pull request.
