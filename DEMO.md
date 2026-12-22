# AFTERSHOCK — Under-3-Minute Demo Script

1. **0:00 – 0:25 | Isolated Distributed Stack & Baseline**
   - Show `docker compose -f packages/demo-app/docker-compose.yml ps` (5 healthy isolated containers: `postgres`, `chaos-proxy`, `user-service`, `order-service`, `api-gateway`).
   - Show [runs/baseline/BASELINE_REPORT.md](./runs/baseline/BASELINE_REPORT.md) (`0.00%` error rate, 0 orphaned orders).
   - Open the Control Room Dashboard (`http://127.0.0.1:4100`) showing **Mission Control** and **Service Topology**.

2. **0:25 – 0:55 | Controlled Chaos Experiment & Live Observability**
   - In **Experiment Lab**, trigger `network-jitter` (`0.6` error rate on `user-service`) or `db-unavailable` (`postgres`).
   - Switch to **Service Topology** and **Live Observability** to watch real SSE latency/error spikes and correlated logs.

3. **0:55 – 1:35 | Omega Autonomous Team & Tirion Recovery**
   - Show **Incident Room** with confirmed findings vs hypotheses from Omega's `Incident Commander`.
   - Show `Recovery Engineer` invoking real headless `tirion` CLI (`--format result-json --prompt-permission-mode fail-on-ask`), producing a targeted patch + regression test.

4. **1:35 – 2:10 | Tests, SonarQube Cloud Gate & Chaos Replay**
   - Open **Recovery Verification** showing `npm test` pass, SonarQube Cloud Quality Gate (`OK`), and before-vs-after error rate & p95 latency comparison from replaying the identical chaos experiment.

5. **2:10 – 2:45 | Pull-the-Plug Crash Recovery & Morning Report**
   - Inspect [runs/missions/pull-the-plug-drill/](./runs/missions/pull-the-plug-drill/) (`mission.log.jsonl`, `checkpoints.jsonl`, `MORNING_REPORT.md`) showing `SIGKILL` mid-workflow, boot reconciliation, and resume without repeating completed supersteps.
   - Open **Morning Report** screen in the dashboard.
