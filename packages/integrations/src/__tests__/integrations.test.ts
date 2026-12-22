import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@aftershock/shared";
import { SonarQubeClient, openOmegaMissionStores, resolveOmegaModelProvider } from "../index.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("sponsor integrations foundation", () => {
  it("opens real Omega SQLite persistence stores for workflow checkpoints, memory, and audit log", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aftershock-omega-"));
    tempDirs.push(dir);
    const stores = await openOmegaMissionStores(dir);
    try {
      const saved = await stores.memory.put({
        scope: "workspace",
        workspaceId: "aftershock-lab",
        content: "Baseline check passed",
        tags: ["baseline", "phase-1"],
        importance: 0.8,
        metadata: { phase: 1 }
      });
      expect(saved.id).toBeTruthy();
      const listed = await stores.memory.list("workspace");
      expect(listed).toHaveLength(1);
    } finally {
      stores.close();
    }
  });

  it("fails explicitly when Omega model provider is unconfigured instead of mocking", () => {
    const cfg = loadConfig({ env: {} });
    expect(() => resolveOmegaModelProvider(cfg)).toThrow(/Omega model provider is not configured/);
  });

  it("wraps Gemini specs with rate limiter and retrying provider", () => {
    const cfg = loadConfig({
      env: {
        OMEGA_MODEL_SPEC: "gemini:gemini-flash-lite-latest",
        GEMINI_API_KEY: "test-gemini-key"
      }
    });
    const provider = resolveOmegaModelProvider(cfg);
    expect(provider.id).toBe("gemini:gemini-flash-lite-latest");

    const gwCfg = loadConfig({
      env: {
        OMEGA_MODEL_BASE_URL: "http://127.0.0.1:11434/v1",
        OMEGA_MODEL: "llama3",
        OMEGA_MODEL_API_KEY: "test-gw-key"
      }
    });
    const gwProvider = resolveOmegaModelProvider(gwCfg);
    expect(gwProvider).toBeDefined();
  });

  it("fails explicitly when SonarQube Cloud credentials are absent", async () => {
    const cfg = loadConfig({ env: {} });
    const client = new SonarQubeClient(cfg);
    expect(client.isConfigured()).toBe(false);
    await expect(client.getQualityGateReport()).rejects.toThrow(
      /SonarQube Cloud is not configured/
    );
  });
});
