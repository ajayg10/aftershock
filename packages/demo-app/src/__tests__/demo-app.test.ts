import { afterEach, describe, expect, it } from "vitest";
import { createChaosProxy } from "../chaos-proxy.js";
import { MetricsTracker, percentile } from "../service-kit.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0)) {
    await fn();
  }
});

describe("demo-app service-kit & chaos-proxy", () => {
  it("computes latency percentiles and error rates accurately", () => {
    const tracker = new MetricsTracker("api-gateway");
    tracker.recordRequest(200, 10);
    tracker.recordRequest(200, 20);
    tracker.recordRequest(201, 30);
    tracker.recordRequest(503, 100);
    tracker.recordDependencyError();

    const snap = tracker.snapshot(true, true);
    expect(snap.requestCount).toBe(4);
    expect(snap.errorCount).toBe(1);
    expect(snap.errorRate).toBe(0.25);
    expect(snap.dependencyErrors).toBe(1);
    expect(snap.latencyMs.p50).toBe(20);
    expect(snap.latencyMs.p95).toBe(100);
    expect(percentile([], 95)).toBe(0);
  });

  it("enforces token auth and rule lifecycle on chaos-proxy control plane", async () => {
    const controlPort = 44100;
    const proxy = createChaosProxy({
      controlToken: "test-token",
      controlPort,
      userProxyPort: 44112,
      orderProxyPort: 44113,
      pgProxyPort: 45433
    });
    const handle = await proxy.start();
    cleanups.push(handle.close);

    const health = await fetch(`http://127.0.0.1:${controlPort}/health`);
    expect(health.status).toBe(200);

    const unauth = await fetch(`http://127.0.0.1:${controlPort}/_chaos/rules`);
    expect(unauth.status).toBe(401);

    const created = await fetch(`http://127.0.0.1:${controlPort}/_chaos/rules`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-chaos-token": "test-token"
      },
      body: JSON.stringify({
        target: "user-service",
        kind: "latency",
        latencyMs: 250,
        durationMs: 10_000
      })
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { rule: { id: string } };
    expect(body.rule.id).toMatch(/^rule-/);

    const resetRes = await fetch(`http://127.0.0.1:${controlPort}/_chaos/reset`, {
      method: "POST",
      headers: { "x-chaos-token": "test-token" }
    });
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as { cleared: number };
    expect(resetJson.cleared).toBe(1);
  });
});
