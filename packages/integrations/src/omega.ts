import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  SqliteMemoryStore,
  SqliteOmegaAuditLogStore,
  SqliteWorkflowRunStore,
  createModelRateLimiter,
  createProviderFromModel,
  createRetryingModelProvider,
  gatewayModel,
  withModelRateLimit,
  type ModelProvider
} from "@future-agi/omega-core";
import { defineHarness } from "@future-agi/omega-sdk";
import type { AppConfig } from "@aftershock/shared";

const DEFAULT_GEMINI_FREE_TIER_RPS = 1 / 13.5;

export interface OmegaPersistenceStores {
  readonly workflowRuns: SqliteWorkflowRunStore;
  readonly memory: SqliteMemoryStore;
  readonly auditLog: SqliteOmegaAuditLogStore;
  close(): void;
}

export function resolveOmegaModelProvider(config: AppConfig): ModelProvider {
  const spec = config.OMEGA_MODEL_SPEC?.trim();
  let provider: ModelProvider;
  if (spec && spec.length > 0) {
    provider = createProviderFromModel(spec);
  } else if (config.OMEGA_MODEL_BASE_URL && config.OMEGA_MODEL) {
    provider = gatewayModel({
      baseUrl: config.OMEGA_MODEL_BASE_URL,
      model: config.OMEGA_MODEL,
      ...(config.OMEGA_MODEL_API_KEY ? { apiKey: config.OMEGA_MODEL_API_KEY } : {})
    });
  } else {
    throw new Error(
      "Omega model provider is not configured. Set OMEGA_MODEL_SPEC (e.g. openai:gpt-4o-mini) or OMEGA_MODEL_BASE_URL + OMEGA_MODEL in .env."
    );
  }

  const resilientProvider = createRetryingModelProvider(provider, {
    maxRetries: 4,
    baseDelayMs: 1500,
    maxDelayMs: 15_000,
    totalRetryBudgetMs: 120_000,
    resendStreamCutBeforeOutput: true,
    resendStreamCutAfterOutput: true,
    resendGatewayErrorStatus: true
  });

  const rps =
    config.OMEGA_REQUESTS_PER_SECOND ??
    (spec && (spec.startsWith("gemini:") || spec.startsWith("google:"))
      ? DEFAULT_GEMINI_FREE_TIER_RPS
      : undefined);

  if (rps !== undefined) {
    return withModelRateLimit(
      resilientProvider,
      createModelRateLimiter({ requestsPerSecond: rps, burst: 1 })
    );
  }
  return resilientProvider;
}

export function hasOmegaModelConfig(config: AppConfig): boolean {
  return Boolean(
    (config.OMEGA_MODEL_SPEC && config.OMEGA_MODEL_SPEC.trim().length > 0) ||
    (config.OMEGA_MODEL_BASE_URL && config.OMEGA_MODEL)
  );
}

export async function openOmegaMissionStores(missionDir: string): Promise<OmegaPersistenceStores> {
  mkdirSync(missionDir, { recursive: true });
  const [workflowRuns, memory, auditLog] = await Promise.all([
    SqliteWorkflowRunStore.open(join(missionDir, "workflow.sqlite")),
    SqliteMemoryStore.open(join(missionDir, "memory.sqlite")),
    SqliteOmegaAuditLogStore.open(join(missionDir, "audit.sqlite"))
  ]);
  return {
    workflowRuns,
    memory,
    auditLog,
    close(): void {
      workflowRuns.close();
      memory.close();
      auditLog.close();
    }
  };
}

export async function bootOmegaHarness(name: string, rootDir: string) {
  mkdirSync(join(rootDir, "sandboxes"), { recursive: true });
  return defineHarness({
    name,
    rootDir: join(rootDir, "harness-state"),
    sandbox: "local",
    sandboxOptions: { baseDir: join(rootDir, "sandboxes") }
  }).start();
}
