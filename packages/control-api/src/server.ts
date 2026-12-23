import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join, resolve } from "node:path";
import express, { type Express, type Request, type Response } from "express";
import cors from "cors";
import {
  createCorrelationContext,
  createLogger,
  findRepoRoot,
  headersFromCorrelation,
  loadConfig,
  type AppConfig,
  type StructuredLogger
} from "@aftershock/shared";
import {
  ChaosEngine,
  ExperimentRequestSchema,
  SafetyViolationError
} from "@aftershock/chaos-engine";
import { SonarQubeClient, TirionWorker, hasOmegaModelConfig } from "@aftershock/integrations";
import { generateBaselineReport } from "@aftershock/demo-app";
import { TelemetryCollector } from "@aftershock/observability";
import { MissionOrchestrator, NightShiftRunner } from "@aftershock/orchestrator";
import { computeResilienceReport, isSafeResourceId, readOmegaMissionMemory } from "./resilience.js";

const DRILL_ID = "pull-the-plug-drill";
const GRACE_MS = 15 * 60_000;
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

function readLog(path: string): Array<Record<string, unknown>> {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
}

export function findRunningMission(runsDir: string, now = Date.now()): string | null {
  const missionsDir = join(runsDir, "missions");
  if (!existsSync(missionsDir)) return null;
  for (const entry of readdirSync(missionsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === DRILL_ID) continue;
    const log = readLog(join(missionsDir, entry.name, "mission.log.jsonl"));
    const last = log.at(-1);
    if (!last || last.event === "nightshift_completed") continue;
    const pause = Number(log.findLast((e) => e.event === "nightshift_started")?.cyclePauseMs ?? 0);
    if (
      now - Date.parse(String(last.timestamp)) <
      GRACE_MS + (Number.isFinite(pause) ? pause : 0)
    ) {
      return entry.name;
    }
  }
  return null;
}

function slimCheckpoint(cp: {
  workflowRunId: string;
  savedAt: string;
  checkpoint: {
    superstep: number;
    phase: string;
    completedNodeIds: string[];
    nextNodeIds: string[];
  };
}) {
  const { superstep, phase, completedNodeIds, nextNodeIds } = cp.checkpoint;
  return {
    workflowRunId: cp.workflowRunId,
    savedAt: cp.savedAt,
    checkpoint: { superstep, phase, completedNodeIds, nextNodeIds }
  };
}

// UTF-16 code unit order, the same as Array#sort's default, but explicit so the
// manifest hash is identical on every machine and locale.
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function buildEvidenceManifest(missionId: string, dir: string) {
  const walk = (sub: string): string[] =>
    readdirSync(join(dir, sub), { withFileTypes: true }).flatMap((e) => {
      const rel = sub ? `${sub}/${e.name}` : e.name;
      return e.isDirectory() ? walk(rel) : [rel];
    });
  const files = walk("")
    .filter((path) => !path.split("/").at(-1)!.includes(".sqlite"))
    .sort(compareCodeUnits)
    .map((path) => {
      const bytes = Buffer.from(
        readFileSync(join(dir, path)).toString("latin1").replace(/\r\n/g, "\n"),
        "latin1"
      );
      return { path, size: bytes.length, sha256: sha256(bytes) };
    });
  return {
    missionId,
    generatedAt: new Date().toISOString(),
    files,
    manifestSha256: sha256(JSON.stringify(files))
  };
}

export interface ControlApiOptions {
  readonly config?: AppConfig;
  readonly logger?: StructuredLogger;
  readonly chaosEngine?: ChaosEngine;
}

