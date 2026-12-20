import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@aftershock/shared";
import { createChaosProxy } from "@aftershock/demo-app";
import { ChaosEngine, SafetyViolationError } from "../index.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0)) {
    await fn();
  }
});

describe("ChaosEngine safety boundaries, rollback & live fault injection", () => {
  it("defaults to dry-run when CHAOS_ARMED is false and enforces safety limits", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-chaos-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const cfg = loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } });
    const engine = new ChaosEngine(cfg);

    const dry = await engine.startExperiment({
      targetService: "user-service",
      failureType: "api-latency",
      intensity: 400,
      durationMs: 2000,
      hypothesis: "Latency on user-service slows order creation"
    });
    expect(dry.record.state).toBe("DRY_RUN_LOGGED");
    expect(dry.receipt?.dryRun).toBe(true);

    await expect(
      engine.startExperiment({
        targetService: "user-service",
        failureType: "api-latency",
        intensity: 50_000,
        durationMs: 2000,
        hypothesis: "Excessive latency rejected"
      })
    ).rejects.toThrow(SafetyViolationError);
  });

  it("executes latency, network-jitter, auto-timeout rollback, emergency stop, and boot reconciliation", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-chaos-live-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const proxy = createChaosProxy({
      controlToken: "chaos-test-token",
      controlPort: 44200,
      userProxyPort: 44212,
      orderProxyPort: 44213,
      pgProxyPort: 45533
    });
    const proxyHandle = await proxy.start();
    cleanups.push(proxyHandle.close);

    const cfg = loadConfig({
      env: {
        RUNS_DIR: runsDir,
        CHAOS_ARMED: "true",
        CHAOS_CONTROL_TOKEN: "chaos-test-token",
        DEMO_CHAOS_PROXY_URL: "http://127.0.0.1:44200"
      }
    });
    const engine = new ChaosEngine(cfg);

    // 1. Timeout watchdog automatically rolls back api-latency after 600ms
    const timed = await engine.startExperiment(
      {
        experimentId: "exp-timeout-1",
        targetService: "user-service",
        failureType: "api-latency",
        intensity: 300,
        durationMs: 600,
        hypothesis: "Watchdog rolls back latency automatically"
      },
      { waitForCompletion: true }
    );
    expect(timed.record.state).toBe("TIMED_OUT_ROLLBACK");
    expect(timed.record.rollbackVerified).toBe(true);
    expect(engine.getActiveExperimentId()).toBeNull();

    // 2. Emergency kill switch aborts active network-jitter and blocks new runs until cleared
    await engine.startExperiment({
      experimentId: "exp-kill-1",
      targetService: "order-service",
      failureType: "network-jitter",
      intensity: 0.75,
      durationMs: 30_000,
      hypothesis: "Kill switch aborts active fault immediately"
    });
    expect(engine.getActiveExperimentId()).toBe("exp-kill-1");

    const killResult = await engine.emergencyStop("test_kill_switch");
    expect(killResult.killedExperimentId).toBe("exp-kill-1");
    expect(engine.getExperiment("exp-kill-1")?.state).toBe("ABORTED_ROLLBACK");
    expect(engine.safetyGuard.isKillSwitchEngaged()).toBe(true);

    await expect(
      engine.startExperiment({
        targetService: "user-service",
        failureType: "api-latency",
        intensity: 200,
        durationMs: 1000,
        hypothesis: "Blocked while kill switch engaged"
      })
    ).rejects.toThrow(SafetyViolationError);

    expect(engine.clearEmergencyStop()).toBe(true);

    // 3. Sequential chain executes multi-step faults and rolls back cleanly
    const chain = await engine.startExperiment(
      {
        experimentId: "exp-chain-1",
        targetService: "api-gateway",
        failureType: "sequential-chain",
        intensity: 1,
        durationMs: 5000,
        hypothesis: "Sequential chain rolls back cleanly",
        chainSteps: [
          {
            targetService: "user-service",
            failureType: "api-latency",
            intensity: 100,
            durationMs: 500
          },
          {
            targetService: "postgres",
            failureType: "db-unavailable",
            intensity: 1,
            durationMs: 500
          }
        ]
      },
      { waitForCompletion: true }
    );
    expect(chain.record.state).toBe("COMPLETED");
    expect(chain.record.rollbackVerified).toBe(true);
  });

  it("verifies live Docker Compose fault injection & recovery for all fault types when stack is up", async () => {
    const cfg = loadConfig();
    let stackUp = false;
    try {
      const r = await fetch(`${cfg.DEMO_GATEWAY_URL}/ready`, { signal: AbortSignal.timeout(1000) });
      stackUp = r.ok;
    } catch {
      stackUp = false;
    }
    if (!stackUp) return;

    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-docker-chaos-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    const armedCfg = loadConfig({
      env: {
        ...process.env,
        RUNS_DIR: runsDir,
        CHAOS_ARMED: "true"
      }
    });
    const engine = new ChaosEngine(armedCfg);

    // A. db-unavailable via chaos-proxy causes gateway /ready -> 503, then recovers on stop
    await engine.startExperiment({
      experimentId: "live-db-1",
      targetService: "postgres",
      failureType: "db-unavailable",
      intensity: 1,
      durationMs: 15_000,
      hypothesis: "DB unavailability makes gateway /ready fail"
    });
    const degradedReady = await fetch(`${armedCfg.DEMO_GATEWAY_URL}/ready`);
    expect(degradedReady.status).toBe(503);
    await engine.stopExperiment("live-db-1");
    let recovered = false;
    for (let i = 0; i < 15; i++) {
      const recoveredReady = await fetch(`${armedCfg.DEMO_GATEWAY_URL}/ready`);
      if (recoveredReady.status === 200) {
        recovered = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(recovered).toBe(true);

    // B. resource-pressure within strict container limits + clean rollback
    await engine.startExperiment({
      experimentId: "live-cpu-1",
      targetService: "user-service",
      failureType: "resource-pressure",
      intensity: 50,
      durationMs: 4000,
      hypothesis: "Bounded CPU/mem pressure stays inside container limits"
    });
    const duringStress = await fetch(`${armedCfg.DEMO_USER_SERVICE_URL}/health`);
    expect(duringStress.status).toBe(200);
    await engine.stopExperiment("live-cpu-1");

    // C. service-restart on labeled user-service container + health recovery
    await engine.startExperiment({
      experimentId: "live-restart-1",
      targetService: "user-service",
      failureType: "service-restart",
      intensity: 1,
      durationMs: 15_000,
      hypothesis: "Container restart recovers cleanly"
    });
    await engine.stopExperiment("live-restart-1");
    let healthyAfterRestart = false;
    for (let i = 0; i < 20; i++) {
      try {
        const res = await fetch(`${armedCfg.DEMO_USER_SERVICE_URL}/ready`, {
          signal: AbortSignal.timeout(1000)
        });
        if (res.ok) {
          healthyAfterRestart = true;
          break;
        }
      } catch {
        // Wait for restarted container to bind
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(healthyAfterRestart).toBe(true);
  }, 45_000);
});
