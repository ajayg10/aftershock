import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "@aftershock/shared";
import {
  createChaosLabTools,
  incidentIdToExperimentId,
  replayRejectionReason,
  type MissionToolContext
} from "../tools.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe", windowsHide: true });
}

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/**
 * Script behind every npm script of the temporary repo. It appends the script name to calls.txt and
 * the demo-app source it saw to snapshots.txt, and fails on the Nth call of a script when fail.txt
 * lists `<script>:<N>`.
 */
const RECORD_SCRIPT = [
  'const fs = require("fs");',
  "const name = process.argv[2];",
  'fs.appendFileSync("calls.txt", name + "\\n");',
  'const source = fs.readFileSync("packages/demo-app/src/a.ts", "utf8").trim();',
  'fs.appendFileSync("snapshots.txt", name + " | " + source + "\\n");',
  'const count = fs.readFileSync("calls.txt", "utf8").split("\\n").filter((l) => l === name).length;',
  'const failures = fs.existsSync("fail.txt") ? fs.readFileSync("fail.txt", "utf8").split("\\n") : [];',
  'if (failures.includes(name + ":" + count)) {',
  '  console.error("forced failure of " + name);',
  "  process.exit(1);",
  "}",
  ""
].join("\n");

/** Temporary git repo whose npm scripts all succeed instantly, so the gate can pass end to end. */
function createRepo(): string {
  const repo = tempDir("aftershock-tools-repo-");
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  write(repo, ".gitignore", "*.log\n");
  write(
    repo,
    "package.json",
    JSON.stringify({
      name: "temp-repo",
      version: "1.0.0",
      private: true,
      scripts: {
        build: "node scripts/record.cjs build",
        test: "node scripts/record.cjs test",
        "test:coverage": "node scripts/record.cjs test:coverage",
        "demo:up": "node scripts/record.cjs demo:up"
      }
    })
  );
  write(repo, "scripts/record.cjs", RECORD_SCRIPT);
  write(repo, "packages/demo-app/src/a.ts", "export const a = 1;\n");
  write(repo, "packages/other/keep.ts", "export const keep = 1;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  return repo;
}

const OBSERVATION = {
  workload: { errorRate: 0.5, latencyMs: { p95: 100 }, failureCount: 3 },
  recoveryTimeMs: 200
};

/** Replay result of a patch that really helped: the error rate dropped from the original 0.5. */
const IMPROVED_REPLAY_OBSERVATION = {
  workload: { errorRate: 0.1, latencyMs: { p95: 100 }, failureCount: 1 },
  recoveryTimeMs: 100
};

const TIRION_RESULT = {
  taskId: "task-inc-1",
  exitCode: 0,
  finalText: "done",
  filesChanged: ["packages/demo-app/src/fix.ts"],
  gitDiff: "diff --git a/x b/x\n",
  durationMs: 1,
  succeeded: true
};

interface Harness {
  readonly repo: string;
  readonly runsDir: string;
  readonly missionDir: string;
  readonly runTask: ReturnType<typeof vi.fn>;
  readonly logs: Array<{ event: string; data?: Record<string, unknown> }>;
  readonly tools: ReturnType<typeof createChaosLabTools>;
}

function createHarness(options?: {
  sonarStatus?: string;
  observeError?: Error;
  replayObservation?: typeof OBSERVATION;
}): Harness {
  const repo = createRepo();
  const runsDir = tempDir("aftershock-tools-runs-");
  const missionDir = join(runsDir, "missions", "m1");
  mkdirSync(missionDir, { recursive: true });
  const runTask = vi.fn(async () => TIRION_RESULT);
  const logs: Harness["logs"] = [];
  const ctx = {
    missionId: "m1",
    missionDir,
    repoRoot: repo,
    config: loadConfig({ env: { RUNS_DIR: runsDir, CHAOS_ARMED: "false" } }),
    chaosEngine: {
      getExperiment: () => ({
        plan: {
          targetService: "api-gateway",
          failureType: "api-latency",
          intensity: 100,
          durationMs: 1000
        }
      }),
      startExperiment: async () => ({ record: { dryRun: true } }),
      stopExperiment: async () => undefined
    },
    telemetry: {
      observeExperiment: async () => {
        if (options?.observeError) {
          throw options.observeError;
        }
        return options?.replayObservation ?? IMPROVED_REPLAY_OBSERVATION;
      },
      waitForRecovery: async () => ({ recoveryTimeMs: 100 })
    },
    tirion: { runTask },
    sonar: {
      isConfigured: () => true,
      runScan: async () => {
        appendFileSync(join(repo, "calls.txt"), "sonar\n");
      },
      getQualityGateReport: async () => ({
        status: options?.sonarStatus ?? "OK",
        bugsCount: 0,
        vulnerabilitiesCount: 0
      })
    },
    missionStartedAtMs: Date.now(),
    missionDurationMs: 60_000,
    appendLog: (event: string, data?: Record<string, unknown>) => {
      logs.push({ event, ...(data ? { data } : {}) });
    }
  } as unknown as MissionToolContext;
  return { repo, runsDir, missionDir, runTask, logs, tools: createChaosLabTools(ctx) };
}

/** Script names (and "sonar") the gate ran in the temporary repo, in order. */
function calls(h: Harness): string[] {
  const file = join(h.repo, "calls.txt");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

/** demo-app source file content each script saw, in call order, as `<script> | <content>`. */
function snapshots(h: Harness): string[] {
  return readFileSync(join(h.repo, "snapshots.txt"), "utf8").split("\n").filter(Boolean);
}

function writeObservation(runsDir: string, experimentId: string): string {
  const text = JSON.stringify({ ...OBSERVATION, experimentId });
  write(runsDir, `observations/${experimentId}.json`, text);
  return text;
}

async function recover(
  h: Harness,
  input: Record<string, string>
): Promise<Record<string, unknown>> {
  return (await h.tools.invokeTirionRecovery.execute(input, {} as never)) as Record<
    string,
    unknown
  >;
}

async function gate(h: Harness): Promise<Record<string, unknown>> {
  return (await h.tools.runVerificationGate.execute(
    { taskId: "task-inc-1", experimentId: "exp-1" },
    {} as never
  )) as Record<string, unknown>;
}

describe("invoke_tirion_recovery evidence", { timeout: 30_000 }, () => {
  it("returns unresolved with a reason and does not start Tirion when no evidence exists", async () => {
    const h = createHarness();
    const out = await recover(h, {
      incidentId: "inc-1",
      experimentId: "exp-1",
      recommendedFix: "retry"
    });

    expect(out.status).toBe("unresolved");
    expect(String(out.reason)).toMatch(/No evidence found/);
    expect(String(out.reason)).toContain("inc-1");
    expect(String(out.reason)).toContain("exp-1");
    expect(h.runTask).not.toHaveBeenCalled();
    expect(existsSync(join(h.missionDir, "tasks", "task-inc-1"))).toBe(false);
  });

  it("falls back to the saved observation of the experiment", async () => {
    const h = createHarness();
    const observationText = writeObservation(h.runsDir, "exp-1");

    const out = await recover(h, {
      incidentId: "inc-1",
      experimentId: "exp-1",
      recommendedFix: "retry"
    });

    expect(h.runTask).toHaveBeenCalledTimes(1);
    expect(out.status).toBe("ready_for_verification");
    const evidence = readFileSync(
      join(h.missionDir, "tasks", "task-inc-1", "evidence.json"),
      "utf8"
    );
    expect(evidence).toBe(observationText);
    expect(evidence).not.toBe("{}");
  });

  it("uses the experiment id when the incident id was passed as experimentId", async () => {
    const h = createHarness();
    const observationText = writeObservation(h.runsDir, "exp-1");

    const out = await recover(h, {
      incidentId: "inc-exp-1",
      experimentId: "inc-exp-1",
      recommendedFix: "retry"
    });

    expect(out.status).toBe("ready_for_verification");
    expect(out.experimentId).toBe("exp-1");
    expect(out.incidentId).toBe("inc-exp-1");
    expect(
      readFileSync(join(h.missionDir, "tasks", "task-inc-exp-1", "evidence.json"), "utf8")
    ).toBe(observationText);
  });

  it("prefers the incident file over the observation", async () => {
    const h = createHarness();
    writeObservation(h.runsDir, "exp-1");
    write(h.missionDir, "incidents/inc-1.json", '{"incident":true}');

    await recover(h, { incidentId: "inc-1", experimentId: "exp-1", recommendedFix: "retry" });

    expect(readFileSync(join(h.missionDir, "tasks", "task-inc-1", "evidence.json"), "utf8")).toBe(
      '{"incident":true}'
    );
  });

  it("does not look up an observation when no experiment id was given", async () => {
    const h = createHarness();
    write(h.runsDir, "observations/.json", "{}");
    const out = await recover(h, { incidentId: "inc-1", recommendedFix: "retry" });
    expect(out.status).toBe("unresolved");
    expect(h.runTask).not.toHaveBeenCalled();
  });
});

describe("tirion rollback before a new attempt", { timeout: 30_000 }, () => {
  it("removes stale untracked files under packages/demo-app only and keeps ignored files", async () => {
    const h = createHarness();
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/__tests__/stale.test.ts", "// stale\n");
    write(h.repo, "packages/demo-app/debug.log", "ignored\n");
    write(h.repo, "packages/other/untracked.ts", "outside\n");

    let staleSeenByTirion = true;
    h.runTask.mockImplementationOnce(async () => {
      staleSeenByTirion = existsSync(join(h.repo, "packages/demo-app/src/__tests__/stale.test.ts"));
      return TIRION_RESULT;
    });

    await recover(h, { incidentId: "inc-1", experimentId: "exp-1", recommendedFix: "retry" });

    expect(staleSeenByTirion).toBe(false);
    expect(existsSync(join(h.repo, "packages/demo-app/debug.log"))).toBe(true);
    expect(existsSync(join(h.repo, "packages/other/untracked.ts"))).toBe(true);
  });
});

describe("replayRejectionReason", () => {
  const noErrors = { errorRate: 0, p95LatencyMs: 100 };

  it("rejects 18/18 failures before and after", () => {
    expect(
      replayRejectionReason(
        { errorRate: 18 / 18, p95LatencyMs: 100 },
        { errorRate: 18 / 18, p95LatencyMs: 50 }
      )
    ).toBe("Replay error rate did not improve (1 -> 1)");
  });

  it("rejects a worsened error rate, also when there were no errors before", () => {
    expect(
      replayRejectionReason(
        { errorRate: 0.2, p95LatencyMs: 100 },
        { errorRate: 0.5, p95LatencyMs: 10 }
      )
    ).toBe("Replay error rate worsened (0.2 -> 0.5)");
    expect(replayRejectionReason(noErrors, { errorRate: 0.1, p95LatencyMs: 10 })).toBe(
      "Replay error rate worsened (0 -> 0.1)"
    );
  });

  it("accepts a lower error rate even when latency got worse", () => {
    expect(
      replayRejectionReason(
        { errorRate: 1, p95LatencyMs: 100 },
        { errorRate: 0.5, p95LatencyMs: 900 }
      )
    ).toBeUndefined();
  });

  it("requires p95 latency at least 20% lower when there were no errors", () => {
    expect(replayRejectionReason(noErrors, { errorRate: 0, p95LatencyMs: 80 })).toBeUndefined();
    expect(replayRejectionReason(noErrors, { errorRate: 0, p95LatencyMs: 50 })).toBeUndefined();
    const reason = "Replay p95 latency did not improve by at least 20% (100 ms -> 81 ms)";
    expect(replayRejectionReason(noErrors, { errorRate: 0, p95LatencyMs: 81 })).toBe(reason);
    expect(replayRejectionReason(noErrors, { errorRate: 0, p95LatencyMs: 100 })).toMatch(
      /did not improve by at least 20%/
    );
    expect(replayRejectionReason(noErrors, { errorRate: 0, p95LatencyMs: 150 })).toMatch(
      /did not improve by at least 20%/
    );
  });

  it("rejects when there is no latency to improve", () => {
    expect(
      replayRejectionReason({ errorRate: 0, p95LatencyMs: 0 }, { errorRate: 0, p95LatencyMs: 0 })
    ).toMatch(/did not improve by at least 20%/);
  });
});

describe("incidentIdToExperimentId", () => {
  it("removes one leading inc- when the rest starts with exp-", () => {
    expect(incidentIdToExperimentId("inc-exp-847e14f8")).toBe("exp-847e14f8");
    expect(incidentIdToExperimentId("inc-exp-inc-exp-1")).toBe("exp-inc-exp-1");
  });

  it("leaves every other value unchanged", () => {
    for (const id of [
      "exp-847e14f8",
      "",
      "inc-",
      "inc-1",
      "inc-inc-exp-1",
      "INC-exp-1",
      " inc-exp-1",
      "task-inc-exp-1"
    ]) {
      expect(incidentIdToExperimentId(id)).toBe(id);
    }
  });
});

describe("run_verification_gate", () => {
  it("verifies a patch when it is called with the incident id instead of the experiment id", async () => {
    const h = createHarness();
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");

    const result = (await h.tools.runVerificationGate.execute(
      { taskId: "task-inc-1", experimentId: "inc-exp-1" },
      {} as never
    )) as Record<string, unknown>;

    expect(result.experimentId).toBe("exp-1");
    expect(result.fixApplied).toBe(true);
    expect(result.rejectionReasons).toEqual([]);
    expect(result.verified).toBe(true);
    expect(existsSync(join(h.repo, "packages/demo-app/src/__tests__/new.test.ts"))).toBe(true);
  }, 60_000);

  it("still throws and rolls back for an unknown id given as an incident id", async () => {
    const h = createHarness();
    write(h.repo, "packages/demo-app/src/a.ts", "export const a = 99;\n");

    await expect(
      h.tools.runVerificationGate.execute(
        { taskId: "task-inc-1", experimentId: "inc-exp-unknown" },
        {} as never
      )
    ).rejects.toThrow(/Original experiment 'exp-unknown' evidence not found/);

    expect(readFileSync(join(h.repo, "packages/demo-app/src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n"
    );
    expect(calls(h)).toEqual(["demo:up"]);
    expect(h.logs).toContainEqual({
      event: "verification_rollback_restore",
      data: { taskId: "task-inc-1", reason: "gate_threw", restored: true }
    });
  }, 60_000);

  it("does not rewrite an id that is not an incident id of an experiment", async () => {
    const h = createHarness();
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/a.ts", "export const a = 99;\n");

    await expect(
      h.tools.runVerificationGate.execute(
        { taskId: "task-inc-1", experimentId: "inc-1" },
        {} as never
      )
    ).rejects.toThrow(/Original experiment 'inc-1' evidence not found/);

    expect(readFileSync(join(h.repo, "packages/demo-app/src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n"
    );
  }, 60_000);

  it("rejects a patch whose replay failed as often as the original run", async () => {
    const h = createHarness({ replayObservation: OBSERVATION });
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");

    const result = await gate(h);

    expect(result.verified).toBe(false);
    expect(result.rejectionReasons).toEqual(["Replay error rate did not improve (0.5 -> 0.5)"]);
  }, 60_000);

  it("rejects a patch whose replay error rate got worse", async () => {
    const h = createHarness({
      replayObservation: { ...OBSERVATION, workload: { ...OBSERVATION.workload, errorRate: 0.9 } }
    });
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");

    const result = await gate(h);

    expect(result.verified).toBe(false);
    expect(result.rejectionReasons).toEqual(["Replay error rate worsened (0.5 -> 0.9)"]);
  }, 60_000);

  it("rejects a run with no patch even though every other check passes", async () => {
    const h = createHarness();
    writeObservation(h.runsDir, "exp-1");

    const result = await gate(h);

    expect(result.fixApplied).toBe(false);
    expect(result.testsPassed).toBe(true);
    expect(result.sonarStatus).toBe("OK");
    expect(result.verified).toBe(false);
    expect(result.restoreOutcome).toBe("not_needed");
    expect(result.rejectionReasons).toEqual([expect.stringMatching(/No patch applied/)]);
  }, 60_000);

  it("verifies a patch that only adds a new untracked test file and stages it", async () => {
    const h = createHarness();
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");

    const result = await gate(h);

    expect(result.fixApplied).toBe(true);
    expect(result.rejectionReasons).toEqual([]);
    expect(result.verified).toBe(true);
    expect(existsSync(join(h.repo, "packages/demo-app/src/__tests__/new.test.ts"))).toBe(true);
    const staged = execFileSync("git", ["diff", "--cached", "--name-only"], {
      cwd: h.repo,
      encoding: "utf8",
      windowsHide: true
    });
    expect(staged).toContain("packages/demo-app/src/__tests__/new.test.ts");
  }, 60_000);

  it("rolls back a rejected patch, removing new untracked files under packages/demo-app only", async () => {
    const h = createHarness({ sonarStatus: "ERROR" });
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/a.ts", "export const a = 99;\n");
    write(h.repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");
    write(h.repo, "packages/demo-app/debug.log", "ignored\n");
    write(h.repo, "packages/other/untracked.ts", "outside\n");

    const result = await gate(h);

    expect(result.fixApplied).toBe(true);
    expect(result.verified).toBe(false);
    expect(readFileSync(join(h.repo, "packages/demo-app/src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n"
    );
    expect(existsSync(join(h.repo, "packages/demo-app/src/__tests__/new.test.ts"))).toBe(false);
    expect(existsSync(join(h.repo, "packages/demo-app/debug.log"))).toBe(true);
    expect(existsSync(join(h.repo, "packages/other/untracked.ts"))).toBe(true);
  }, 60_000);

  it("runs test:coverage, not test, and before the SonarQube scan", async () => {
    const h = createHarness();
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");

    const result = await gate(h);

    expect(result.verified).toBe(true);
    expect(result.restoreOutcome).toBe("not_needed");
    expect(calls(h)).toEqual(["build", "test:coverage", "sonar", "demo:up"]);
  }, 60_000);

  it("rebuilds the containers from the restored source after rejecting a patch", async () => {
    const h = createHarness({ sonarStatus: "ERROR" });
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/a.ts", "export const a = 99;\n");

    const result = await gate(h);

    expect(result.verified).toBe(false);
    expect(result.restoreOutcome).toBe("restored");
    expect(result.rejectionReasons).toEqual([
      expect.stringMatching(/Quality Gate status is ERROR/)
    ]);
    expect(calls(h)).toEqual(["build", "test:coverage", "sonar", "demo:up", "demo:up"]);
    // The first rebuild ran the patch; the second one saw the rolled back source.
    expect(snapshots(h).filter((s) => s.startsWith("demo:up"))).toEqual([
      "demo:up | export const a = 99;",
      "demo:up | export const a = 1;"
    ]);
    expect(readFileSync(join(h.repo, "packages/demo-app/src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n"
    );
    const saved = JSON.parse(
      readFileSync(join(h.missionDir, "verifications", "task-inc-1.json"), "utf8")
    ) as { restoreOutcome: string };
    expect(saved.restoreOutcome).toBe("restored");
    expect(h.logs).toContainEqual({
      event: "verification_rollback_restore",
      data: { taskId: "task-inc-1", reason: "patch_rejected", restored: true }
    });
    expect(h.logs.find((l) => l.event === "verification_completed")?.data).toMatchObject({
      verified: false,
      restoreOutcome: "restored"
    });
  }, 60_000);

  it("adds a rejection reason and logs it when the container restore fails", async () => {
    const h = createHarness({ sonarStatus: "ERROR" });
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "fail.txt", "demo:up:2\n");
    write(h.repo, "packages/demo-app/src/a.ts", "export const a = 99;\n");

    const result = await gate(h);

    expect(result.verified).toBe(false);
    expect(result.restoreOutcome).toBe("failed");
    expect(result.rejectionReasons).toEqual([
      expect.stringMatching(/Quality Gate status is ERROR/),
      expect.stringMatching(/Failed to restore demo containers.*rejected patch/)
    ]);
    // The source is restored even though the rebuild failed.
    expect(readFileSync(join(h.repo, "packages/demo-app/src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n"
    );
    expect(h.logs.find((l) => l.event === "verification_rollback_restore")?.data).toMatchObject({
      reason: "patch_rejected",
      restored: false
    });
    expect(h.logs.find((l) => l.event === "verification_completed")?.data).toMatchObject({
      restoreOutcome: "failed"
    });
  }, 60_000);

  it("rolls back, restores the containers and rethrows when the gate throws after a patch", async () => {
    const h = createHarness({ observeError: new Error("replay exploded") });
    writeObservation(h.runsDir, "exp-1");
    write(h.repo, "packages/demo-app/src/a.ts", "export const a = 99;\n");
    write(h.repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");
    write(h.repo, "packages/other/untracked.ts", "outside\n");

    await expect(gate(h)).rejects.toThrow("replay exploded");

    expect(readFileSync(join(h.repo, "packages/demo-app/src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n"
    );
    expect(existsSync(join(h.repo, "packages/demo-app/src/__tests__/new.test.ts"))).toBe(false);
    expect(existsSync(join(h.repo, "packages/other/untracked.ts"))).toBe(true);
    expect(snapshots(h).filter((s) => s.startsWith("demo:up"))).toEqual([
      "demo:up | export const a = 99;",
      "demo:up | export const a = 1;"
    ]);
    expect(h.logs).toContainEqual({
      event: "verification_rollback_restore",
      data: { taskId: "task-inc-1", reason: "gate_threw", restored: true }
    });
  }, 60_000);

  it("also rolls back and restores when the original evidence is missing after a patch", async () => {
    const h = createHarness();
    write(h.repo, "packages/demo-app/src/a.ts", "export const a = 99;\n");

    await expect(gate(h)).rejects.toThrow(/evidence not found/);

    expect(readFileSync(join(h.repo, "packages/demo-app/src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n"
    );
    expect(calls(h)).toEqual(["demo:up"]);
  }, 60_000);

  it("does not rebuild after the gate throws when there was no patch", async () => {
    const h = createHarness();

    await expect(gate(h)).rejects.toThrow(/evidence not found/);

    expect(calls(h)).toEqual([]);
  }, 60_000);
});