export function createControlApiApp(options: ControlApiOptions = {}): {
  app: Express;
  config: AppConfig;
  logger: StructuredLogger;
  chaosEngine: ChaosEngine;
} {
  const config = options.config ?? loadConfig();
  const logger = options.logger ?? createLogger("aftershock-control-api", config.LOG_LEVEL);
  const tirion = new TirionWorker(config);
  const sonar = new SonarQubeClient(config);
  const chaosEngine = options.chaosEngine ?? new ChaosEngine(config);
  const telemetry = new TelemetryCollector(config);

  const extraOrigins = (config.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const allowedOrigins = new Set([
    `http://127.0.0.1:${config.CONTROL_API_PORT}`,
    `http://localhost:${config.CONTROL_API_PORT}`,
    "http://127.0.0.1:4100",
    "http://localhost:4100",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    ...extraOrigins
  ]);

  let drillRunning = false;
  let drillError: string | null = null;
  const busy = (res: Response): boolean => {
    const missionId = findRunningMission(config.RUNS_DIR);
    if (missionId) {
      res.status(409).json({ error: `Mission ${missionId} is running.`, missionId });
    }
    return missionId !== null;
  };

  const app = express();
  app.disable("x-powered-by");
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error("CORS origin not permitted outside local dashboard"));
      }
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.use((req: Request, res: Response, next) => {
    const corr = createCorrelationContext({
      requestId: req.header("x-request-id") ?? undefined,
      correlationId: req.header("x-correlation-id") ?? undefined
    });
    for (const [k, v] of Object.entries(headersFromCorrelation(corr))) {
      res.setHeader(k, v);
    }
    next();
  });

  app.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      service: "aftershock-control-api",
      tagline: "Break it safely. Understand why. Make it resilient.",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      safety: {
        allowedEnvironment: config.CHAOS_ALLOWED_ENV,
        chaosArmed: config.CHAOS_ARMED,
        dryRunDefault: !config.CHAOS_ARMED,
        killSwitchEngaged: chaosEngine.safetyGuard.isKillSwitchEngaged()
      }
    });
  });

  app.get("/ready", async (_req: Request, res: Response) => {
    mkdirSync(config.RUNS_DIR, { recursive: true });
    const tirionProbe = await tirion.probe();
    const omegaConfigured = hasOmegaModelConfig(config);
    const sonarConfigured = sonar.isConfigured();

    res.status(200).json({
      ready: true,
      environment: config.CHAOS_ALLOWED_ENV,
      dryRunMode: !config.CHAOS_ARMED,
      killSwitchEngaged: chaosEngine.safetyGuard.isKillSwitchEngaged(),
      activeExperimentId: chaosEngine.getActiveExperimentId(),
      runningMissionId: findRunningMission(config.RUNS_DIR),
      integrations: {
        omega: {
          package: "@future-agi/omega-core",
          modelConfigured: omegaConfigured
        },
        tirion: {
          available: tirionProbe.available,
          binary: tirionProbe.binary,
          ...(tirionProbe.version ? { version: tirionProbe.version } : {}),
          ...(tirionProbe.error ? { error: tirionProbe.error } : {})
        },
        sonarqubeCloud: {
          configured: sonarConfigured,
          hostUrl: config.SONAR_HOST_URL,
          projectKey: config.SONAR_PROJECT_KEY
        }
      },
      timestamp: new Date().toISOString()
    });
  });

  app.get("/api/experiments", (_req: Request, res: Response) => {
    res.status(200).json({
      activeExperimentId: chaosEngine.getActiveExperimentId(),
      killSwitchEngaged: chaosEngine.safetyGuard.isKillSwitchEngaged(),
      experiments: chaosEngine.listHistory()
    });
  });

  app.get("/api/experiments/:id", (req: Request, res: Response) => {
    const rec = chaosEngine.getExperiment(String(req.params.id ?? ""));
    if (!rec) {
      res.status(404).json({ error: "Experiment not found" });
      return;
    }
    res.status(200).json({ experiment: rec });
  });

  app.post("/api/experiments", async (req: Request, res: Response) => {
    if (busy(res)) return;
    try {
      const parsed = ExperimentRequestSchema.parse(req.body);
      const started = await chaosEngine.startExperiment(parsed);
      res.status(201).json(started);
    } catch (error) {
      if (error instanceof SafetyViolationError) {
        res.status(403).json({ error: error.message, code: "SAFETY_VIOLATION" });
        return;
      }
      res.status(400).json({
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  app.post("/api/experiments/:id/stop", async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id ?? "");
      const rec = await chaosEngine.stopExperiment(id, "api_manual_stop");
      res.status(200).json({ experiment: rec });
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/emergency-stop", async (req: Request, res: Response) => {
    const reason =
      typeof (req.body as { reason?: unknown })?.reason === "string"
        ? (req.body as { reason: string }).reason
        : "api_emergency_stop";
    const result = await chaosEngine.emergencyStop(reason);
    res.status(200).json({ stopped: true, ...result });
  });

  app.post("/api/emergency-stop/clear", (_req: Request, res: Response) => {
    const cleared = chaosEngine.clearEmergencyStop();
    res.status(200).json({ cleared, killSwitchEngaged: false });
  });

  app.get("/api/telemetry", async (_req: Request, res: Response) => {
    const sample = await telemetry.sampleServices();
    res.status(200).json(sample);
  });

  app.get("/api/logs", async (req: Request, res: Response) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit ?? 80)));
    const logs = await telemetry.collectRecentLogs(limit);
    res.status(200).json({ logs });
  });

  app.get("/api/baseline", (_req: Request, res: Response) => {
    const path = join(config.RUNS_DIR, "baseline", "baseline-report.json");
    if (!existsSync(path)) {
      res.status(404).json({ error: "Baseline report not yet generated" });
      return;
    }
    res.status(200).json(JSON.parse(readFileSync(path, "utf8")));
  });

  app.post("/api/baseline/run", async (_req: Request, res: Response) => {
    if (busy(res)) return;
    try {
      const report = await generateBaselineReport({
        outDir: join(config.RUNS_DIR, "baseline"),
        iterations: 24
      });
      res.status(200).json(report);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  let cachedSonarStatus: Awaited<ReturnType<SonarQubeClient["getQualityGateReport"]>> | null = null;

  app.get("/api/sonarqube/status", async (_req: Request, res: Response) => {
    if (!sonar.isConfigured()) {
      res.status(200).json({
        configured: false,
        projectKey: config.SONAR_PROJECT_KEY,
        branch: config.SONAR_BRANCH,
        status: "UNCONFIGURED"
      });
      return;
    }
    try {
      const report = await sonar.getQualityGateReport();
      cachedSonarStatus = report;
      res.status(200).json({ configured: true, ...report });
    } catch (error) {
      res.status(502).json({
        configured: true,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  app.get("/api/resilience", async (_req: Request, res: Response) => {
    if (!cachedSonarStatus && sonar.isConfigured()) {
      try {
        cachedSonarStatus = await sonar.getQualityGateReport();
      } catch {
        // Keep resilience score non-blocking if SonarCloud temporarily times out
      }
    }
    res.status(200).json(computeResilienceReport(config.RUNS_DIR, cachedSonarStatus));
  });

  app.get("/api/stream", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const sendSnapshot = async () => {
      try {
        const sample = await telemetry.sampleServices();
        const payload = {
          telemetry: sample,
          activeExperimentId: chaosEngine.getActiveExperimentId(),
          killSwitchEngaged: chaosEngine.safetyGuard.isKillSwitchEngaged()
        };
        res.write(`event: telemetry\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // Ignore transient sample error
      }
    };

    void sendSnapshot();
    const timer = setInterval(() => {
      void sendSnapshot();
    }, 2000);

    req.on("close", () => {
      clearInterval(timer);
    });
  });

  app.get("/api/observations", (_req: Request, res: Response) => {
    const obsDir = join(config.RUNS_DIR, "observations");
    if (!existsSync(obsDir)) {
      res.status(200).json({ observations: [] });
      return;
    }
    const observations = readdirSync(obsDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(obsDir, f), "utf8")));
    res.status(200).json({ observations });
  });

  app.get("/api/observations/:id", (req: Request, res: Response) => {
    const id = String(req.params.id ?? "");
    if (!isSafeResourceId(id)) {
      res.status(400).json({ error: "Invalid observation id" });
      return;
    }
    const path = join(config.RUNS_DIR, "observations", `${id}.json`);
    if (!existsSync(path)) {
      res.status(404).json({ error: "Observation not found" });
      return;
    }
    res.status(200).json({ observation: JSON.parse(readFileSync(path, "utf8")) });
  });

  app.get("/api/missions", (_req: Request, res: Response) => {
    const missionsDir = join(config.RUNS_DIR, "missions");
    if (!existsSync(missionsDir)) {
      res.status(200).json({ missions: [] });
      return;
    }
    const missions = readdirSync(missionsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const dir = join(missionsDir, d.name);
        const cpPath = join(dir, "checkpoint.json");
        const reportPath = join(dir, "morning-report.json");
        const summaryPath = join(dir, "nightshift-summary.json");
        const tasksDir = join(dir, "tasks");
        const taskCount = existsSync(tasksDir) ? readdirSync(tasksDir).length : 0;
        return {
          missionId: d.name,
          hasCheckpoint: existsSync(cpPath),
          hasMorningReport: existsSync(reportPath),
          taskCount,
          checkpoint: existsSync(cpPath)
            ? slimCheckpoint(JSON.parse(readFileSync(cpPath, "utf8")))
            : null,
          morningReport: existsSync(reportPath)
            ? JSON.parse(readFileSync(reportPath, "utf8"))
            : null,
          nightshiftSummary: existsSync(summaryPath)
            ? JSON.parse(readFileSync(summaryPath, "utf8"))
            : null
        };
      })
      .sort((a, b) => {
        const scoreA = (a.hasMorningReport ? 2 : 0) + (a.taskCount > 0 ? 4 : 0);
        const scoreB = (b.hasMorningReport ? 2 : 0) + (b.taskCount > 0 ? 4 : 0);
        if (scoreB !== scoreA) return scoreB - scoreA;
        const timeA = String(a.checkpoint?.savedAt ?? "");
        const timeB = String(b.checkpoint?.savedAt ?? "");
        return timeB.localeCompare(timeA);
      });
    res.status(200).json({ missions });
  });

  app.get("/api/missions/:id/details", (req: Request, res: Response) => {
    const missionId = String(req.params.id ?? "");
    if (!isSafeResourceId(missionId)) {
      res.status(400).json({ error: "Invalid mission id" });
      return;
    }
    const dir = join(config.RUNS_DIR, "missions", missionId);
    if (!existsSync(dir)) {
      res.status(404).json({ error: "Mission not found" });
      return;
    }
    const readDirJson = (sub: string) => {
      const subDir = join(dir, sub);
      if (!existsSync(subDir)) return [];
      return readdirSync(subDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(join(subDir, f), "utf8")));
    };
    const logs = readLog(join(dir, "mission.log.jsonl")).filter(
      (e) => e.event !== "checkpoint_persisted"
    );
    const mdPath = join(dir, "MORNING_REPORT.md");
    res.status(200).json({
      missionId,
      incidents: readDirJson("incidents"),
      verifications: readDirJson("verifications"),
      tasks: existsSync(join(dir, "tasks"))
        ? readdirSync(join(dir, "tasks"), { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => {
              const tDir = join(dir, "tasks", d.name);
              const resFile = join(tDir, "tirion-result.json");
              return existsSync(resFile)
                ? JSON.parse(readFileSync(resFile, "utf8"))
                : { taskId: d.name };
            })
        : [],
      logs,
      memoryEntries: readOmegaMissionMemory(dir, 100),
      morningReportMarkdown: existsSync(mdPath) ? readFileSync(mdPath, "utf8") : null
    });
  });

  app.get("/api/missions/:id/evidence", (req: Request, res: Response) => {
    const missionId = String(req.params.id ?? "");
    const dir = join(config.RUNS_DIR, "missions", missionId);
    if (!isSafeResourceId(missionId) || !existsSync(dir)) {
      res.status(404).json({ error: "Mission not found" });
      return;
    }
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${missionId}-evidence-manifest.json"`
    );
    res.status(200).json(buildEvidenceManifest(missionId, dir));
  });

  app.get("/api/drill", (_req: Request, res: Response) => {
    res.status(200).json({ running: drillRunning, error: drillError });
  });

  app.post("/api/drill", async (_req: Request, res: Response) => {
    if (busy(res)) return;
    const sample = await telemetry.sampleServices().catch(() => null);
    const refusal = !config.CHAOS_ARMED
      ? "CHAOS_ARMED is false. Set CHAOS_ARMED=true in .env and restart the Control API."
      : chaosEngine.safetyGuard.isKillSwitchEngaged()
        ? "The kill switch is on. Clear the stop first."
        : chaosEngine.getActiveExperimentId()
          ? "An experiment is active."
          : drillRunning
            ? "A drill is already running."
            : !sample?.services.every((s) => s.healthy)
              ? "The demo services aren't running. The drill needs them healthy, and it replaces the last recorded drill."
              : null;
    if (refusal) {
      res.status(409).json({ error: refusal });
      return;
    }
    drillRunning = true;
    drillError = null;
    let stderr = "";
    const child = spawn(process.execPath, ["scripts/pull-the-plug-drill.mjs"], {
      cwd: findRepoRoot(),
      env: { ...process.env, RUNS_DIR: config.RUNS_DIR },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-1000);
    });
    const finish = (failure: string | null) => {
      if (!drillRunning) return;
      drillRunning = false;
      drillError = failure;
      if (failure) logger.error({ failure }, "Pull-the-plug drill failed");
    };
    child.once("error", (err) => finish(err.message));
    child.once("exit", (code) =>
      finish(code === 0 ? null : stderr.trim() || `The drill exited with code ${code}.`)
    );
    res.status(202).json({ started: true });
  });

  app.post("/api/missions/start", async (req: Request, res: Response) => {
    if (busy(res)) return;
    if (!hasOmegaModelConfig(config)) {
      res.status(400).json({
        error:
          "OMEGA_MODEL_SPEC (or OMEGA_MODEL_BASE_URL + OMEGA_MODEL) must be configured in .env before starting an autonomous mission."
      });
      return;
    }
    const body = req.body as {
      missionId?: string;
      durationHours?: number;
      maxCycles?: number;
      pauseSeconds?: number;
    };
    const pauseSeconds = Number(body.pauseSeconds);
    const missionId = body.missionId ?? `mission-${Date.now()}`;
    const durationMs = Math.max(60_000, Number(body.durationHours ?? 6) * 60 * 60 * 1000);
    const runner = new NightShiftRunner(config);
    void runner.run({
      missionId,
      durationMs,
      ...(Number.isFinite(pauseSeconds) ? { cyclePauseMs: Math.max(0, pauseSeconds * 1000) } : {}),
      ...(body.maxCycles !== undefined ? { maxCycles: body.maxCycles } : {})
    });
    res.status(202).json({ started: true, missionId, durationMs });
  });

  app.post("/api/missions/:id/resume", async (req: Request, res: Response) => {
    if (busy(res)) return;
    if (!hasOmegaModelConfig(config)) {
      res.status(400).json({ error: "OMEGA_MODEL_SPEC must be configured in .env to resume." });
      return;
    }
    const missionId = String(req.params.id ?? "");
    const orch = new MissionOrchestrator(config, missionId);
    void orch.resumeFromCheckpoint();
    res.status(202).json({ resuming: true, missionId });
  });

  const dashboardDist = resolve(findRepoRoot(), "apps/dashboard/dist");
  if (existsSync(join(dashboardDist, "index.html"))) {
    app.use(express.static(dashboardDist));
    app.get("/{*splat}", (req: Request, res: Response, next) => {
      if (req.path.startsWith("/api") || req.path === "/health" || req.path === "/ready") {
        next();
        return;
      }
      res.sendFile(join(dashboardDist, "index.html"));
    });
  }

  return { app, config, logger, chaosEngine };
}

export async function startControlApiServer(options: ControlApiOptions = {}): Promise<{
  server: Server;
  port: number;
  chaosEngine: ChaosEngine;
  close: () => Promise<void>;
}> {
  const { app, config, logger, chaosEngine } = createControlApiApp(options);
  await chaosEngine.reconcileOnBoot();
  return new Promise((resolve) => {
    const server = app.listen(config.CONTROL_API_PORT, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : config.CONTROL_API_PORT;
      logger.info({ port, chaosArmed: config.CHAOS_ARMED }, "Control API listening");
      resolve({
        server,
        port,
        chaosEngine,
        close: () =>
          new Promise<void>((res, rej) => server.close((err) => (err ? rej(err) : res())))
      });
    });
  });
}
