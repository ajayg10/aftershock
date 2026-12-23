import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "@aftershock/shared";
import {
  computeResilienceReport,
  isSafeResourceId,
  readOmegaMissionMemory
} from "../resilience.js";
import { buildEvidenceManifest, findRunningMission, startControlApiServer } from "../server.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0)) {
    await fn();
  }
});

describe("resilience matrix, scorecard & Omega SQLite memory API", () => {
  it("validates safe resource IDs against path traversal", () => {
    expect(isSafeResourceId("nightshift-2f5d4454")).toBe(true);
    expect(isSafeResourceId("../secret")).toBe(false);
    expect(isSafeResourceId("foo/bar")).toBe(false);
  });

  it("computes 24-vector fault matrix, scorecard, and reads Omega memory SQLite", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-res-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));

    mkdirSync(join(runsDir, "experiments"), { recursive: true });
    mkdirSync(join(runsDir, "observations"), { recursive: true });
    const missionDir = join(runsDir, "missions", "m-res-1");
    mkdirSync(join(missionDir, "incidents"), { recursive: true });
    mkdirSync(join(missionDir, "verifications"), { recursive: true });

    writeFileSync(
      join(runsDir, "experiments", "exp-1.json"),
      JSON.stringify({
        plan: {
          experimentId: "exp-1",
          targetService: "user-service",
          failureType: "api-latency",
          intensity: 400,
          durationMs: 5000,
          hypothesis: "Latency spike test",
          rollbackAction: "Remove latency rule",
          safetyLimits: { maxDurationMs: 120000, allowedEnvironment: "isolated-docker" }
        },
        state: "COMPLETED",
        dryRun: false,
        startedAt: "2026-12-22T10:00:00.000Z",
        endedAt: "2026-12-22T10:00:06.000Z",
        rollbackVerified: true,
        events: []
      })
    );

    writeFileSync(
      join(runsDir, "observations", "exp-1.json"),
      JSON.stringify({
        experimentId: "exp-1",
        collectedAt: "2026-12-22T10:00:06.000Z",
        windowStart: "2026-12-22T10:00:00.000Z",
        windowEnd: "2026-12-22T10:00:06.000Z",
        experimentState: "COMPLETED",
        samples: [],
        workload: {
          gatewayUrl: "http://127.0.0.1:4001",
          startedAt: "2026-12-22T10:00:00.000Z",
          endedAt: "2026-12-22T10:00:06.000Z",
          durationMs: 5000,
          totalRequests: 10,
          successCount: 10,
          failureCount: 0,
          errorRate: 0,
          statusCodes: { "200": 10 },
          latencyMs: { avg: 100, p50: 95, p95: 420, p99: 450, max: 480 },
          createdOrderIds: [],
          correlationIds: [],
          sampleFailures: []
        },
        dataIntegrity: {
          ok: true,
          userCount: 5,
          orderCount: 8,
          orphanedOrders: 0,
          invalidAmounts: 0
        },
        recoveryTimeMs: 1200,
        autoRecovered: true,
        correlatedLogs: [],
        evidencePath: "runs/observations/exp-1.json"
      })
    );

    writeFileSync(
      join(missionDir, "verifications", "v-1.json"),
      JSON.stringify({
        taskId: "task-1",
        testsPassed: true,
        testsSummary: "ok",
        sonarStatus: "OK",
        sonarNewBugs: 0,
        sonarNewVulnerabilities: 0,
        beforeErrorRate: 0.2,
        afterErrorRate: 0,
        beforeP95LatencyMs: 500,
        afterP95LatencyMs: 120,
        beforeFailedRequests: 2,
        afterFailedRequests: 0,
        recoveryTimeMs: 900,
        verified: true,
        rejectionReasons: []
      })
    );

    const memDb = new DatabaseSync(join(missionDir, "memory.sqlite"));
    memDb.exec(
      "CREATE TABLE omega_memory (id TEXT PRIMARY KEY, scope TEXT NOT NULL, agent_id TEXT, content TEXT NOT NULL, tags_json TEXT NOT NULL, importance REAL NOT NULL, created_at TEXT NOT NULL) STRICT"
    );
    memDb
      .prepare(
        "INSERT INTO omega_memory (id, scope, agent_id, content, tags_json, importance, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        "mem-1",
        "session",
        "incident-commander",
        "Root cause confirmed on user-service",
        '["incident","verified"]',
        0.9,
        "2026-12-22T10:00:08.000Z"
      );
    memDb.close();

    const report = computeResilienceReport(runsDir, { status: "OK" });
    expect(report.matrix).toHaveLength(24);
    expect(report.scorecard.testedVectors).toBe(1);
    expect(report.scorecard.overallScore).toBeGreaterThan(70);

    const cell = report.matrix.find(
      (c) => c.service === "user-service" && c.failureType === "api-latency"
    );
    expect(cell?.status).toBe("VERIFIED_RESILIENT");
    expect(cell?.maxP95LatencyMs).toBe(420);

    const mem = readOmegaMissionMemory(missionDir, 10);
    expect(mem).toHaveLength(1);
    expect(mem[0]?.agentId).toBe("incident-commander");

    const config = loadConfig({ env: { CONTROL_API_PORT: "0", RUNS_DIR: runsDir } });
    const srv = await startControlApiServer({ config });
    cleanups.push(srv.close);

    const resApi = await fetch(`http://127.0.0.1:${srv.port}/api/resilience`);
    expect(resApi.status).toBe(200);
    const resJson = (await resApi.json()) as { scorecard: { totalVectors: number } };
    expect(resJson.scorecard.totalVectors).toBe(15);

    const detApi = await fetch(`http://127.0.0.1:${srv.port}/api/missions/m-res-1/details`);
    expect(detApi.status).toBe(200);
    const detJson = (await detApi.json()) as { memoryEntries: Array<{ id: string }> };
    expect(detJson.memoryEntries).toHaveLength(1);
  });

  it("detects a running night shift, including during a long pause", () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-guard-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));
    const log = (id: string, events: Array<Record<string, unknown>>) => {
      mkdirSync(join(runsDir, "missions", id), { recursive: true });
      writeFileSync(
        join(runsDir, "missions", id, "mission.log.jsonl"),
        events.map((e) => JSON.stringify(e)).join("\n")
      );
    };
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 22, 12, minutes)).toISOString();
    const now = Date.UTC(2026, 11, 22, 14, 0);

    log("pull-the-plug-drill", [{ timestamp: at(119), event: "mission_cycle_started" }]);
    log("done", [{ timestamp: at(119), event: "nightshift_completed" }]);
    expect(findRunningMission(runsDir, now)).toBeNull();

    log("live", [{ timestamp: at(110), event: "mission_cycle_started" }]);
    expect(findRunningMission(runsDir, now)).toBe("live");

    const started = { event: "nightshift_started", cyclePauseMs: 40 * 60_000 };
    log("live", [
      { timestamp: at(0), ...started },
      { timestamp: at(70), event: "nightshift_cycle_failed_status" }
    ]);
    expect(findRunningMission(runsDir, now)).toBe("live");
    log("live", [{ timestamp: at(70), event: "mission_cycle_finished" }]);
    expect(findRunningMission(runsDir, now)).toBeNull();
  });

  it("refuses the drill when not armed and returns a lighter missions list", async () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-api-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));
    const dir = join(runsDir, "missions", "m-1");
    mkdirSync(dir, { recursive: true });
    const checkpoint = { superstep: 2, phase: "x", completedNodeIds: ["a"], nextNodeIds: ["b"] };
    writeFileSync(
      join(dir, "checkpoint.json"),
      JSON.stringify({
        workflowRunId: "w",
        savedAt: "t",
        checkpoint: { ...checkpoint, state: "x".repeat(5000) }
      })
    );
    const config = loadConfig({
      env: { CONTROL_API_PORT: "0", RUNS_DIR: runsDir, CHAOS_ARMED: "false" }
    });
    const srv = await startControlApiServer({ config });
    cleanups.push(srv.close);
    const base = `http://127.0.0.1:${srv.port}`;

    const drill = await fetch(`${base}/api/drill`, { method: "POST" });
    expect(drill.status).toBe(409);
    expect(((await drill.json()) as { error: string }).error).toContain("CHAOS_ARMED");
    expect(await (await fetch(`${base}/api/drill`)).json()).toEqual({
      running: false,
      error: null
    });

    const body = (await (await fetch(`${base}/api/missions`)).json()) as {
      missions: Array<{ checkpoint: unknown }>;
    };
    expect(body.missions[0]?.checkpoint).toEqual({ workflowRunId: "w", savedAt: "t", checkpoint });
  });

  it("builds the same evidence manifest for CRLF and LF files", async () => {
    const make = (eol: string) => {
      const runsDir = mkdtempSync(join(tmpdir(), "aftershock-ev-"));
      cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));
      const dir = join(runsDir, "missions", "m-ev");
      mkdirSync(join(dir, "tasks"), { recursive: true });
      writeFileSync(join(dir, "mission.log.jsonl"), `a${eol}b${eol}`);
      writeFileSync(join(dir, "tasks", "fix.patch"), `x${eol}y`);
      writeFileSync(join(dir, "memory.sqlite"), "skip");
      return { runsDir, dir };
    };
    const crlf = make("\r\n");
    const lf = make("\n");
    const first = buildEvidenceManifest("m-ev", crlf.dir);
    expect(first.manifestSha256).toBe(buildEvidenceManifest("m-ev", lf.dir).manifestSha256);
    expect(first.files.map((f) => f.path)).toEqual(["mission.log.jsonl", "tasks/fix.patch"]);

    const config = loadConfig({ env: { CONTROL_API_PORT: "0", RUNS_DIR: crlf.runsDir } });
    const srv = await startControlApiServer({ config });
    cleanups.push(srv.close);
    const base = `http://127.0.0.1:${srv.port}/api/missions`;
    const res = await fetch(`${base}/m-ev/evidence`);
    expect(res.headers.get("content-disposition")).toContain("m-ev-evidence-manifest.json");
    expect(((await res.json()) as { manifestSha256: string }).manifestSha256).toBe(
      first.manifestSha256
    );
    expect((await fetch(`${base}/..%2Fx/evidence`)).status).toBe(404);
    expect((await fetch(`${base}/nope/evidence`)).status).toBe(404);
  });

  it("orders evidence manifest files by UTF-16 code units, not locale", () => {
    const runsDir = mkdtempSync(join(tmpdir(), "aftershock-ev-order-"));
    cleanups.push(() => rmSync(runsDir, { recursive: true, force: true }));
    mkdirSync(join(runsDir, "sub"), { recursive: true });
    for (const name of ["b.txt", "a.txt", "_z.txt", "sub/c.txt", "Z.txt"]) {
      writeFileSync(join(runsDir, name), name);
    }
    const paths = buildEvidenceManifest("m-order", runsDir).files.map((f) => f.path);
    expect(paths).toEqual(["Z.txt", "_z.txt", "a.txt", "b.txt", "sub/c.txt"]);
  });

  it("handles empty runs directories, missing memory DB, and incident-detected cells", () => {
    const emptyDir = mkdtempSync(join(tmpdir(), "aftershock-res-empty-"));
    cleanups.push(() => rmSync(emptyDir, { recursive: true, force: true }));

    const emptyReport = computeResilienceReport(emptyDir, { status: "ERROR" });
    expect(emptyReport.scorecard.testedVectors).toBe(0);
    expect(emptyReport.scorecard.grade).toBe("D");
    expect(readOmegaMissionMemory(emptyDir)).toEqual([]);

    mkdirSync(join(emptyDir, "experiments"), { recursive: true });
    mkdirSync(join(emptyDir, "observations"), { recursive: true });
    mkdirSync(join(emptyDir, "missions", "m-inc", "incidents"), { recursive: true });

    writeFileSync(
      join(emptyDir, "experiments", "exp-inc.json"),
      JSON.stringify({
        plan: {
          experimentId: "exp-inc",
          targetService: "postgres",
          failureType: "db-unavailable",
          intensity: 1,
          durationMs: 2000,
          hypothesis: "DB down",
          rollbackAction: "restore",
          safetyLimits: { maxDurationMs: 120000, allowedEnvironment: "isolated-docker" }
        },
        state: "FAILED",
        dryRun: false,
        startedAt: "2026-12-22T10:00:00.000Z",
        rollbackVerified: false,
        events: []
      })
    );
    writeFileSync(
      join(emptyDir, "missions", "m-inc", "incidents", "inc-1.json"),
      JSON.stringify({ experimentId: "exp-inc", actionRequired: true })
    );

    const incReport = computeResilienceReport(emptyDir, null);
    const cell = incReport.matrix.find(
      (c) => c.service === "postgres" && c.failureType === "db-unavailable"
    );
    expect(cell?.status).toBe("INCIDENT_DETECTED");
    expect(incReport.scorecard.testedVectors).toBe(1);
  });
});
