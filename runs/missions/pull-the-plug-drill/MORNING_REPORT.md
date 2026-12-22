# AFTERSHOCK — Morning Report (pull-the-plug-drill)

**Tagline:** Break it safely. Understand why. Make it resilient.

- **Generated At:** 2026-12-22T07:17:43.153Z
- **Experiments Executed:** 9

## Executive Summary

Pull-the-plug drill executed real network-jitter chaos against isolated Docker Compose, survived SIGKILL mid-workflow, reconciled environment on reboot, resumed from superstep checkpoint without repeating prior experiments, and compiled verified telemetry.

## Experiments

| Experiment ID            | Target        | Fault Type        | State              | Rollback Verified |
| ------------------------ | ------------- | ----------------- | ------------------ | ----------------- |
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

- order-service lacks retry/backoff on transient user-service 503 responses
- Configure Tirion provider auth & SONAR_TOKEN in .env to enable automated patch & Quality Gate verification
