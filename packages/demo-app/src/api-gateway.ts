import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { Request, Response } from "express";
import { createServiceApp, fetchWithCorrelation, type RequestWithContext } from "./service-kit.js";

export function createApiGateway(options?: {
  userServiceUrl?: string;
  orderServiceUrl?: string;
  port?: number;
}) {
  const userServiceUrl = (
    options?.userServiceUrl ??
    process.env.USER_SERVICE_URL ??
    "http://127.0.0.1:4002"
  ).replace(/\/$/, "");
  const orderServiceUrl = (
    options?.orderServiceUrl ??
    process.env.ORDER_SERVICE_URL ??
    "http://127.0.0.1:4003"
  ).replace(/\/$/, "");

  const { app, logger, metrics } = createServiceApp("api-gateway", async () => {
    const [u, o] = await Promise.allSettled([
      fetch(`${userServiceUrl}/ready`, { signal: AbortSignal.timeout(1500) }),
      fetch(`${orderServiceUrl}/ready`, { signal: AbortSignal.timeout(1500) })
    ]);
    const userReady = u.status === "fulfilled" && u.value.ok;
    const orderReady = o.status === "fulfilled" && o.value.ok;
    return {
      ready: userReady && orderReady,
      details: { userService: userReady, orderService: orderReady }
    };
  });

  async function forwardJson(
    req: RequestWithContext,
    res: Response,
    targetUrl: string,
    init?: RequestInit & { timeoutMs?: number }
  ): Promise<void> {
    try {
      const upstream = await fetchWithCorrelation(targetUrl, req.correlation, {
        timeoutMs: 2000,
        ...init
      });
      const text = await upstream.text();
      if (upstream.status >= 500) {
        metrics.recordDependencyError();
      }
      res.status(upstream.status);
      try {
        res.json(JSON.parse(text));
      } catch {
        res.send(text);
      }
    } catch (error) {
      metrics.recordDependencyError();
      req.log.error({ err: error, targetUrl }, "Gateway upstream request failed");
      res.status(504).json({
        error: "Gateway upstream timeout or connection error",
        targetUrl,
        correlationId: req.correlation.correlationId
      });
    }
  }

  app.get("/api/users", (req: Request, res: Response) => {
    void forwardJson(req as RequestWithContext, res, `${userServiceUrl}/users`);
  });

  app.get("/api/users/:id", (req: Request, res: Response) => {
    void forwardJson(
      req as RequestWithContext,
      res,
      `${userServiceUrl}/users/${encodeURIComponent(String(req.params.id ?? ""))}`
    );
  });

  app.get("/api/orders", (req: Request, res: Response) => {
    const userId =
      typeof req.query.userId === "string" ? `?userId=${encodeURIComponent(req.query.userId)}` : "";
    void forwardJson(req as RequestWithContext, res, `${orderServiceUrl}/orders${userId}`);
  });

  app.get("/api/orders/:id", (req: Request, res: Response) => {
    void forwardJson(
      req as RequestWithContext,
      res,
      `${orderServiceUrl}/orders/${encodeURIComponent(String(req.params.id ?? ""))}`
    );
  });

  app.post("/api/orders", (req: Request, res: Response) => {
    void forwardJson(req as RequestWithContext, res, `${orderServiceUrl}/orders`, {
      method: "POST",
      body: JSON.stringify(req.body)
    });
  });

  app.get("/api/summary/:userId", async (req: Request, res: Response) => {
    const r = req as RequestWithContext;
    const userId = encodeURIComponent(String(req.params.userId ?? ""));
    try {
      const [userRes, ordersRes] = await Promise.all([
        fetchWithCorrelation(`${userServiceUrl}/users/${userId}`, r.correlation, {
          timeoutMs: 2000
        }),
        fetchWithCorrelation(`${orderServiceUrl}/orders?userId=${userId}`, r.correlation, {
          timeoutMs: 2000
        })
      ]);
      if (!userRes.ok || !ordersRes.ok) {
        metrics.recordDependencyError();
        res.status(502).json({
          error: "Downstream dependency failed during summary aggregation",
          userStatus: userRes.status,
          ordersStatus: ordersRes.status
        });
        return;
      }
      const [userJson, ordersJson] = await Promise.all([userRes.json(), ordersRes.json()]);
      res.status(200).json({
        ...(userJson as Record<string, unknown>),
        ...(ordersJson as Record<string, unknown>),
        correlationId: r.correlation.correlationId
      });
    } catch (error) {
      metrics.recordDependencyError();
      r.log.error({ err: error, userId }, "Summary aggregation failed");
      res.status(504).json({ error: "Summary aggregation timed out" });
    }
  });

  return {
    app,
    logger,
    start: async (port = options?.port ?? Number(process.env.PORT ?? 4001)) => {
      return new Promise<{ port: number; close: () => Promise<void> }>((resolveStart) => {
        const server = app.listen(port, "0.0.0.0", () => {
          const addr = server.address();
          const boundPort = typeof addr === "object" && addr ? addr.port : port;
          logger.info({ port: boundPort }, "api-gateway listening");
          resolveStart({
            port: boundPort,
            close: () =>
              new Promise<void>((res, rej) => server.close((err) => (err ? rej(err) : res())))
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
  await createApiGateway().start();
}
