# AFTERSHOCK — All 6 Chaos Experiments Live Verification

- **Generated At:** 2026-12-22T08:05:49.741Z
- **Baseline:** errorRate=0.00%, p95=586.08ms

| Experiment               | Fault Type        | Target        | Error Rate | p95 (ms) | Auto-Recovered | Recovery (ms) | Integrity OK |
| ------------------------ | ----------------- | ------------- | ---------: | -------: | -------------- | ------------: | ------------ |
| verify-db-unavailable    | db-unavailable    | postgres      |     100.0% |    63.14 | true           |          1522 | true         |
| verify-api-latency       | api-latency       | user-service  |       0.0% |   476.33 | true           |          1576 | true         |
| verify-network-jitter    | network-jitter    | user-service  |      53.3% |    14.65 | true           |          1157 | true         |
| verify-service-restart   | service-restart   | user-service  |       0.0% |    83.04 | true           |          1126 | true         |
| verify-resource-pressure | resource-pressure | order-service |       0.0% |   131.22 | true           |          1503 | true         |
| verify-sequential-chain  | sequential-chain  | api-gateway   |     100.0% |   288.36 | true           |          1115 | true         |
