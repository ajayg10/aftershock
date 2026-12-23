# AFTERSHOCK — Pre-Chaos Baseline Report

- **Generated At:** 2026-12-23T09:37:32.146Z
- **Environment:** `isolated-docker`
- **Overall Status:** PASS (Healthy Baseline)

## Service Health & Metrics

| Service | Healthy | Ready | Requests | Errors | Error Rate | p95 Latency (ms) |
|---|---|---|---:|---:|---:|---:|
| api-gateway | true | true | 19 | 0 | 0 | 60.15 |
| user-service | true | true | 19 | 0 | 0 | 50.93 |
| order-service | true | true | 13 | 0 | 0 | 57.16 |

## Deterministic Workload Summary

- **Total Requests:** 18
- **Succeeded / Failed:** 18 / 0
- **Error Rate:** 0.00%
- **Latency (ms):** avg=25.52, p50=16.06, p95=64.33, p99=64.33, max=64.33
- **Orders Created:** 6

## Synthetic Data Integrity (PostgreSQL)

- **Users:** 6
- **Orders:** 1583
- **Orphaned Orders:** 0
- **Invalid Amounts:** 0
- **Integrity Check:** OK
