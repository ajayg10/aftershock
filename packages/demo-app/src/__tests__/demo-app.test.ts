import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createChaosProxy } from "../chaos-proxy.js";
import { createApiGateway } from "../api-gateway.js";
import { createOrderService } from "../order-service.js";
import { createUserService } from "../user-service.js";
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

  it("forwards allowed routes and injects error/unavailable faults cleanly", async () => {
    const upstream = createServer((req, res) => {
      res.writeHead(200, {
        "content-type": "application/json",
        "x-request-id": String(req.headers["x-request-id"] ?? "req-1")
      });
      res.end(JSON.stringify({ ok: true, path: req.url }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const addr = upstream.address();
    const upstreamPort = typeof addr === "object" && addr ? addr.port : 0;
    cleanups.push(() => new Promise<void>((resolve) => upstream.close(() => resolve())));

    const controlPort = 44120;
    const userProxyPort = 44122;
    const proxy = createChaosProxy({
      controlToken: "test-token",
      controlPort,
      userTargetHost: "127.0.0.1",
      userTargetPort: upstreamPort,
      userProxyPort,
      orderProxyPort: 44123,
      pgProxyPort: 45443
    });
    const handle = await proxy.start();
    cleanups.push(handle.close);

    for (const path of [
      "/health",
      "/ready",
      "/metrics",
      "/metrics/reset",
      "/users",
      "/users/u-1",
      "/users/u-1/verify-credit",
      "/orders",
      "/orders?userId=u-1",
      "/orders/o-1"
    ]) {
      const res = await fetch(`http://127.0.0.1:${userProxyPort}${path}`, {
        headers: { "x-request-id": "corr-req-1" }
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { path: string };
      expect(data.path).toBe(path);
    }

    await fetch(`http://127.0.0.1:${controlPort}/_chaos/rules`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chaos-token": "test-token" },
      body: JSON.stringify({ target: "user-service", kind: "error", errorRate: 1, statusCode: 503 })
    });
    const injectedErr = await fetch(`http://127.0.0.1:${userProxyPort}/users/u-1`);
    expect(injectedErr.status).toBe(503);
    const listed = (await (
      await fetch(`http://127.0.0.1:${controlPort}/_chaos/rules`, {
        headers: { "x-chaos-token": "test-token" }
      })
    ).json()) as { rules: Array<{ kind: string; injectedCount: number }> };
    expect(listed.rules).toEqual([expect.objectContaining({ kind: "error", injectedCount: 1 })]);

    await fetch(`http://127.0.0.1:${controlPort}/_chaos/reset`, {
      method: "POST",
      headers: { "x-chaos-token": "test-token" }
    });
    await fetch(`http://127.0.0.1:${controlPort}/_chaos/rules`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chaos-token": "test-token" },
      body: JSON.stringify({ target: "user-service", kind: "unavailable" })
    });
    const unavailRes = await fetch(`http://127.0.0.1:${userProxyPort}/users`);
    expect(unavailRes.status).toBe(503);
  });

  it("boots user-service, order-service, and api-gateway in-process with health and metrics", async () => {
    const usr = await createUserService({ port: 0 }).start(0);
    cleanups.push(usr.close);
    const ord = await createOrderService({
      port: 0,
      userServiceUrl: `http://127.0.0.1:${usr.port}`
    }).start(0);
    cleanups.push(ord.close);
    const gw = await createApiGateway({
      port: 0,
      userServiceUrl: `http://127.0.0.1:${usr.port}`,
      orderServiceUrl: `http://127.0.0.1:${ord.port}`
    }).start(0);
    cleanups.push(gw.close);

    for (const port of [usr.port, ord.port, gw.port]) {
      const h = await fetch(`http://127.0.0.1:${port}/health`);
      expect(h.status).toBe(200);
      const m = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(m.status).toBe(200);
    }
  });
});
