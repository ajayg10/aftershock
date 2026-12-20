import { describe, expect, it } from "vitest";
import { loadConfig } from "@aftershock/shared";
import { checkDatabaseIntegrity, probeService, runDeterministicWorkload } from "../index.js";

async function isDemoStackUp(gatewayUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${gatewayUrl}/ready`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

describe("demo-app live Docker baseline integration", () => {
  it("serves healthy baseline traffic with correlation headers and DB integrity", async () => {
    const cfg = loadConfig();
    const up = await isDemoStackUp(cfg.DEMO_GATEWAY_URL);
    if (!up) {
      // Allows unit-test CI runs without Docker Compose to remain deterministic
      return;
    }

    const [gw, usr, ord] = await Promise.all([
      probeService("api-gateway", cfg.DEMO_GATEWAY_URL),
      probeService("user-service", cfg.DEMO_USER_SERVICE_URL),
      probeService("order-service", cfg.DEMO_ORDER_SERVICE_URL)
    ]);

    expect(gw.healthy && gw.ready).toBe(true);
    expect(usr.healthy && usr.ready).toBe(true);
    expect(ord.healthy && ord.ready).toBe(true);

    const workload = await runDeterministicWorkload({
      gatewayUrl: cfg.DEMO_GATEWAY_URL,
      iterations: 12,
      concurrency: 2
    });
    expect(workload.failureCount).toBe(0);
    expect(workload.errorRate).toBe(0);

    const integrity = await checkDatabaseIntegrity(cfg.DEMO_POSTGRES_URL);
    expect(integrity.ok).toBe(true);
    expect(integrity.orphanedOrders).toBe(0);
  });
});
