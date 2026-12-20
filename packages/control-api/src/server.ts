import { mkdirSync } from "node:fs";
import type { Server } from "node:http";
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
import { SonarQubeClient, TirionWorker, hasOmegaModelConfig } from "@aftershock/integrations";

export interface ControlApiOptions {
  readonly config?: AppConfig;
  readonly logger?: StructuredLogger;
}

export function createControlApiApp(options: ControlApiOptions = {}): {
  app: Express;
  config: AppConfig;
  logger: StructuredLogger;
} {
  const config = options.config ?? loadConfig();
  const logger = options.logger ?? createLogger("aftershock-control-api", config.LOG_LEVEL);
  const tirion = new TirionWorker(config);
  const sonar = new SonarQubeClient(config);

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
        dryRunDefault: !config.CHAOS_ARMED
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

  return { app, config, logger };
}

export async function startControlApiServer(options: ControlApiOptions = {}): Promise<{
  server: Server;
  port: number;
  close: () => Promise<void>;
}> {
  const { app, config, logger } = createControlApiApp(options);
  return new Promise((resolve) => {
    const server = app.listen(config.CONTROL_API_PORT, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : config.CONTROL_API_PORT;
      logger.info({ port, chaosArmed: config.CHAOS_ARMED }, "Control API listening");
      resolve({
        server,
        port,
        close: () =>
          new Promise<void>((res, rej) => server.close((err) => (err ? rej(err) : res())))
      });
    });
  });
}
