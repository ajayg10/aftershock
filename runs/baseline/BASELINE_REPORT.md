# AFTERSHOCK — Pre-Chaos Baseline Report

- **Generated At:** 2026-12-22T11:23:34.254Z
- **Environment:** `isolated-docker`
- **Overall Status:** PASS (Healthy Baseline)

## Service Health & Metrics

| Service       | Healthy | Ready | Requests | Errors | Error Rate | p95 Latency (ms) |
| ------------- | ------- | ----- | -------: | -----: | ---------: | ---------------: |
| api-gateway   | true    | true  |       19 |      0 |          0 |            12.78 |
| user-service  | true    | true  |       19 |      0 |          0 |             2.64 |
| order-service | true    | true  |       13 |      0 |          0 |             8.59 |

## Deterministic Workload Summary

- **Total Requests:** 18
- **Succeeded / Failed:** 18 / 0
- **Error Rate:** 0.00%
- **Latency (ms):** avg=8.24, p50=6.87, p95=16.02, p99=16.02, max=16.02
- **Orders Created:** 6

## Synthetic Data Integrity (PostgreSQL)

- **Users:** 6
- **Orders:** 1026
- **Orphaned Orders:** 0
- **Invalid Amounts:** 0
- **Integrity Check:** OK
