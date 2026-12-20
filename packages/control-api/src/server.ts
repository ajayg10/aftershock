import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import express, { type Express, type Request, type Response } from "express";
import cors from "cors";
import {
  createCorrelationContext,
  createLogger,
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
import { TelemetryCollector } from "@aftershock/observability";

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

  const app = express();
  app.use(cors());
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

  app.get("/api/baseline", (_req: Request, res: Response) => {
    const path = join(config.RUNS_DIR, "baseline", "baseline-report.json");
    if (!existsSync(path)) {
      res.status(404).json({ error: "Baseline report not yet generated" });
      return;
    }
    res.status(200).json(JSON.parse(readFileSync(path, "utf8")));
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
    const path = join(config.RUNS_DIR, "observations", `${id}.json`);
    if (!existsSync(path)) {
      res.status(404).json({ error: "Observation not found" });
      return;
    }
    res.status(200).json({ observation: JSON.parse(readFileSync(path, "utf8")) });
  });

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
