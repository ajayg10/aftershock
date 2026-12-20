# AFTERSHOCK — Pre-Chaos Baseline Report

- **Generated At:** 2026-12-20T16:45:25.161Z
- **Environment:** `isolated-docker`
- **Overall Status:** PASS (Healthy Baseline)

## Service Health & Metrics

| Service       | Healthy | Ready | Requests | Errors | Error Rate | p95 Latency (ms) |
| ------------- | ------- | ----- | -------: | -----: | ---------: | ---------------: |
| api-gateway   | true    | true  |       31 |      0 |          0 |           191.46 |
| user-service  | true    | true  |       31 |      0 |          0 |            19.93 |
| order-service | true    | true  |       21 |      0 |          0 |           101.11 |

## Deterministic Workload Summary

- **Total Requests:** 30
- **Succeeded / Failed:** 30 / 0
- **Error Rate:** 0.00%
- **Latency (ms):** avg=83.71, p50=82.18, p95=183.97, p99=186.79, max=186.79
- **Orders Created:** 10

## Synthetic Data Integrity (PostgreSQL)

- **Users:** 6
- **Orders:** 27
- **Orphaned Orders:** 0
- **Invalid Amounts:** 0
- **Integrity Check:** OK
