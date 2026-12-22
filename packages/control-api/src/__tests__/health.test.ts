import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@aftershock/shared";
import { startControlApiServer } from "../server.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0)) {
    await fn();
  }
});

describe("Control API health & readiness endpoints", () => {
  it("serves /health and /ready with dry-run safety defaults", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-runs-"));
    const config = loadConfig({
      env: {
        CONTROL_API_PORT: "0",
        RUNS_DIR: runsDir
      }
    });

    const srv = await startControlApiServer({ config });
    cleanups.push(srv.close);
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const healthRes = await fetch(`http://127.0.0.1:${srv.port}/health`, {
      headers: { Origin: "http://127.0.0.1:5173" }
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173");
    const blockedCorsRes = await fetch(`http://127.0.0.1:${srv.port}/health`, {
      headers: { Origin: "https://untrusted.example.com" }
    });
    expect(blockedCorsRes.status).toBe(500);
    const health = (await healthRes.json()) as {
      status: string;
      safety: { chaosArmed: boolean; allowedEnvironment: string };
    };
    expect(health.status).toBe("ok");
    expect(health.safety.chaosArmed).toBe(false);
    expect(health.safety.allowedEnvironment).toBe("isolated-docker");

    const readyRes = await fetch(`http://127.0.0.1:${srv.port}/ready`);
    expect(readyRes.status).toBe(200);
    const ready = (await readyRes.json()) as {
      ready: boolean;
      dryRunMode: boolean;
      integrations: { omega: { package: string } };
    };
    expect(ready.ready).toBe(true);
    expect(ready.dryRunMode).toBe(true);
    expect(ready.integrations.omega.package).toBe("@future-agi/omega-core");

    const expRes = await fetch(`http://127.0.0.1:${srv.port}/api/experiments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetService: "user-service",
        failureType: "api-latency",
        intensity: 200,
        durationMs: 2000,
        hypothesis: "API dry-run test"
      })
    });
    expect(expRes.status).toBe(201);

    const missionsRes = await fetch(`http://127.0.0.1:${srv.port}/api/missions`);
    expect(missionsRes.status).toBe(200);

    const sonarRes = await fetch(`http://127.0.0.1:${srv.port}/api/sonarqube/status`);
    expect(sonarRes.status).toBe(200);

    const logsRes = await fetch(`http://127.0.0.1:${srv.port}/api/logs?limit=20`);
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as { logs: unknown[] };
    expect(Array.isArray(logsJson.logs)).toBe(true);
  });
});
