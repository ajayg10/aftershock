# AFTERSHOCK — Morning Report (nightshift-6h-1223-c)

**Tagline:** Break it safely. Understand why. Make it resilient.
- **Generated At:** 2026-12-23T09:15:02.954Z
- **Experiments Executed:** 95

## Executive Summary

Operations today included addressing multiple high-severity incidents. Incident `inc-exp-847e14f8` was resolved by implementing `fetchWithRetry` in `service-kit.ts` and refactoring `api-gateway.ts` and `order-service.ts`, passing local validation. 

Conversely, the fix for `inc-exp-c64260fa` failed verification due to missing environment commits and remains pending with the Recovery Engineer. A new incident, `inc-exp-1adbe061`, has been identified (100% error rate), for which recovery efforts are currently pending deployment and verification. Other reviewed incidents (`inc-exp-0a5b8601`, `inc-exp-9f3d722f`, `inc-exp-c7440112`, `inc-exp-6def37a7`) demonstrated successful system resilience, although some were hampered by missing telemetry.

## Experiments

| Experiment ID | Target | Fault Type | State | Rollback Verified |
|---|---|---|---|---|
| exp-1adbe061 | user-service | network-jitter | COMPLETED | true |
| exp-4ee63908 | order-service | network-jitter | COMPLETED | true |
| exp-c64260fa-verify | user-service | network-jitter | COMPLETED | true |
| exp-c64260fa | user-service | network-jitter | COMPLETED | true |
| exp-8d58208b | user-service | resource-pressure | COMPLETED | true |
| exp-9f3d722f | api-gateway | api-latency | COMPLETED | true |
| exp-6def37a7 | api-gateway | resource-pressure | COMPLETED | true |
| exp-847e14f8 | user-service | network-jitter | COMPLETED | true |
| exp-c7440112 | order-service | resource-pressure | COMPLETED | true |
| exp-0a5b8601 | api-gateway | service-restart | COMPLETED | true |
| exp-dc1101e9 | api-gateway | service-restart | COMPLETED | true |
| exp-fe47b884 | user-service | api-latency | COMPLETED | true |
| exp-7aa0d5f8-verify | order-service | db-unavailable | COMPLETED | true |
| exp-7aa0d5f8 | order-service | db-unavailable | COMPLETED | true |
| exp-8ba60e58 | order-service | resource-pressure | COMPLETED | true |
| exp-8e622c1a | user-service | network-jitter | COMPLETED | true |
| exp-b86477ab | api-gateway | api-latency | COMPLETED | true |
| exp-15851397-verify | api-gateway | api-latency | COMPLETED | true |
| exp-15851397 | api-gateway | api-latency | COMPLETED | true |
| exp-58992c70-verify | user-service | resource-pressure | COMPLETED | true |
| exp-58992c70 | user-service | resource-pressure | COMPLETED | true |
| exp-6582e1d8 | user-service | resource-pressure | COMPLETED | true |
| exp-e7b498f8 | order-service | service-restart | COMPLETED | true |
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

- Deployment Failure: The fix for `inc-exp-c64260fa` (retry policies) is not deployed, resulting in persistent 100% failure rates.
- Pending Recovery: The fix for `inc-exp-1adbe061` is pending deployment and verification.
- Data Availability: Multiple incidents (`inc-exp-0a5b8601`, `inc-exp-9f3d722f`, `inc-exp-c7440112`, `inc-exp-1adbe061`) have missing or inaccessible experiment telemetry, complicating verification.
- Verification Reliability: Transient issues retrieving incident metadata continue to affect the automated verification system.
