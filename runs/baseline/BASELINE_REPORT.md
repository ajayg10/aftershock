# AFTERSHOCK — Pre-Chaos Baseline Report

- **Generated At:** 2026-12-21T05:16:14.586Z
- **Environment:** `isolated-docker`
- **Overall Status:** PASS (Healthy Baseline)

## Service Health & Metrics

| Service       | Healthy | Ready | Requests | Errors | Error Rate | p95 Latency (ms) |
| ------------- | ------- | ----- | -------: | -----: | ---------: | ---------------: |
| api-gateway   | true    | true  |       19 |      0 |          0 |            95.86 |
| user-service  | true    | true  |       19 |      0 |          0 |             7.67 |
| order-service | true    | true  |       13 |      0 |          0 |            18.99 |

## Deterministic Workload Summary

- **Total Requests:** 18
- **Succeeded / Failed:** 18 / 0
- **Error Rate:** 0.00%
- **Latency (ms):** avg=58.8, p50=70.09, p95=179.02, p99=179.02, max=179.02
- **Orders Created:** 6

## Synthetic Data Integrity (PostgreSQL)

- **Users:** 6
- **Orders:** 151
- **Orphaned Orders:** 0
- **Invalid Amounts:** 0
- **Integrity Check:** OK
