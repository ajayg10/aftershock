# AFTERSHOCK — Morning Report (nightshift-2f5d4454)

**Tagline:** Break it safely. Understand why. Make it resilient.

- **Generated At:** 2026-12-22T11:12:24.656Z
- **Experiments Executed:** 36

## Executive Summary

Executed verification gate for experiment ID exp-a681fabb (task-recovery-verification) on order-service. Automated tests passed and a 0.00% error rate was maintained, but the verification status was marked as false (rejected) due to a SonarQube analysis scanner engine failure (exit code 1). Latency P95 increased from 161.44ms to 304.14ms post-verification, while the initial chaos injection (network jitter) showed a P95 rise from 24.13ms to 161.44ms with auto-recovery in 1518ms and 100% data integrity.

## Experiments

| Experiment ID            | Target        | Fault Type        | State              | Rollback Verified |
| ------------------------ | ------------- | ----------------- | ------------------ | ----------------- |
| exp-a681fabb-verify      | order-service | network-jitter    | COMPLETED          | true              |
| exp-a681fabb             | order-service | network-jitter    | COMPLETED          | true              |
| exp-62363b96             | order-service | network-jitter    | COMPLETED          | true              |
| exp-670c730e             | api-gateway   | network-jitter    | COMPLETED          | true              |
| exp-8416d5db             | api-gateway   | network-jitter    | COMPLETED          | true              |
| exp-a2e2775c-verify      | user-service  | service-restart   | COMPLETED          | true              |
| exp-a2e2775c             | user-service  | service-restart   | COMPLETED          | true              |
| exp-6e6b4696             | user-service  | service-restart   | COMPLETED          | true              |
| exp-ee95740c-verify      | api-gateway   | network-jitter    | COMPLETED          | true              |
| exp-ee95740c             | api-gateway   | network-jitter    | COMPLETED          | true              |
| exp-07ce11b8             | postgres      | db-unavailable    | COMPLETED          | true              |
| exp-16333cef             | postgres      | db-unavailable    | COMPLETED          | true              |
| exp-c732f19c-verify      | api-gateway   | api-latency       | COMPLETED          | true              |
| exp-c732f19c             | api-gateway   | api-latency       | COMPLETED          | true              |
| exp-a451c0c9-verify      | order-service | api-latency       | COMPLETED          | true              |
| exp-a451c0c9             | order-service | api-latency       | COMPLETED          | true              |
| exp-535f360f             | order-service | api-latency       | COMPLETED          | true              |
| exp-69528827-verify      | user-service  | api-latency       | COMPLETED          | true              |
| exp-b741298a-verify      | user-service  | api-latency       | COMPLETED          | true              |
| exp-69528827             | user-service  | api-latency       | COMPLETED          | true              |
| exp-b741298a             | user-service  | api-latency       | COMPLETED          | true              |
| exp-36131ac3             | order-service | network-jitter    | COMPLETED          | true              |
| exp-49c04bf0             | order-service | network-jitter    | COMPLETED          | true              |
| verify-sequential-chain  | api-gateway   | sequential-chain  | COMPLETED          | true              |
| verify-resource-pressure | order-service | resource-pressure | TIMED_OUT_ROLLBACK | true              |
| verify-service-restart   | user-service  | service-restart   | COMPLETED          | true              |
| verify-network-jitter    | user-service  | network-jitter    | TIMED_OUT_ROLLBACK | true              |
| verify-api-latency       | user-service  | api-latency       | TIMED_OUT_ROLLBACK | true              |
| verify-db-unavailable    | postgres      | db-unavailable    | TIMED_OUT_ROLLBACK | true              |
| exp-43a98ea8-verify      | user-service  | api-latency       | COMPLETED          | true              |
| exp-43a98ea8             | user-service  | api-latency       | COMPLETED          | true              |
| exp-a4042f7a             | order-service | network-jitter    | COMPLETED          | true              |
| exp-334f8c73             | order-service | api-latency       | FAILED             | true              |
| exp-73494e1f             | user-service  | network-jitter    | COMPLETED          | true              |
| exp-03885789             | user-service  | network-jitter    | TIMED_OUT_ROLLBACK | true              |
| exp-042461e7             | user-service  | network-jitter    | TIMED_OUT_ROLLBACK | true              |

## Unresolved Risks

- SonarQube analysis failed (Scanner engine exit code 1) causing verification gate rejection (verified: false).
- P95 latency elevated to 304.14ms during the final verification gate run.
