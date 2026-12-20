import { createCorrelationContext, headersFromCorrelation } from "@aftershock/shared";
import { percentile } from "./service-kit.js";

export interface WorkloadOptions {
  readonly gatewayUrl: string;
  readonly iterations?: number;
  readonly concurrency?: number;
  readonly experimentId?: string;
  readonly timeoutMs?: number;
}

export interface WorkloadOperationResult {
  readonly stepIndex: number;
  readonly operation: string;
  readonly method: string;
  readonly path: string;
  readonly statusCode: number;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly correlationId: string;
  readonly requestId: string;
  readonly orderId?: string;
  readonly error?: string;
}

export interface WorkloadReport {
  readonly gatewayUrl: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationMs: number;
  readonly totalRequests: number;
  readonly successCount: number;
  readonly failureCount: number;
  readonly errorRate: number;
  readonly statusCodes: Record<string, number>;
  readonly latencyMs: {
    readonly avg: number;
    readonly p50: number;
    readonly p95: number;
    readonly p99: number;
    readonly max: number;
  };
  readonly createdOrderIds: readonly string[];
  readonly correlationIds: readonly string[];
  readonly sampleFailures: readonly WorkloadOperationResult[];
}

const SYNTHETIC_USERS = ["u-1001", "u-1002", "u-1003", "u-1004", "u-1005", "u-1006"] as const;
const SYNTHETIC_SKUS = ["sensor-node", "gateway-unit", "edge-relay", "telemetry-hub"] as const;

export async function runDeterministicWorkload(options: WorkloadOptions): Promise<WorkloadReport> {
  const gatewayUrl = options.gatewayUrl.replace(/\/$/, "");
  const iterations = options.iterations ?? 30;
  const concurrency = Math.max(1, Math.min(10, options.concurrency ?? 3));
  const timeoutMs = options.timeoutMs ?? 4000;

  const startedAt = new Date().toISOString();
  const startedMs = performance.now();
  const results: WorkloadOperationResult[] = [];
  const createdOrderIds: string[] = [];

  let cursor = 0;

  async function runSingle(stepIndex: number): Promise<void> {
    const userId = SYNTHETIC_USERS[stepIndex % SYNTHETIC_USERS.length] ?? "u-1001";
    const sku = SYNTHETIC_SKUS[stepIndex % SYNTHETIC_SKUS.length] ?? "sensor-node";
    const opType = stepIndex % 3;
    const ctx = createCorrelationContext({
      ...(options.experimentId ? { experimentId: options.experimentId } : {})
    });
    const headers = {
      "content-type": "application/json",
      ...headersFromCorrelation(ctx)
    };

    let method = "GET";
    let path = `/api/users/${userId}`;
    let operation = "get_user";
    let body: string | undefined;

    if (opType === 1) {
      method = "POST";
      path = "/api/orders";
      operation = "create_order";
      body = JSON.stringify({ userId, sku, quantity: (stepIndex % 2) + 1 });
    } else if (opType === 2) {
      method = "GET";
      path = `/api/summary/${userId}`;
      operation = "get_summary";
    }

    const opStart = performance.now();
    try {
      const response = await fetch(`${gatewayUrl}${path}`, {
        method,
        headers,
        ...(body ? { body } : {}),
        signal: AbortSignal.timeout(timeoutMs)
      });
      const durationMs = Number((performance.now() - opStart).toFixed(2));
      let orderId: string | undefined;
      if (opType === 1 && response.status === 201) {
        const parsed = (await response.json()) as { order?: { id?: string } };
        orderId = parsed.order?.id;
        if (orderId) createdOrderIds.push(orderId);
      } else {
        await response.arrayBuffer();
      }
      const expectedStatus = opType === 1 ? 201 : 200;
      results.push({
        stepIndex,
        operation,
        method,
        path,
        statusCode: response.status,
        ok: response.status === expectedStatus,
        durationMs,
        correlationId: ctx.correlationId,
        requestId: ctx.requestId,
        ...(orderId ? { orderId } : {})
      });
    } catch (error) {
      const durationMs = Number((performance.now() - opStart).toFixed(2));
      results.push({
        stepIndex,
        operation,
        method,
        path,
        statusCode: 0,
        ok: false,
        durationMs,
        correlationId: ctx.correlationId,
        requestId: ctx.requestId,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  async function worker(): Promise<void> {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= iterations) return;
      await runSingle(idx);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const endedAt = new Date().toISOString();
  const durationMs = Number((performance.now() - startedMs).toFixed(2));
  const statusCodes: Record<string, number> = {};
  for (const r of results) {
    const key = String(r.statusCode);
    statusCodes[key] = (statusCodes[key] ?? 0) + 1;
  }

  const successCount = results.filter((r) => r.ok).length;
  const failureCount = results.length - successCount;
  const latencies = results.map((r) => r.durationMs).sort((a, b) => a - b);
  const avg =
    latencies.length === 0
      ? 0
      : Number((latencies.reduce((acc, v) => acc + v, 0) / latencies.length).toFixed(2));

  return {
    gatewayUrl,
    startedAt,
    endedAt,
    durationMs,
    totalRequests: results.length,
    successCount,
    failureCount,
    errorRate: results.length === 0 ? 0 : Number((failureCount / results.length).toFixed(4)),
    statusCodes,
    latencyMs: {
      avg,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: latencies.at(-1) ?? 0
    },
    createdOrderIds,
    correlationIds: results.map((r) => r.correlationId),
    sampleFailures: results.filter((r) => !r.ok).slice(0, 10)
  };
}
