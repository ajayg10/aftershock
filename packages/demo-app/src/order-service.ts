import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { Request, Response } from "express";
import pg from "pg";
import { createServiceApp, fetchWithResilience, type RequestWithContext } from "./service-kit.js";

const { Pool } = pg;

const SKU_CATALOG_CENTS: Record<string, number> = {
  "sensor-node": 4900,
  "gateway-unit": 14900,
  "edge-relay": 2900,
  "telemetry-hub": 19900
};

export function createOrderService(options?: {
  databaseUrl?: string;
  userServiceUrl?: string;
  port?: number;
}) {
  const databaseUrl = options?.databaseUrl ?? process.env.DATABASE_URL;
  const userServiceUrl = (
    options?.userServiceUrl ??
    process.env.USER_SERVICE_URL ??
    "http://127.0.0.1:4002"
  ).replace(/\/$/, "");

  const pool = new Pool({
    ...(databaseUrl ? { connectionString: databaseUrl } : {}),
    max: 10,
    connectionTimeoutMillis: 2500,
    idleTimeoutMillis: 10_000
  });

  const { app, logger, metrics } = createServiceApp("order-service", async () => {
    let dbOk = false;
    let userOk = false;
    try {
      await pool.query("SELECT 1");
      dbOk = true;
    } catch {
      dbOk = false;
    }
    try {
      const res = await fetch(`${userServiceUrl}/health`, { signal: AbortSignal.timeout(1500) });
      userOk = res.ok;
    } catch {
      userOk = false;
    }
    return {
      ready: dbOk && userOk,
      details: { database: dbOk, userService: userOk }
    };
  });

  pool.on("error", (err) => {
    metrics.recordDependencyError();
    logger.warn({ err }, "Postgres idle pool client error");
  });

  app.get("/orders", async (req: Request, res: Response) => {
    const r = req as RequestWithContext;
    const userId = typeof req.query.userId === "string" ? req.query.userId : undefined;
    try {
      const result = userId
        ? await pool.query(
            "SELECT id, user_id, sku, quantity, total_cents, status, correlation_id, created_at FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
            [userId]
          )
        : await pool.query(
            "SELECT id, user_id, sku, quantity, total_cents, status, correlation_id, created_at FROM orders ORDER BY created_at DESC LIMIT 100"
          );
      res.status(200).json({ orders: result.rows });
    } catch (error) {
      metrics.recordDependencyError();
      r.log.error({ err: error }, "Failed to list orders from postgres");
      res.status(503).json({ error: "Database unavailable while listing orders" });
    }
  });

  app.get("/orders/:id", async (req: Request, res: Response) => {
    const r = req as RequestWithContext;
    try {
      const result = await pool.query(
        "SELECT id, user_id, sku, quantity, total_cents, status, correlation_id, created_at FROM orders WHERE id = $1",
        [req.params.id]
      );
      if (result.rows.length === 0) {
        res.status(404).json({ error: "Order not found", orderId: req.params.id });
        return;
      }
      res.status(200).json({ order: result.rows[0] });
    } catch (error) {
      metrics.recordDependencyError();
      r.log.error({ err: error, orderId: req.params.id }, "Failed to fetch order");
      res.status(503).json({ error: "Database unavailable while fetching order" });
    }
  });

  app.post("/orders", async (req: Request, res: Response) => {
    const r = req as RequestWithContext;
    const body = req.body as { userId?: string; sku?: string; quantity?: number };
    const userId = body.userId;
    const sku = body.sku;
    const quantity = Number(body.quantity ?? 0);

    if (!userId || !sku || !Number.isInteger(quantity) || quantity <= 0) {
      res.status(400).json({ error: "userId, sku, and positive integer quantity are required" });
      return;
    }

    const unitPrice = SKU_CATALOG_CENTS[sku];
    if (unitPrice === undefined) {
      res.status(400).json({ error: `Unknown SKU: ${sku}` });
      return;
    }
    const totalCents = unitPrice * quantity;

    // Downstream call to user-service. verify-credit is read-only, so it is safe to retry
    // transient 502/503/504 and network errors with bounded exponential backoff + jitter.
    let creditRes: globalThis.Response;
    try {
      creditRes = await fetchWithResilience(
        `${userServiceUrl}/users/${encodeURIComponent(userId)}/verify-credit`,
        r.correlation,
        {
          method: "POST",
          body: JSON.stringify({ amountCents: totalCents }),
          timeoutMs: 1800,
          retry: { retries: 3, baseDelayMs: 50, maxDelayMs: 400 }
        }
      );
    } catch (error) {
      metrics.recordDependencyError();
      r.log.error({ err: error, userId }, "user-service credit verification call failed");
      res
        .status(502)
        .json({ error: "Upstream user-service unreachable during credit verification" });
      return;
    }

    if (creditRes.status === 404) {
      res.status(404).json({ error: "User not found", userId });
      return;
    }
    if (!creditRes.ok) {
      metrics.recordDependencyError();
      res.status(502).json({ error: `user-service returned ${creditRes.status}` });
      return;
    }

    const creditData = (await creditRes.json()) as { approved: boolean };
    if (!creditData.approved) {
      res.status(422).json({ error: "Insufficient credit limit", userId, totalCents });
      return;
    }

    const orderId = `ord-${randomUUID().slice(0, 8)}`;
    try {
      const insert = await pool.query(
        "INSERT INTO orders (id, user_id, sku, quantity, total_cents, status, correlation_id) VALUES ($1, $2, $3, $4, $5, 'confirmed', $6) RETURNING *",
        [orderId, userId, sku, quantity, totalCents, r.correlation.correlationId]
      );
      res.status(201).json({ order: insert.rows[0] });
    } catch (error) {
      metrics.recordDependencyError();
      r.log.error({ err: error, orderId }, "Failed to insert order into postgres");
      res.status(503).json({ error: "Database unavailable while creating order" });
    }
  });

  return {
    app,
    pool,
    logger,
    start: async (port = options?.port ?? Number(process.env.PORT ?? 4003)) => {
      return new Promise<{ port: number; close: () => Promise<void> }>((resolveStart) => {
        const server = app.listen(port, "0.0.0.0", () => {
          const addr = server.address();
          const boundPort = typeof addr === "object" && addr ? addr.port : port;
          logger.info({ port: boundPort }, "order-service listening");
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
  await createOrderService().start();
}
