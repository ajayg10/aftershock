# AFTERSHOCK — Morning Report (pull-the-plug-drill)

**Tagline:** Break it safely. Understand why. Make it resilient.

- **Generated At:** 2026-12-20T19:21:22.853Z
- **Experiments Executed:** 2

## Executive Summary

Pull-the-plug drill executed real network-jitter chaos against isolated Docker Compose, survived SIGKILL mid-workflow, reconciled environment on reboot, resumed from superstep checkpoint without repeating prior experiments, and compiled verified telemetry.

## Experiments

| Experiment ID | Target       | Fault Type     | State              | Rollback Verified |
| ------------- | ------------ | -------------- | ------------------ | ----------------- |
| exp-03885789  | user-service | network-jitter | TIMED_OUT_ROLLBACK | true              |
| exp-042461e7  | user-service | network-jitter | TIMED_OUT_ROLLBACK | true              |

## Unresolved Risks

- order-service lacks retry/backoff on transient user-service 503 responses
- Configure Tirion provider auth & SONAR_TOKEN in .env to enable automated patch & Quality Gate verification
