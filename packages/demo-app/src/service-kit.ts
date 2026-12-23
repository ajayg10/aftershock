import type { Express, NextFunction, Request, Response } from "express";
import express from "express";
import {
  CORRELATION_ID_HEADER,
  EXPERIMENT_ID_HEADER,
  REQUEST_ID_HEADER,
  createCorrelationContext,
  createLogger,
  headersFromCorrelation,
  type CorrelationContext,
  type StructuredLogger,
  type TargetService
} from "@aftershock/shared";

export interface RequestWithContext extends Request {
  correlation: CorrelationContext;
  log: StructuredLogger;
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round((sorted[idx] ?? 0) * 100) / 100;
}

export class MetricsTracker {
  private requestCount = 0;
  private errorCount = 0;
  private dependencyErrors = 0;
  private readonly statusCodes: Record<string, number> = {};
  private readonly latencies: number[] = [];
  private readonly maxSamples = 2000;

  constructor(private readonly service: TargetService) {}

  recordRequest(statusCode: number, durationMs: number): void {
    this.requestCount += 1;
    if (statusCode >= 500) {
      this.errorCount += 1;
    }
    const key = String(statusCode);
    this.statusCodes[key] = (this.statusCodes[key] ?? 0) + 1;
    this.latencies.push(durationMs);
    if (this.latencies.length > this.maxSamples) {
      this.latencies.shift();
    }
  }

  recordDependencyError(): void {
    this.dependencyErrors += 1;
  }

  reset(): void {
    this.requestCount = 0;
    this.errorCount = 0;
    this.dependencyErrors = 0;
    for (const k of Object.keys(this.statusCodes)) {
      delete this.statusCodes[k];
    }
    this.latencies.length = 0;
  }

  snapshot(healthy = true, ready = true) {
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const mem = process.memoryUsage();
    return {
      service: this.service,
      healthy,
      ready,
      requestCount: this.requestCount,
      errorCount: this.errorCount,
      errorRate:
        this.requestCount === 0 ? 0 : Number((this.errorCount / this.requestCount).toFixed(4)),
      dependencyErrors: this.dependencyErrors,
      statusCodes: { ...this.statusCodes },
      latencyMs: {
        avg: sorted.length === 0 ? 0 : Number((sum / sorted.length).toFixed(2)),
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99)
      },
      memoryRssMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      uptimeSeconds: Math.round(process.uptime()),
      capturedAt: new Date().toISOString()
    };
  }
}

