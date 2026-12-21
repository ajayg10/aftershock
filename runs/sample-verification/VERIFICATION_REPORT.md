# AFTERSHOCK — All 6 Chaos Experiments Live Verification

- **Generated At:** 2026-12-21T05:17:08.500Z
- **Baseline:** errorRate=0.00%, p95=179.02ms

| Experiment               | Fault Type        | Target        | Error Rate | p95 (ms) | Auto-Recovered | Recovery (ms) | Integrity OK |
| ------------------------ | ----------------- | ------------- | ---------: | -------: | -------------- | ------------: | ------------ |
| verify-db-unavailable    | db-unavailable    | postgres      |     100.0% |    18.58 | true           |          1730 | true         |
| verify-api-latency       | api-latency       | user-service  |       0.0% |    603.7 | true           |          1748 | true         |
| verify-network-jitter    | network-jitter    | user-service  |      53.3% |    10.96 | true           |          1370 | true         |
| verify-service-restart   | service-restart   | user-service  |       0.0% |     49.3 | true           |          1789 | true         |
| verify-resource-pressure | resource-pressure | order-service |       0.0% |    14.21 | true           |          1783 | true         |
| verify-sequential-chain  | sequential-chain  | api-gateway   |     100.0% |    27.05 | true           |          1781 | true         |
