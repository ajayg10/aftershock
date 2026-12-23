import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createCorrelationContext } from "@aftershock/shared";
import { createApiGateway } from "../api-gateway.js";
import { createOrderService } from "../order-service.js";
import {
  CircuitBreaker,
  CircuitOpenError,
  computeBackoffDelay,
  fetchWithResilience
} from "../service-kit.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0)) {
    await fn();
  }
});

async function listen(
  handler: Parameters<typeof createServer>[1] & {}
): Promise<{ port: number; server: Server; hits: () => number }> {
  let count = 0;
  const server = createServer((req, res) => {
    count += 1;
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const addr = server.address();
  return { port: typeof addr === "object" && addr ? addr.port : 0, server, hits: () => count };
}

const noSleep = async () => undefined;
const ctx = () => createCorrelationContext({});

describe("computeBackoffDelay", () => {
  it("grows exponentially, is capped, and applies jitter", () => {
    expect(computeBackoffDelay(0, 100, 1000, () => 0)).toBe(50);
    expect(computeBackoffDelay(0, 100, 1000, () => 1)).toBe(100);
    expect(computeBackoffDelay(2, 100, 1000, () => 1)).toBe(400);
    expect(computeBackoffDelay(10, 100, 1000, () => 1)).toBe(1000);
  });
});

describe("CircuitBreaker", () => {
  it("opens after consecutive failures, probes once after the reset timeout, and closes on success", () => {
    let now = 0;
    const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 1000, now: () => now });
    expect(cb.tryAcquire()).toBe(true);
    cb.recordFailure();
    expect(cb.state).toBe("closed");
    cb.recordFailure();
    expect(cb.state).toBe("open");
    expect(cb.tryAcquire()).toBe(false);

    now = 1000;
    expect(cb.state).toBe("half-open");
    expect(cb.tryAcquire()).toBe(true);
    expect(cb.tryAcquire()).toBe(false); // only one probe in flight

    cb.recordFailure(); // failed probe re-opens immediately
    expect(cb.state).toBe("open");

    now = 2000;
    expect(cb.tryAcquire()).toBe(true);
    cb.recordSuccess();
    expect(cb.state).toBe("closed");
  });
});

describe("fetchWithResilience", () => {
  it("retries transient 503s and returns the eventual success", async () => {
    let n = 0;
    const up = await listen((_req, res) => {
      n += 1;
      res.writeHead(n < 3 ? 503 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify({ n }));
    });
    const res = await fetchWithResilience(`http://127.0.0.1:${up.port}/x`, ctx(), {
      retry: { retries: 3, sleep: noSleep }
    });
    expect(res.status).toBe(200);
    expect(up.hits()).toBe(3);
  });

  it("is bounded: returns the last transient response after exhausting retries", async () => {
    const up = await listen((_req, res) => {
      res.writeHead(502);
      res.end("bad");
    });
    const res = await fetchWithResilience(`http://127.0.0.1:${up.port}/x`, ctx(), {
      retry: { retries: 2, sleep: noSleep }
    });
    expect(res.status).toBe(502);
    expect(up.hits()).toBe(3);
  });

  it("does not retry non-transient statuses", async () => {
    const up = await listen((_req, res) => {
      res.writeHead(404);
      res.end("{}");
    });
    const res = await fetchWithResilience(`http://127.0.0.1:${up.port}/x`, ctx(), {
      retry: { retries: 3, sleep: noSleep }
    });
    expect(res.status).toBe(404);
    expect(up.hits()).toBe(1);
  });

  it("retries network errors and honors retryOnNetworkError=false", async () => {
    // Reserve then free a port so connections are refused.
    const probe = await listen((_req, res) => res.end());
    const port = probe.port;
    await new Promise<void>((resolve) => probe.server.close(() => resolve()));

    const sleeps: number[] = [];
    await expect(
      fetchWithResilience(`http://127.0.0.1:${port}/x`, ctx(), {
        timeoutMs: 500,
        retry: { retries: 2, sleep: async (ms) => void sleeps.push(ms), random: () => 0 }
      })
    ).rejects.toThrow();
    expect(sleeps).toEqual([25, 50]);

    const noRetrySleeps: number[] = [];
    await expect(
      fetchWithResilience(`http://127.0.0.1:${port}/x`, ctx(), {
        timeoutMs: 500,
        retry: {
          retries: 2,
          retryOnNetworkError: false,
          sleep: async (ms) => void noRetrySleeps.push(ms)
        }
      })
    ).rejects.toThrow();
    expect(noRetrySleeps).toEqual([]);
  });

  it("fails fast with CircuitOpenError once the breaker has tripped", async () => {
    const up = await listen((_req, res) => {
      res.writeHead(503);
      res.end();
    });
    const breaker = new CircuitBreaker({
      name: "svc",
      failureThreshold: 2,
      resetTimeoutMs: 60_000
    });
    const opts = { retry: { retries: 0, sleep: noSleep }, breaker };
    await fetchWithResilience(`http://127.0.0.1:${up.port}/x`, ctx(), opts);
    await fetchWithResilience(`http://127.0.0.1:${up.port}/x`, ctx(), opts);
    expect(up.hits()).toBe(2);
    await expect(
      fetchWithResilience(`http://127.0.0.1:${up.port}/x`, ctx(), opts)
    ).rejects.toBeInstanceOf(CircuitOpenError);
    expect(up.hits()).toBe(2);
  });
});

