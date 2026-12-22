import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AppConfig, TargetService } from "@aftershock/shared";
import {
  checkDatabaseIntegrity,
  probeService,
  runDeterministicWorkload,
  type DataIntegrityReport,
  type WorkloadReport
} from "@aftershock/demo-app";
import { CONTAINER_MAP, type ExperimentRecord } from "@aftershock/chaos-engine";

const execFileAsync = promisify(execFile);

export interface ContainerResourceSample {
  readonly container: string;
  readonly service: TargetService;
  readonly cpuPercent: number;
  readonly memoryUsageMb: number;
  readonly memoryLimitMb: number;
  readonly memoryPercent: number;
}

export interface ServiceMetricSample {
  readonly service: TargetService;
  readonly healthy: boolean;
  readonly ready: boolean;
  readonly requestCount: number;
  readonly errorCount: number;
  readonly errorRate: number;
  readonly dependencyErrors: number;
  readonly statusCodes: Record<string, number>;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
  readonly p99LatencyMs: number;
  readonly avgLatencyMs: number;
}

export interface TelemetrySample {
  readonly timestamp: string;
  readonly services: readonly ServiceMetricSample[];
  readonly resources: readonly ContainerResourceSample[];
}

export interface CorrelatedLogEntry {
  readonly service: string;
  readonly timestamp: string;
  readonly level: string;
  readonly correlationId?: string;
  readonly requestId?: string;
  readonly experimentId?: string;
  readonly statusCode?: number;
  readonly msg: string;
  readonly errorMessage?: string;
}

export interface ObservationPacket {
  readonly experimentId: string;
  readonly collectedAt: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly experimentState: string;
  readonly samples: readonly TelemetrySample[];
  readonly workload: WorkloadReport;
  readonly dataIntegrity: DataIntegrityReport;
  readonly recoveryTimeMs: number | null;
  readonly autoRecovered: boolean;
  readonly correlatedLogs: readonly CorrelatedLogEntry[];
  readonly evidencePath: string;
}

function parsePercent(raw: string | undefined): number {
  if (!raw) return 0;
  const num = Number.parseFloat(raw.replace("%", "").trim());
  return Number.isFinite(num) ? num : 0;
}

function parseMemoryMb(raw: string | undefined): number {
  if (!raw) return 0;
  const match = /^(\d+(?:\.\d+)?)\s{0,4}([KMG]i?B)/i.exec(raw.trim());
  if (!match) return 0;
  const val = Number.parseFloat(match[1] ?? "0");
  const unit = (match[2] ?? "B").toUpperCase();
  if (unit.startsWith("G")) return Number((val * 1024).toFixed(2));
  if (unit.startsWith("M")) return Number(val.toFixed(2));
  if (unit.startsWith("K")) return Number((val / 1024).toFixed(2));
  return Number((val / (1024 * 1024)).toFixed(2));
}

export class TelemetryCollector {
  private readonly observationsDir: string;

  constructor(private readonly config: AppConfig) {
    this.observationsDir = join(config.RUNS_DIR, "observations");
    mkdirSync(this.observationsDir, { recursive: true });
  }

  async sampleServices(): Promise<TelemetrySample> {
    const targets: Array<{ service: TargetService; url: string }> = [
      { service: "api-gateway", url: this.config.DEMO_GATEWAY_URL },
      { service: "user-service", url: this.config.DEMO_USER_SERVICE_URL },
      { service: "order-service", url: this.config.DEMO_ORDER_SERVICE_URL }
    ];

    const [probes, resources] = await Promise.all([
      Promise.all(targets.map((t) => probeService(t.service, t.url))),
      this.collectDockerStats()
    ]);

    const services: ServiceMetricSample[] = probes.map((p, idx) => {
      const m = p.metrics as
        | {
            requestCount?: number;
            errorCount?: number;
            errorRate?: number;
            dependencyErrors?: number;
            statusCodes?: Record<string, number>;
            latencyMs?: { avg?: number; p50?: number; p95?: number; p99?: number };
          }
        | undefined;
      return {
        service: targets[idx]?.service ?? "api-gateway",
        healthy: p.healthy,
        ready: p.ready,
        requestCount: m?.requestCount ?? 0,
        errorCount: m?.errorCount ?? 0,
        errorRate: m?.errorRate ?? 0,
        dependencyErrors: m?.dependencyErrors ?? 0,
        statusCodes: m?.statusCodes ?? {},
        avgLatencyMs: m?.latencyMs?.avg ?? 0,
        p50LatencyMs: m?.latencyMs?.p50 ?? 0,
        p95LatencyMs: m?.latencyMs?.p95 ?? 0,
        p99LatencyMs: m?.latencyMs?.p99 ?? 0
      };
    });

    return {
      timestamp: new Date().toISOString(),
      services,
      resources
    };
  }