export function createServiceApp(
  service: TargetService,
  readinessCheck: () => Promise<{ ready: boolean; details?: Record<string, unknown> }>
): {
  app: Express;
  logger: StructuredLogger;
  metrics: MetricsTracker;
} {
  const logger = createLogger(`demo-${service}`, process.env.LOG_LEVEL ?? "info");
  const metrics = new MetricsTracker(service);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const started = performance.now();
    const ctx = createCorrelationContext({
      requestId: req.header(REQUEST_ID_HEADER) ?? undefined,
      correlationId: req.header(CORRELATION_ID_HEADER) ?? undefined,
      experimentId: req.header(EXPERIMENT_ID_HEADER) ?? undefined
    });

    const reqWithCtx = req as RequestWithContext;
    reqWithCtx.correlation = ctx;
    reqWithCtx.log = logger.child({
      requestId: ctx.requestId,
      correlationId: ctx.correlationId,
      ...(ctx.experimentId ? { experimentId: ctx.experimentId } : {})
    });

    for (const [k, v] of Object.entries(headersFromCorrelation(ctx))) {
      res.setHeader(k, v);
    }

    res.on("finish", () => {
      if (req.path === "/health" || req.path === "/ready" || req.path === "/metrics") {
        return;
      }
      const durationMs = Number((performance.now() - started).toFixed(2));
      metrics.recordRequest(res.statusCode, durationMs);
      reqWithCtx.log.info(
        {
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs
        },
        "request completed"
      );
    });

    next();
  });

  app.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      service,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString()
    });
  });

  app.get("/ready", async (_req: Request, res: Response) => {
    try {
      const check = await readinessCheck();
      res.status(check.ready ? 200 : 503).json({
        ready: check.ready,
        service,
        ...(check.details ? { details: check.details } : {}),
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      res.status(503).json({
        ready: false,
        service,
        error: error instanceof Error ? error.message : String(error),
        timestamp: new Date().toISOString()
      });
    }
  });

  app.get("/metrics", async (_req: Request, res: Response) => {
    let ready = false;
    try {
      ready = (await readinessCheck()).ready;
    } catch {
      ready = false;
    }
    res.status(200).json(metrics.snapshot(true, ready));
  });

  app.post("/metrics/reset", (_req: Request, res: Response) => {
    metrics.reset();
    res.status(200).json({ reset: true, service });
  });

  return { app, logger, metrics };
}

export type CircuitState = "closed" | "open" | "half-open";

export class CircuitOpenError extends Error {
  constructor(readonly circuit: string) {
    super(`Circuit breaker open for ${circuit}`);
    this.name = "CircuitOpenError";
  }
}

export interface CircuitBreakerOptions {
  name?: string;
  /** Consecutive failures that trip the breaker. */
  failureThreshold?: number;
  /** How long the breaker stays open before allowing a single probe. */
  resetTimeoutMs?: number;
  now?: () => number;
}

/** Minimal consecutive-failure circuit breaker with a single half-open probe. */
export class CircuitBreaker {
  readonly name: string;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly now: () => number;
  private failures = 0;
  private openedAt = 0;
  private current: CircuitState = "closed";
  private probeInFlight = false;

  constructor(options: CircuitBreakerOptions = {}) {
    this.name = options.name ?? "upstream";
    this.failureThreshold = options.failureThreshold ?? 5;
    this.resetTimeoutMs = options.resetTimeoutMs ?? 5000;
    this.now = options.now ?? Date.now;
  }

  get state(): CircuitState {
    if (this.current === "open" && this.now() - this.openedAt >= this.resetTimeoutMs) {
      return "half-open";
    }
    return this.current;
  }

  /** Returns true if a request may proceed (claims the probe slot when half-open). */
  tryAcquire(): boolean {
    const state = this.state;
    if (state === "closed") return true;
    if (state === "half-open" && !this.probeInFlight) {
      this.current = "half-open";
      this.probeInFlight = true;
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.current = "closed";
    this.probeInFlight = false;
  }

  recordFailure(): void {
    this.probeInFlight = false;
    this.failures += 1;
    if (this.current === "half-open" || this.failures >= this.failureThreshold) {
      this.current = "open";
      this.openedAt = this.now();
    }
  }

  retryAfterSeconds(): number {
    const remaining = this.resetTimeoutMs - (this.now() - this.openedAt);
    return Math.max(1, Math.ceil(remaining / 1000));
  }
}

export interface RetryOptions {
  /** Extra attempts after the first one. */
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Response statuses treated as transient. */
  retryStatuses?: readonly number[];
  /** Retry when fetch itself throws (connection error / timeout). */
  retryOnNetworkError?: boolean;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export const TRANSIENT_STATUSES: readonly number[] = [502, 503, 504];

/** Exponential backoff with equal jitter: half deterministic, half random. */
export function computeBackoffDelay(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  random: () => number = Math.random
): number {
  const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

/**
 * fetchWithCorrelation plus bounded retry (exponential backoff + jitter) on transient
 * failures, optionally guarded by a circuit breaker. The final response is returned as-is
 * so callers keep their existing status handling.
 */
export async function fetchWithResilience(
  url: string,
  ctx: CorrelationContext,
  init: RequestInit & { timeoutMs?: number; retry?: RetryOptions; breaker?: CircuitBreaker } = {}
): Promise<globalThis.Response> {
  const { retry = {}, breaker, ...fetchInit } = init;
  const retries = retry.retries ?? 2;
  const baseDelayMs = retry.baseDelayMs ?? 50;
  const maxDelayMs = retry.maxDelayMs ?? 500;
  const statuses = retry.retryStatuses ?? TRANSIENT_STATUSES;
  const retryOnNetworkError = retry.retryOnNetworkError ?? true;
  const sleep = retry.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = retry.random ?? Math.random;

  if (breaker && !breaker.tryAcquire()) {
    throw new CircuitOpenError(breaker.name);
  }

  for (let attempt = 0; ; attempt += 1) {
    const canRetry = attempt < retries;
    let response: globalThis.Response | undefined;
    try {
      response = await fetchWithCorrelation(url, ctx, fetchInit);
    } catch (error) {
      if (!canRetry || !retryOnNetworkError) {
        breaker?.recordFailure();
        throw error;
      }
    }

    if (response) {
      if (!statuses.includes(response.status) || !canRetry) {
        if (response.status >= 500) breaker?.recordFailure();
        else breaker?.recordSuccess();
        return response;
      }
      // Drain the body so the connection can be reused before retrying.
      await response.body?.cancel().catch(() => undefined);
    }
    await sleep(computeBackoffDelay(attempt, baseDelayMs, maxDelayMs, random));
  }
}

export async function fetchWithCorrelation(
  url: string,
  ctx: CorrelationContext,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<globalThis.Response> {
  const { timeoutMs = 5000, headers, ...rest } = init;
  return fetch(url, {
    ...rest,
    headers: {
      "content-type": "application/json",
      ...headersFromCorrelation(ctx),
      ...(headers as Record<string, string> | undefined)
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
}
