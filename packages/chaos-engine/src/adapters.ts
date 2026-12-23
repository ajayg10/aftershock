import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import type { AppConfig, TargetService } from "@aftershock/shared";
import { CONTAINER_MAP, HARD_LIMITS, type SafetyGuard } from "./safety-guard.js";

const execFileAsync = promisify(execFile);

const FIXED_DOCKER_PATHS = [
  "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe",
  "/usr/bin/docker",
  "/usr/local/bin/docker",
  "/opt/homebrew/bin/docker"
] as const;

function resolveDockerBinary(): string {
  for (const candidate of FIXED_DOCKER_PATHS) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return "docker";
}

export interface ProxyRulePayload {
  readonly target: "user-service" | "order-service" | "postgres";
  readonly kind: "latency" | "error" | "unavailable";
  readonly latencyMs?: number;
  readonly errorRate?: number;
  readonly statusCode?: number;
  readonly durationMs: number;
}

export interface ProxyRuleStatus extends ProxyRulePayload {
  readonly id: string;
  /** Requests the proxy has actually faulted under this rule; absent on a proxy predating the counter. */
  readonly injectedCount?: number;
}

export class ProxyFaultAdapter {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(config: AppConfig) {
    this.baseUrl = config.DEMO_CHAOS_PROXY_URL.replace(/\/$/, "");
    this.token = config.CHAOS_CONTROL_TOKEN;
  }

  async addRule(payload: ProxyRulePayload): Promise<string> {
    const res = await fetch(`${this.baseUrl}/_chaos/rules`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-chaos-token": this.token
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) {
      throw new Error(`chaos-proxy addRule failed (${res.status}): ${await res.text()}`);
    }
    const body = (await res.json()) as { rule: { id: string } };
    return body.rule.id;
  }

  /** Live rules with how many requests each has really faulted so far (proof of injection). */
  async listRules(): Promise<ProxyRuleStatus[]> {
    const res = await fetch(`${this.baseUrl}/_chaos/rules`, {
      headers: { "x-chaos-token": this.token },
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) {
      throw new Error(`chaos-proxy listRules failed (${res.status}): ${await res.text()}`);
    }
    const body = (await res.json()) as { rules: ProxyRuleStatus[] };
    return body.rules;
  }

  async removeRule(ruleId: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/_chaos/rules/${encodeURIComponent(ruleId)}`, {
      method: "DELETE",
      headers: { "x-chaos-token": this.token },
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) {
      throw new Error(`chaos-proxy removeRule failed (${res.status}): ${await res.text()}`);
    }
  }

  async resetAll(): Promise<number> {
    const res = await fetch(`${this.baseUrl}/_chaos/reset`, {
      method: "POST",
      headers: { "x-chaos-token": this.token },
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) {
      throw new Error(`chaos-proxy resetAll failed (${res.status}): ${await res.text()}`);
    }
    const body = (await res.json()) as { cleared: number };
    return body.cleared;
  }
}

export class DockerScopedAdapter {
  constructor(private readonly safetyGuard: SafetyGuard) {}

  async restartService(service: TargetService): Promise<string> {
    const container = await this.safetyGuard.assertContainerIsolated(service);
    await execFileAsync(resolveDockerBinary(), ["restart", "-t", "2", container], {
      timeout: 25_000,
      windowsHide: true
    });
    return container;
  }

  async pauseService(service: TargetService): Promise<string> {
    const container = await this.safetyGuard.assertContainerIsolated(service);
    await execFileAsync(resolveDockerBinary(), ["pause", container], {
      timeout: 10_000,
      windowsHide: true
    });
    return container;
  }

  async unpauseService(service: TargetService): Promise<void> {
    const container = await this.safetyGuard.assertContainerIsolated(service);
    const dockerBin = resolveDockerBinary();
    try {
      await execFileAsync(dockerBin, ["unpause", container], {
        timeout: 10_000,
        windowsHide: true
      });
    } catch {
      // Container may not be paused; verify it is running
    }
    await execFileAsync(dockerBin, ["start", container], {
      timeout: 15_000,
      windowsHide: true
    });
  }

  async startResourcePressure(
    service: TargetService,
    options: { durationMs: number; cpuPercent: number; memoryMb?: number }
  ): Promise<{ container: string; stop: () => Promise<void> }> {
    const container = await this.safetyGuard.assertContainerIsolated(service);
    const boundedDuration = Math.min(options.durationMs, HARD_LIMITS.maxDurationMs);
    const boundedMemMb = Math.min(
      options.memoryMb ?? Math.round((options.cpuPercent / 100) * 96),
      HARD_LIMITS.maxMemoryMb
    );
    const dutyRatio = Math.min(0.8, Math.max(0.1, options.cpuPercent / 100));

    // Bounded in-container Node stress worker constrained by container cgroup limits (256m / 0.50 CPU)
    const script = [
      `const buf = Buffer.alloc(${boundedMemMb} * 1024 * 1024, 1);`,
      `const end = Date.now() + ${boundedDuration};`,
      `const sliceMs = 50;`,
      `const busyMs = Math.round(sliceMs * ${dutyRatio});`,
      `function tick() {`,
      `  if (Date.now() >= end) { process.exit(0); }`,
      `  const start = Date.now();`,
      `  let x = buf[0];`,
      `  while (Date.now() - start < busyMs) { x = (x * 17 + 3) % 251; }`,
      `  setTimeout(tick, Math.max(5, sliceMs - busyMs));`,
      `}`,
      `tick();`
    ].join(" ");

    const dockerBin = resolveDockerBinary();
    const child = spawn(dockerBin, ["exec", container, "node", "-e", script], {
      stdio: "ignore",
      windowsHide: true
    });

    return {
      container,
      stop: async () => {
        if (child.exitCode === null) {
          child.kill("SIGTERM");
        }
        try {
          await execFileAsync(dockerBin, ["exec", container, "pkill", "-f", "Buffer.alloc"], {
            timeout: 4000,
            windowsHide: true
          });
        } catch {
          // Process already exited cleanly
        }
      }
    };
  }

  async ensureAllHealthy(): Promise<void> {
    const services: TargetService[] = ["postgres", "user-service", "order-service", "api-gateway"];
    for (const svc of services) {
      try {
        const container = CONTAINER_MAP[svc];
        const { stdout } = await execFileAsync(
          resolveDockerBinary(),
          ["inspect", "--format", "{{.State.Paused}} {{.State.Running}}", container],
          { timeout: 4000, windowsHide: true }
        );
        const [paused, running] = stdout.trim().split(" ");
        if (paused === "true" || running !== "true") {
          await this.unpauseService(svc);
        }
      } catch {
        // Container may not exist in unit-test environments without Docker
      }
    }
  }
}