  async collectDockerStats(): Promise<ContainerResourceSample[]> {
    const entries = Object.entries(CONTAINER_MAP) as Array<[TargetService, string]>;
    const containers = entries.map(([, name]) => name);
    try {
      const { stdout } = await execFileAsync(
        "docker",
        ["stats", "--no-stream", "--format", "{{json .}}", ...containers],
        { timeout: 6000, windowsHide: true }
      );
      const samples: ContainerResourceSample[] = [];
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as {
            Name?: string;
            CPUPerc?: string;
            MemUsage?: string;
            MemPerc?: string;
          };
          const serviceEntry = entries.find(([, cName]) => cName === parsed.Name);
          if (!serviceEntry) continue;
          const [usageRaw, limitRaw] = (parsed.MemUsage ?? "").split("/");
          samples.push({
            container: serviceEntry[1],
            service: serviceEntry[0],
            cpuPercent: parsePercent(parsed.CPUPerc),
            memoryUsageMb: parseMemoryMb(usageRaw),
            memoryLimitMb: parseMemoryMb(limitRaw),
            memoryPercent: parsePercent(parsed.MemPerc)
          });
        } catch {
          // Ignore unparseable line
        }
      }
      return samples;
    } catch {
      return [];
    }
  }

  private parseDockerLogLines(
    service: TargetService,
    rawOutput: string,
    predicate?: (obj: { correlationId?: string; experimentId?: string; level?: string }) => boolean
  ): CorrelatedLogEntry[] {
    const entries: CorrelatedLogEntry[] = [];
    for (const line of rawOutput.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      try {
        const obj = JSON.parse(trimmed) as {
          time?: string;
          level?: string;
          correlationId?: string;
          requestId?: string;
          experimentId?: string;
          statusCode?: number;
          msg?: string;
          err?: { message?: string };
        };
        if (predicate && !predicate(obj)) continue;
        entries.push({
          service,
          timestamp: obj.time ?? new Date().toISOString(),
          level: obj.level ?? "info",
          ...(obj.correlationId ? { correlationId: obj.correlationId } : {}),
          ...(obj.requestId ? { requestId: obj.requestId } : {}),
          ...(obj.experimentId ? { experimentId: obj.experimentId } : {}),
          ...(obj.statusCode !== undefined ? { statusCode: obj.statusCode } : {}),
          msg: obj.msg ?? "",
          ...(obj.err?.message ? { errorMessage: obj.err.message } : {})
        });
      } catch {
        // Skip non-JSON lines
      }
    }
    return entries;
  }

  async collectCorrelatedLogs(options: {
    sinceIso: string;
    correlationIds: ReadonlySet<string>;
    experimentId: string;
  }): Promise<CorrelatedLogEntry[]> {
    const services: TargetService[] = ["api-gateway", "user-service", "order-service"];
    const entries: CorrelatedLogEntry[] = [];

    for (const service of services) {
      const container = CONTAINER_MAP[service];
      try {
        const { stdout, stderr } = await execFileAsync(
          "docker",
          ["logs", "--since", options.sinceIso, "--tail", "300", container],
          { timeout: 5000, windowsHide: true }
        );
        entries.push(
          ...this.parseDockerLogLines(
            service,
            `${stdout}\n${stderr}`,
            (obj) =>
              Boolean(obj.correlationId && options.correlationIds.has(obj.correlationId)) ||
              obj.experimentId === options.experimentId ||
              obj.level === "error" ||
              obj.level === "warn"
          )
        );
      } catch {
        // Container logs unavailable in non-Docker unit test
      }
    }

    return entries.sort((a, b) => a.timestamp.localeCompare(b.timestamp)).slice(-200);
  }

  async collectRecentLogs(limit = 80): Promise<CorrelatedLogEntry[]> {
    const services: TargetService[] = ["api-gateway", "user-service", "order-service"];
    const entries: CorrelatedLogEntry[] = [];

    for (const service of services) {
      const container = CONTAINER_MAP[service];
      try {
        const { stdout, stderr } = await execFileAsync(
          "docker",
          ["logs", "--tail", String(Math.min(100, limit)), container],
          { timeout: 3000, windowsHide: true }
        );
        entries.push(...this.parseDockerLogLines(service, `${stdout}\n${stderr}`));
      } catch {
        // Container logs unavailable in offline unit tests
      }
    }

    return entries.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, limit);
  }

  async waitForRecovery(maxWaitMs = 15_000): Promise<{
    autoRecovered: boolean;
    recoveryTimeMs: number | null;
  }> {
    const startMs = performance.now();
    while (performance.now() - startMs <= maxWaitMs) {
      const sample = await this.sampleServices();
      const allReady = sample.services.every((s) => s.healthy && s.ready);
      if (allReady) {
        return {
          autoRecovered: true,
          recoveryTimeMs: Math.round(performance.now() - startMs)
        };
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    return { autoRecovered: false, recoveryTimeMs: null };
  }

  async observeExperiment(options: {
    experiment: ExperimentRecord;
    workloadIterations?: number;
    recoveryWaitMs?: number;
  }): Promise<ObservationPacket> {
    const { experiment } = options;
    const windowStart = new Date().toISOString();
    const samples: TelemetrySample[] = [];

    samples.push(await this.sampleServices());

    const workload = await runDeterministicWorkload({
      gatewayUrl: this.config.DEMO_GATEWAY_URL,
      iterations: options.workloadIterations ?? 24,
      concurrency: 3,
      experimentId: experiment.plan.experimentId
    });

    samples.push(await this.sampleServices());

    const recovery = await this.waitForRecovery(options.recoveryWaitMs ?? 15_000);
    const dataIntegrity = await checkDatabaseIntegrity(this.config.DEMO_POSTGRES_URL);
    const windowEnd = new Date().toISOString();

    const correlatedLogs = await this.collectCorrelatedLogs({
      sinceIso: windowStart,
      correlationIds: new Set(workload.correlationIds),
      experimentId: experiment.plan.experimentId
    });

    const evidencePath = join(this.observationsDir, `${experiment.plan.experimentId}.json`);
    const packet: ObservationPacket = {
      experimentId: experiment.plan.experimentId,
      collectedAt: windowEnd,
      windowStart,
      windowEnd,
      experimentState: experiment.state,
      samples,
      workload,
      dataIntegrity,
      recoveryTimeMs: recovery.recoveryTimeMs,
      autoRecovered: recovery.autoRecovered,
      correlatedLogs,
      evidencePath
    };

    writeFileSync(evidencePath, JSON.stringify(packet, null, 2));
    return packet;
  }
}
