import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { Request, Response } from "express";
import pg from "pg";
import { createServiceApp, type RequestWithContext } from "./service-kit.js";

const { Pool } = pg;

export function createUserService(options?: { databaseUrl?: string; port?: number }) {
  const databaseUrl =
    options?.databaseUrl ??
    process.env.DATABASE_URL ??
    "postgresql://aftershock:aftershock@127.0.0.1:5432/aftershock_lab";
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 2500,
    idleTimeoutMillis: 10_000
  });

  const { app, logger, metrics } = createServiceApp("user-service", async () => {
    try {
      await pool.query("SELECT 1");
      return { ready: true, details: { database: "connected" } };
    } catch (error) {
      return {
        ready: false,
        details: { database: error instanceof Error ? error.message : String(error) }
      };
    }
  });

  pool.on("error", (err) => {
    metrics.recordDependencyError();
    logger.warn({ err }, "Postgres idle pool client error");
  });

  app.get("/users", async (req: Request, res: Response) => {
    const r = req as RequestWithContext;
    try {
      const result = await pool.query(
        "SELECT id, email, full_name, tier, credit_limit_cents, created_at FROM users ORDER BY id ASC"
      );
      res.status(200).json({ users: result.rows });
    } catch (error) {
      metrics.recordDependencyError();
      r.log.error({ err: error }, "Failed to list users from postgres");
      res.status(503).json({ error: "Database unavailable while listing users" });
    }
  });

  app.get("/users/:id", async (req: Request, res: Response) => {
    const r = req as RequestWithContext;
    try {
      const result = await pool.query(
        "SELECT id, email, full_name, tier, credit_limit_cents, created_at FROM users WHERE id = $1",
        [req.params.id]
      );
      if (result.rows.length === 0) {
        res.status(404).json({ error: "User not found", userId: req.params.id });
        return;
      }
      res.status(200).json({ user: result.rows[0] });
    } catch (error) {
      metrics.recordDependencyError();
      r.log.error({ err: error, userId: req.params.id }, "Failed to get user from postgres");
      res.status(503).json({ error: "Database unavailable while fetching user" });
    }
  });

  app.post("/users/:id/verify-credit", async (req: Request, res: Response) => {
    const r = req as RequestWithContext;
    const amountCents = Number((req.body as { amountCents?: number })?.amountCents ?? 0);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      res.status(400).json({ error: "amountCents must be a positive number" });
      return;
    }
    try {
      const result = await pool.query(
        "SELECT id, tier, credit_limit_cents FROM users WHERE id = $1",
        [req.params.id]
      );
      if (result.rows.length === 0) {
        res.status(404).json({ error: "User not found", userId: req.params.id });
        return;
      }
      const user = result.rows[0] as { id: string; tier: string; credit_limit_cents: number };
      res.status(200).json({
        userId: user.id,
        tier: user.tier,
        approved: user.credit_limit_cents >= amountCents,
        creditLimitCents: user.credit_limit_cents
      });
    } catch (error) {
      metrics.recordDependencyError();
      r.log.error({ err: error, userId: req.params.id }, "Credit check DB query failed");
      res.status(503).json({ error: "Database unavailable during credit verification" });
    }
  });

  return {
    app,
    pool,
    logger,
    start: async (port = options?.port ?? Number(process.env.PORT ?? 4002)) => {
      return new Promise<{ port: number; close: () => Promise<void> }>((resolveStart) => {
        const server = app.listen(port, "0.0.0.0", () => {
          const addr = server.address();
          const boundPort = typeof addr === "object" && addr ? addr.port : port;
          logger.info({ port: boundPort }, "user-service listening");
          resolveStart({
            port: boundPort,
            close: async () => {
              await new Promise<void>((res, rej) =>
                server.close((err) => (err ? rej(err) : res()))
              );
              await pool.end();
            }
          });
        });
      });
    }
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  await createUserService().start();
}
