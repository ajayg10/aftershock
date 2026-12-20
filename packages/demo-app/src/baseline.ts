import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadConfig } from "@aftershock/shared";
import { runDeterministicWorkload, type WorkloadReport } from "./load-generator.js";

const { Pool } = pg;

export interface ServiceProbe {
  readonly service: string;
  readonly url: string;
  readonly healthy: boolean;
  readonly ready: boolean;
  readonly metrics?: Record<string, unknown>;
}

export interface DataIntegrityReport {
  readonly ok: boolean;
  readonly userCount: number;
  readonly orderCount: number;
  readonly orphanedOrders: number;
  readonly invalidAmounts: number;
}

export interface BaselineReport {
  readonly generatedAt: string;
  readonly environment: string;
  readonly services: readonly ServiceProbe[];
  readonly workload: WorkloadReport;
  readonly dataIntegrity: DataIntegrityReport;
  readonly allHealthy: boolean;
  readonly passed: boolean;
}

export async function probeService(service: string, baseUrl: string): Promise<ServiceProbe> {
  const url = baseUrl.replace(/\/$/, "");
  let healthy = false;
  let ready = false;
  let metrics: Record<string, unknown> | undefined;

  try {
    const h = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    healthy = h.ok;
  } catch {
    healthy = false;
  }
  try {
    const r = await fetch(`${url}/ready`, { signal: AbortSignal.timeout(2000) });
    ready = r.ok;
  } catch {
    ready = false;
  }
  try {
    const m = await fetch(`${url}/metrics`, { signal: AbortSignal.timeout(2000) });
    if (m.ok) {
      metrics = (await m.json()) as Record<string, unknown>;
    }
  } catch {
    metrics = undefined;
  }

  return { service, url, healthy, ready, ...(metrics ? { metrics } : {}) };
}

export async function checkDatabaseIntegrity(postgresUrl: string): Promise<DataIntegrityReport> {
  const pool = new Pool({ connectionString: postgresUrl, connectionTimeoutMillis: 3000 });
  try {
    const [users, orders, orphans, invalid] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS cnt FROM users"),
      pool.query("SELECT COUNT(*)::int AS cnt FROM orders"),
      pool.query(
        "SELECT COUNT(*)::int AS cnt FROM orders o LEFT JOIN users u ON o.user_id = u.id WHERE u.id IS NULL"
      ),
      pool.query("SELECT COUNT(*)::int AS cnt FROM orders WHERE total_cents <= 0 OR quantity <= 0")
    ]);
    const userCount = (users.rows[0] as { cnt: number }).cnt;
    const orderCount = (orders.rows[0] as { cnt: number }).cnt;
    const orphanedOrders = (orphans.rows[0] as { cnt: number }).cnt;
    const invalidAmounts = (invalid.rows[0] as { cnt: number }).cnt;
    return {
      ok: userCount > 0 && orphanedOrders === 0 && invalidAmounts === 0,
      userCount,
      orderCount,
      orphanedOrders,
      invalidAmounts
    };
  } finally {
    await pool.end();
  }
}

export async function generateBaselineReport(options?: {
  outDir?: string;
  iterations?: number;
}): Promise<BaselineReport> {
  const config = loadConfig();
  const outDir = options?.outDir ?? resolve(config.RUNS_DIR, "baseline");
  mkdirSync(outDir, { recursive: true });

  // Reset metrics before baseline measurement so counts reflect the deterministic run cleanly
  await Promise.allSettled([
    fetch(`${config.DEMO_GATEWAY_URL}/metrics/reset`, { method: "POST" }),
    fetch(`${config.DEMO_USER_SERVICE_URL}/metrics/reset`, { method: "POST" }),
    fetch(`${config.DEMO_ORDER_SERVICE_URL}/metrics/reset`, { method: "POST" })
  ]);

  const workload = await runDeterministicWorkload({
    gatewayUrl: config.DEMO_GATEWAY_URL,
    iterations: options?.iterations ?? 30,
    concurrency: 3
  });

  const [services, dataIntegrity] = await Promise.all([
    Promise.all([
      probeService("api-gateway", config.DEMO_GATEWAY_URL),
      probeService("user-service", config.DEMO_USER_SERVICE_URL),
      probeService("order-service", config.DEMO_ORDER_SERVICE_URL)
    ]),
    checkDatabaseIntegrity(config.DEMO_POSTGRES_URL)
  ]);

  const allHealthy = services.every((s) => s.healthy && s.ready);
  const passed = allHealthy && workload.failureCount === 0 && dataIntegrity.ok;

  const report: BaselineReport = {
    generatedAt: new Date().toISOString(),
    environment: config.CHAOS_ALLOWED_ENV,
    services,
    workload,
    dataIntegrity,
    allHealthy,
    passed
  };

  writeFileSync(join(outDir, "baseline-report.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(outDir, "BASELINE_REPORT.md"), formatBaselineMarkdown(report));
  return report;
}

function formatBaselineMarkdown(report: BaselineReport): string {
  const lines = [
    "# AFTERSHOCK — Pre-Chaos Baseline Report",
    "",
    `- **Generated At:** ${report.generatedAt}`,
    `- **Environment:** \`${report.environment}\``,
    `- **Overall Status:** ${report.passed ? "PASS (Healthy Baseline)" : "FAIL"}`,
    "",
    "## Service Health & Metrics",
    "",
    "| Service | Healthy | Ready | Requests | Errors | Error Rate | p95 Latency (ms) |",
    "|---|---|---|---:|---:|---:|---:|",
    ...report.services.map((s) => {
      const m = s.metrics as
        | {
            requestCount?: number;
            errorCount?: number;
            errorRate?: number;
            latencyMs?: { p95?: number };
          }
        | undefined;
      return `| ${s.service} | ${s.healthy} | ${s.ready} | ${m?.requestCount ?? 0} | ${m?.errorCount ?? 0} | ${m?.errorRate ?? 0} | ${m?.latencyMs?.p95 ?? 0} |`;
    }),
    "",
    "## Deterministic Workload Summary",
    "",
    `- **Total Requests:** ${report.workload.totalRequests}`,
    `- **Succeeded / Failed:** ${report.workload.successCount} / ${report.workload.failureCount}`,
    `- **Error Rate:** ${(report.workload.errorRate * 100).toFixed(2)}%`,
    `- **Latency (ms):** avg=${report.workload.latencyMs.avg}, p50=${report.workload.latencyMs.p50}, p95=${report.workload.latencyMs.p95}, p99=${report.workload.latencyMs.p99}, max=${report.workload.latencyMs.max}`,
    `- **Orders Created:** ${report.workload.createdOrderIds.length}`,
    "",
    "## Synthetic Data Integrity (PostgreSQL)",
    "",
    `- **Users:** ${report.dataIntegrity.userCount}`,
    `- **Orders:** ${report.dataIntegrity.orderCount}`,
    `- **Orphaned Orders:** ${report.dataIntegrity.orphanedOrders}`,
    `- **Invalid Amounts:** ${report.dataIntegrity.invalidAmounts}`,
    `- **Integrity Check:** ${report.dataIntegrity.ok ? "OK" : "FAILED"}`,
    ""
  ];
  return lines.join("\n");
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  const report = await generateBaselineReport();
  console.log(
    JSON.stringify({
      passed: report.passed,
      totalRequests: report.workload.totalRequests,
      errorRate: report.workload.errorRate,
      p95Ms: report.workload.latencyMs.p95,
      dataIntegrityOk: report.dataIntegrity.ok
    })
  );
  if (!report.passed) {
    process.exitCode = 1;
  }
}
