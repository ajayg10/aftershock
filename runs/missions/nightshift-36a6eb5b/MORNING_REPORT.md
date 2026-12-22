# AFTERSHOCK — Morning Report (nightshift-36a6eb5b)

**Tagline:** Break it safely. Understand why. Make it resilient.

- **Generated At:** 2026-12-22T07:35:17.500Z
- **Experiments Executed:** 13

## Executive Summary

The verification gate for experiment `exp-43a98ea8` completed with tests passing successfully and zero error rate, but the overall verification result was rejected due to a SonarQube Quality Gate `ERROR` status reporting 17 new vulnerabilities. Latency P95 increased from 302.91 ms to 367.76 ms following the experiment, and recovery time was recorded at 1,587 ms. Incident analysis confirmed robust resilience with 0% error impact, complete data integrity preservation, and an automatic recovery mechanism.

## Experiments

| Experiment ID            | Target        | Fault Type        | State              | Rollback Verified |
| ------------------------ | ------------- | ----------------- | ------------------ | ----------------- |
| exp-43a98ea8-verify      | user-service  | api-latency       | COMPLETED          | true              |
| exp-43a98ea8             | user-service  | api-latency       | COMPLETED          | true              |
| exp-a4042f7a             | order-service | network-jitter    | COMPLETED          | true              |
| exp-334f8c73             | order-service | api-latency       | FAILED             | true              |
| exp-73494e1f             | user-service  | network-jitter    | COMPLETED          | true              |
| verify-sequential-chain  | api-gateway   | sequential-chain  | COMPLETED          | true              |
| verify-resource-pressure | order-service | resource-pressure | TIMED_OUT_ROLLBACK | true              |
| verify-service-restart   | user-service  | service-restart   | TIMED_OUT_ROLLBACK | true              |
| verify-network-jitter    | user-service  | network-jitter    | TIMED_OUT_ROLLBACK | true              |
| verify-api-latency       | user-service  | api-latency       | TIMED_OUT_ROLLBACK | true              |
| verify-db-unavailable    | postgres      | db-unavailable    | TIMED_OUT_ROLLBACK | true              |
| exp-03885789             | user-service  | network-jitter    | TIMED_OUT_ROLLBACK | true              |
| exp-042461e7             | user-service  | network-jitter    | TIMED_OUT_ROLLBACK | true              |

## Unresolved Risks

- SonarQube Quality Gate returned ERROR with 17 new vulnerabilities introduced.
- Latency P95 degraded to 367.76 ms post-verification gate.
