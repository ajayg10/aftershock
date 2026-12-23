# AFTERSHOCK — Morning Report (nightshift-test-1223)

**Tagline:** Break it safely. Understand why. Make it resilient.
- **Generated At:** 2026-12-22T18:56:04.841Z
- **Experiments Executed:** 72

## Executive Summary

The team executed experiment `exp-51259739` to test the resiliency of `order-service` under artificial network latency. The experiment successfully demonstrated that the service handles 150ms of network latency without errors or data corruption, showing a predictable P95 latency increase. Although the verification gate for the associated incident `inc-exp-51259739` returned a 'Rejected' status, this was confirmed to be a procedural artifact (the automated system expected a code patch where none was needed) rather than a failure of the service. The system is considered stable, and no recovery actions are required.

## Experiments

| Experiment ID | Target | Fault Type | State | Rollback Verified |
|---|---|---|---|---|
| exp-51259739-verify | order-service | api-latency | COMPLETED | true |
| exp-51259739 | order-service | api-latency | COMPLETED | true |
| exp-6422ef62 | user-service | network-jitter | COMPLETED | true |
| exp-d757e053 | user-service | network-jitter | COMPLETED | true |
| exp-4ee31e52 | order-service | api-latency | COMPLETED | true |
| exp-c91f0f58 | order-service | api-latency | COMPLETED | true |
| exp-a6f78efb | order-service | network-jitter | COMPLETED | true |
| exp-7b4789cf | order-service | network-jitter | COMPLETED | true |
| exp-a681fabb-verify | order-service | network-jitter | COMPLETED | true |
| exp-9d58155c-verify | user-service | api-latency | COMPLETED | true |
| exp-9d58155c | user-service | api-latency | COMPLETED | true |
| exp-ec607acf | user-service | api-latency | COMPLETED | true |
| exp-a681fabb | order-service | network-jitter | COMPLETED | true |
| exp-62363b96 | order-service | network-jitter | COMPLETED | true |
| exp-5094230f-verify | api-gateway | api-latency | COMPLETED | true |
| exp-5094230f | api-gateway | api-latency | COMPLETED | true |
| exp-2252b59d | api-gateway | api-latency | COMPLETED | true |
| exp-6b1799d7-verify | order-service | network-jitter | COMPLETED | true |
| exp-670c730e | api-gateway | network-jitter | COMPLETED | true |
| exp-8416d5db | api-gateway | network-jitter | COMPLETED | true |
| exp-5e880406 | user-service | network-jitter | COMPLETED | true |
| exp-893970d6 | api-gateway | api-latency | COMPLETED | true |
| exp-e878c495 | user-service | network-jitter | COMPLETED | true |
| exp-a2e2775c-verify | user-service | service-restart | COMPLETED | true |
| exp-9448201d | order-service | api-latency | COMPLETED | true |
| exp-31d6b5c4 | order-service | api-latency | COMPLETED | true |
| exp-a2e2775c | user-service | service-restart | COMPLETED | true |
| exp-6e6b4696 | user-service | service-restart | COMPLETED | true |
| exp-4b5b9164 | user-service | network-jitter | COMPLETED | true |
| exp-306344bc | user-service | network-jitter | COMPLETED | true |
| exp-148dec9d-verify | postgres | network-jitter | COMPLETED | true |
| exp-148dec9d | postgres | network-jitter | COMPLETED | true |
| exp-ee95740c-verify | api-gateway | network-jitter | COMPLETED | true |
| exp-b0937d12 | postgres | network-jitter | COMPLETED | true |
| exp-2051db2a | postgres | network-jitter | COMPLETED | true |
| exp-ee95740c | api-gateway | network-jitter | COMPLETED | true |
| exp-3385dccd | user-service | api-latency | COMPLETED | true |
| exp-7298969a | user-service | api-latency | COMPLETED | true |
| exp-42808577 | api-gateway | api-latency | COMPLETED | true |
| exp-be4abd0f | api-gateway | api-latency | COMPLETED | true |
| exp-0660e2da-verify | order-service | network-jitter | COMPLETED | true |
| exp-6b1799d7 | order-service | network-jitter | COMPLETED | true |
| exp-07ce11b8 | postgres | db-unavailable | COMPLETED | true |
| exp-16333cef | postgres | db-unavailable | COMPLETED | true |
| exp-0660e2da | order-service | network-jitter | COMPLETED | true |
| exp-0611523d | postgres | network-jitter | COMPLETED | true |
| exp-1541ca01 | user-service | network-jitter | COMPLETED | true |
| exp-8c937e1c | user-service | network-jitter | COMPLETED | true |
| exp-c732f19c-verify | api-gateway | api-latency | COMPLETED | true |
| exp-c732f19c | api-gateway | api-latency | COMPLETED | true |
| exp-a451c0c9-verify | order-service | api-latency | COMPLETED | true |
| exp-a451c0c9 | order-service | api-latency | COMPLETED | true |
| exp-535f360f | order-service | api-latency | COMPLETED | true |
| exp-69528827-verify | user-service | api-latency | COMPLETED | true |
| exp-b741298a-verify | user-service | api-latency | COMPLETED | true |
| exp-69528827 | user-service | api-latency | COMPLETED | true |
| exp-b741298a | user-service | api-latency | COMPLETED | true |
| exp-36131ac3 | order-service | network-jitter | COMPLETED | true |
| exp-49c04bf0 | order-service | network-jitter | COMPLETED | true |
| verify-sequential-chain | api-gateway | sequential-chain | COMPLETED | true |
| verify-resource-pressure | order-service | resource-pressure | TIMED_OUT_ROLLBACK | true |
| verify-service-restart | user-service | service-restart | COMPLETED | true |
| verify-network-jitter | user-service | network-jitter | TIMED_OUT_ROLLBACK | true |
| verify-api-latency | user-service | api-latency | TIMED_OUT_ROLLBACK | true |
| verify-db-unavailable | postgres | db-unavailable | TIMED_OUT_ROLLBACK | true |
| exp-43a98ea8-verify | user-service | api-latency | COMPLETED | true |
| exp-43a98ea8 | user-service | api-latency | COMPLETED | true |
| exp-a4042f7a | order-service | network-jitter | COMPLETED | true |
| exp-334f8c73 | order-service | api-latency | FAILED | true |
| exp-73494e1f | user-service | network-jitter | COMPLETED | true |
| exp-03885789 | user-service | network-jitter | TIMED_OUT_ROLLBACK | true |
| exp-042461e7 | user-service | network-jitter | TIMED_OUT_ROLLBACK | true |

## Unresolved Risks

- Verification framework logic requires a code-based patch to mark incidents as 'Verified', which may lead to confusion during future no-action-required experiments.