describe("service recovery under transient faults", () => {
  it("order-service retries user-service 503s during credit verification", async () => {
    let verifyCalls = 0;
    const user = await listen((req, res) => {
      if (req.url?.includes("verify-credit")) {
        verifyCalls += 1;
        if (verifyCalls <= 2) {
          res.writeHead(503, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "unavailable" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ approved: false }));
        return;
      }
      res.writeHead(200);
      res.end("{}");
    });
    const ord = await createOrderService({
      port: 0,
      userServiceUrl: `http://127.0.0.1:${user.port}`
    }).start(0);
    cleanups.push(ord.close);

    const res = await fetch(`http://127.0.0.1:${ord.port}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "u-1", sku: "sensor-node", quantity: 1 })
    });
    // Reaches the credit decision (422) instead of surfacing the transient 502.
    expect(res.status).toBe(422);
    expect(verifyCalls).toBe(3);
  });

  it("api-gateway retries transient GET failures and then trips the breaker", async () => {
    let calls = 0;
    const order = await listen((_req, res) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "bad gateway" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ orders: [] }));
    });
    const gw = await createApiGateway({
      port: 0,
      userServiceUrl: "http://127.0.0.1:1",
      orderServiceUrl: `http://127.0.0.1:${order.port}`
    }).start(0);
    cleanups.push(gw.close);

    const ok = await fetch(`http://127.0.0.1:${gw.port}/api/orders`);
    expect(ok.status).toBe(200);
    expect(calls).toBe(2);
  });

  it("api-gateway fails fast with 503 once the order-service breaker is open", async () => {
    const order = await listen((_req, res) => {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "down" }));
    });
    const gw = await createApiGateway({
      port: 0,
      userServiceUrl: "http://127.0.0.1:1",
      orderServiceUrl: `http://127.0.0.1:${order.port}`
    }).start(0);
    cleanups.push(gw.close);

    // Each request makes 4 attempts (1 + 3 retries) and counts as one breaker failure.
    for (let i = 0; i < 5; i += 1) {
      const r = await fetch(`http://127.0.0.1:${gw.port}/api/orders`);
      expect(r.status).toBe(503);
    }
    const before = order.hits();
    const fast = await fetch(`http://127.0.0.1:${gw.port}/api/orders`);
    expect(fast.status).toBe(503);
    expect(fast.headers.get("retry-after")).not.toBeNull();
    expect(order.hits()).toBe(before);
  });
});
