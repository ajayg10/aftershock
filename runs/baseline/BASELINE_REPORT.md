# AFTERSHOCK — Pre-Chaos Baseline Report

- **Generated At:** 2026-12-22T08:05:01.167Z
- **Environment:** `isolated-docker`
- **Overall Status:** PASS (Healthy Baseline)

## Service Health & Metrics

| Service       | Healthy | Ready | Requests | Errors | Error Rate | p95 Latency (ms) |
| ------------- | ------- | ----- | -------: | -----: | ---------: | ---------------: |
| api-gateway   | true    | true  |       19 |      0 |          0 |           575.26 |
| user-service  | true    | true  |       19 |      0 |          0 |            71.18 |
| order-service | true    | true  |       13 |      0 |          0 |           447.46 |

## Deterministic Workload Summary

- **Total Requests:** 18
- **Succeeded / Failed:** 18 / 0
- **Error Rate:** 0.00%
- **Latency (ms):** avg=142.71, p50=79.05, p95=586.08, p99=586.08, max=586.08
- **Orders Created:** 6

## Synthetic Data Integrity (PostgreSQL)

- **Users:** 6
- **Orders:** 330
- **Orphaned Orders:** 0
- **Invalid Amounts:** 0
- **Integrity Check:** OK
