import { describe, expect, it } from "vitest";
import {
  createCorrelationContext,
  headersFromCorrelation,
  loadConfig,
  redactSecret
} from "../index.js";

describe("shared config & safety validation", () => {
  it("defaults CHAOS_ARMED to false (dry-run) and CHAOS_ALLOWED_ENV to isolated-docker", () => {
    const cfg = loadConfig({ env: {} });
    expect(cfg.CHAOS_ARMED).toBe(false);
    expect(cfg.CHAOS_ALLOWED_ENV).toBe("isolated-docker");
    expect(cfg.CONTROL_API_PORT).toBe(4100);
  });

  it("rejects non-local demo target URLs to protect production systems", () => {
    expect(() =>
      loadConfig({
        env: {
          DEMO_GATEWAY_URL: "https://api.production.example.com"
        }
      })
    ).toThrow(/Safety violation/);
  });

  it("generates and propagates correlation headers", () => {
    const ctx = createCorrelationContext({ experimentId: "exp-1" });
    const headers = headersFromCorrelation(ctx);
    expect(headers["x-request-id"]).toBe(ctx.requestId);
    expect(headers["x-correlation-id"]).toBe(ctx.correlationId);
    expect(headers["x-experiment-id"]).toBe("exp-1");
  });

  it("redacts secrets safely", () => {
    expect(redactSecret(undefined)).toBe("<unset>");
    expect(redactSecret("short")).toBe("***");
    expect(redactSecret("super-secret-token")).toBe("sup***en");
  });
});
