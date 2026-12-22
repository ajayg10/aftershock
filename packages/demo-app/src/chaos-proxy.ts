import { randomInt, randomUUID } from "node:crypto";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse
} from "node:http";
import { createConnection, createServer as createTcpServer, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import express, { type Request, type Response } from "express";
import { createLogger } from "@aftershock/shared";

export type ProxyTarget = "user-service" | "order-service" | "postgres";
export type ProxyFaultKind = "latency" | "error" | "unavailable";

export interface ChaosFaultRule {
  readonly id: string;
  readonly target: ProxyTarget;
  readonly kind: ProxyFaultKind;
  readonly latencyMs?: number;
  readonly errorRate?: number;
  readonly statusCode?: number;
  readonly expiresAtMs: number;
  readonly createdAt: string;
}

export interface ChaosProxyOptions {
  readonly controlToken?: string;
  readonly controlPort?: number;
  readonly userProxyPort?: number;
  readonly orderProxyPort?: number;
  readonly pgProxyPort?: number;
  readonly userTargetHost?: string;
  readonly userTargetPort?: number;
  readonly orderTargetHost?: string;
  readonly orderTargetPort?: number;
  readonly pgTargetHost?: string;
  readonly pgTargetPort?: number;
}

export function createChaosProxy(options: ChaosProxyOptions = {}) {
  const logger = createLogger("chaos-proxy", process.env.LOG_LEVEL ?? "info");
  const controlToken =
    options.controlToken ?? process.env.CHAOS_CONTROL_TOKEN ?? "local-dev-chaos-token";

  const userHost = options.userTargetHost ?? process.env.USER_TARGET_HOST ?? "user-service";
  const userPort = options.userTargetPort ?? Number(process.env.USER_TARGET_PORT ?? 4002);
  const orderHost = options.orderTargetHost ?? process.env.ORDER_TARGET_HOST ?? "order-service";
  const orderPort = options.orderTargetPort ?? Number(process.env.ORDER_TARGET_PORT ?? 4003);
  const pgHost = options.pgTargetHost ?? process.env.PG_TARGET_HOST ?? "postgres";
  const pgPort = options.pgTargetPort ?? Number(process.env.PG_TARGET_PORT ?? 5432);

  const rules = new Map<string, ChaosFaultRule>();
  /** How many requests/connections each live rule really faulted; lets callers prove injection. */
  const injectedCounts = new Map<string, number>();
  const activePgSockets = new Set<Socket>();

  function recordInjection(rule: ChaosFaultRule): void {
    injectedCounts.set(rule.id, (injectedCounts.get(rule.id) ?? 0) + 1);
  }

  function pruneExpired(): ChaosFaultRule[] {
    const now = Date.now();
    for (const [id, rule] of rules) {
      if (rule.expiresAtMs <= now) {
        rules.delete(id);
        injectedCounts.delete(id);
      }
    }
    return [...rules.values()];
  }

  function activeRulesFor(target: ProxyTarget): ChaosFaultRule[] {
    return pruneExpired().filter((r) => r.target === target);
  }

  const controlApp = express();
  controlApp.disable("x-powered-by");
  controlApp.use(express.json({ limit: "256kb" }));

  controlApp.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({
      status: "ok",
      service: "chaos-proxy",
      activeRules: pruneExpired().length,
      timestamp: new Date().toISOString()
    });
  });

  function requireControlAuth(req: Request, res: Response, next: () => void): void {
    const supplied = req.header("x-chaos-token");
    if (!supplied || supplied !== controlToken) {
      res.status(401).json({ error: "Unauthorized chaos-proxy control request" });
      return;
    }
    next();
  }

  controlApp.get("/_chaos/rules", requireControlAuth, (_req: Request, res: Response) => {
    res.status(200).json({
      rules: pruneExpired().map((rule) => ({
        ...rule,
        injectedCount: injectedCounts.get(rule.id) ?? 0
      }))
    });
  });

  controlApp.post("/_chaos/rules", requireControlAuth, (req: Request, res: Response) => {
    const body = req.body as {
      target?: ProxyTarget;
      kind?: ProxyFaultKind;
      latencyMs?: number;
      errorRate?: number;
      statusCode?: number;
      durationMs?: number;
    };

    if (!body.target || !["user-service", "order-service", "postgres"].includes(body.target)) {
      res.status(400).json({ error: "Invalid target" });
      return;
    }
    if (!body.kind || !["latency", "error", "unavailable"].includes(body.kind)) {
      res.status(400).json({ error: "Invalid fault kind" });
      return;
    }
    const durationMs = Math.min(120_000, Math.max(500, Number(body.durationMs ?? 15_000)));
    const rule: ChaosFaultRule = {
      id: `rule-${randomUUID().slice(0, 8)}`,
      target: body.target,
      kind: body.kind,
      ...(body.latencyMs !== undefined
        ? { latencyMs: Math.min(10_000, Math.max(0, body.latencyMs)) }
        : {}),
      ...(body.errorRate !== undefined
        ? { errorRate: Math.min(1, Math.max(0, body.errorRate)) }
        : {}),
      ...(body.statusCode !== undefined ? { statusCode: body.statusCode } : {}),
      expiresAtMs: Date.now() + durationMs,
      createdAt: new Date().toISOString()
    };
    rules.set(rule.id, rule);
    if (rule.target === "postgres" && rule.kind === "unavailable") {
      for (const sock of activePgSockets) {
        sock.destroy();
      }
      activePgSockets.clear();
    }
    logger.warn({ rule }, "Chaos rule injected");
    res.status(201).json({ rule });
  });

  controlApp.delete("/_chaos/rules/:id", requireControlAuth, (req: Request, res: Response) => {
    const existed = rules.delete(String(req.params.id ?? ""));
    injectedCounts.delete(String(req.params.id ?? ""));
    logger.info({ ruleId: req.params.id, existed }, "Chaos rule removed");
    res.status(200).json({ removed: existed, activeRules: pruneExpired().length });
  });

  controlApp.post("/_chaos/reset", requireControlAuth, (_req: Request, res: Response) => {
    const cleared = rules.size;
    rules.clear();
    injectedCounts.clear();
    logger.info({ cleared }, "All chaos-proxy fault rules reset");
    res.status(200).json({ reset: true, cleared });
  });

  const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

  function sanitizePathToken(raw: string): string {
    let clean = "";
    for (const ch of raw) {
      const idx = ID_ALPHABET.indexOf(ch);
      if (idx !== -1) {
        clean += ID_ALPHABET.charAt(idx);
      }
    }
    return clean;
  }

  function buildSafeProxyPath(rawUrl: string | undefined): string {
    const [pathname = "/", search = ""] = (rawUrl ?? "/").split("?");
    if (pathname === "/health") return "/health";
    if (pathname === "/ready") return "/ready";
    if (pathname === "/metrics") return "/metrics";
    if (pathname === "/metrics/reset") return "/metrics/reset";
    if (pathname === "/users") return "/users";
    if (pathname === "/orders") {
      const uidMatch = /^userId=([A-Za-z0-9_-]{1,64})$/.exec(search);
      return uidMatch ? `/orders?userId=${sanitizePathToken(uidMatch[1] ?? "")}` : "/orders";
    }
    const verifyMatch = /^\/users\/([A-Za-z0-9_-]{1,64})\/verify-credit$/.exec(pathname);
    if (verifyMatch) return `/users/${sanitizePathToken(verifyMatch[1] ?? "")}/verify-credit`;
    const userMatch = /^\/users\/([A-Za-z0-9_-]{1,64})$/.exec(pathname);
    if (userMatch) return `/users/${sanitizePathToken(userMatch[1] ?? "")}`;
    const orderMatch = /^\/orders\/([A-Za-z0-9_-]{1,64})$/.exec(pathname);
    if (orderMatch) return `/orders/${sanitizePathToken(orderMatch[1] ?? "")}`;
    return "/health";
  }

  function createHttpForwarder(target: ProxyTarget, host: string, port: number) {
    return createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const active = activeRulesFor(target);
      const safePath = buildSafeProxyPath(req.url);
      const isControlProbe = safePath === "/health" || safePath === "/metrics";

      if (!isControlProbe) {
        for (const rule of active) {
          if (rule.kind === "unavailable") {
            recordInjection(rule);
            res.writeHead(503, { "content-type": "application/json" });
            res.end(
              JSON.stringify({ error: `Chaos proxy simulated unavailability for ${target}` })
            );
            return;
          }
          if (rule.kind === "latency" && (rule.latencyMs ?? 0) > 0) {
            recordInjection(rule);
            await new Promise((r) => setTimeout(r, rule.latencyMs));
          }
          if (rule.kind === "error" && randomInt(0, 10_000) / 10_000 < (rule.errorRate ?? 0.5)) {
            recordInjection(rule);
            res.writeHead(rule.statusCode ?? 503, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: `Chaos proxy injected fault on ${target}` }));
            return;
          }
        }
      }

      const safeReqHeaders: Record<string, string | string[]> = {};
      const allowedForwardHeaders = [
        "accept",
        "content-type",
        "content-length",
        "x-request-id",
        "x-correlation-id",
        "x-experiment-id",
        "user-agent"
      ] as const;
      for (const name of allowedForwardHeaders) {
        const val = req.headers[name];
        if (val !== undefined) {
          safeReqHeaders[name] = val;
        }
      }

      const upstreamReq = httpRequest(
        {
          hostname: host,
          port,
          path: safePath,
          method: req.method ?? "GET",
          headers: safeReqHeaders
        },
        (upstreamRes) => {
          const safeResHeaders: Record<string, string | string[]> = {};
          const allowedResHeaders = [
            "content-type",
            "content-length",
            "x-request-id",
            "x-correlation-id",
            "x-experiment-id"
          ] as const;
          for (const name of allowedResHeaders) {
            const val = upstreamRes.headers[name];
            if (val !== undefined) {
              safeResHeaders[name] = val;
            }
          }
          res.writeHead(upstreamRes.statusCode ?? 502, safeResHeaders);
          upstreamRes.pipe(res);
        }
      );

      upstreamReq.on("error", (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { "content-type": "application/json" });
        }
        res.end(JSON.stringify({ error: `Upstream proxy error: ${err.message}` }));
      });

      req.pipe(upstreamReq);
    });
  }

  const userProxy = createHttpForwarder("user-service", userHost, userPort);
  const orderProxy = createHttpForwarder("order-service", orderHost, orderPort);

  const pgProxy = createTcpServer((clientSocket) => {
    const active = activeRulesFor("postgres");
    const unavailable = active.filter((r) => r.kind === "unavailable");
    if (unavailable.length > 0) {
      unavailable.forEach(recordInjection);
      clientSocket.destroy();
      return;
    }

    activePgSockets.add(clientSocket);
    const upstream = createConnection({ host: pgHost, port: pgPort });
    activePgSockets.add(upstream);

    const delayMs = active
      .filter((r) => r.kind === "latency")
      .reduce((max, r) => Math.max(max, r.latencyMs ?? 0), 0);

    if (delayMs > 0) {
      active.filter((r) => r.kind === "latency" && (r.latencyMs ?? 0) > 0).forEach(recordInjection);
      clientSocket.on("data", (chunk) => {
        setTimeout(() => {
          if (!upstream.destroyed) upstream.write(chunk);
        }, delayMs);
      });
      upstream.on("data", (chunk) => {
        setTimeout(() => {
          if (!clientSocket.destroyed) clientSocket.write(chunk);
        }, delayMs);
      });
    } else {
      clientSocket.pipe(upstream);
      upstream.pipe(clientSocket);
    }

    const cleanup = () => {
      activePgSockets.delete(clientSocket);
      activePgSockets.delete(upstream);
      clientSocket.destroy();
      upstream.destroy();
    };
    clientSocket.on("error", cleanup);
    upstream.on("error", cleanup);
    clientSocket.on("close", cleanup);
    upstream.on("close", cleanup);
  });

  return {
    start: async () => {
      const cPort = options.controlPort ?? Number(process.env.CONTROL_PORT ?? 4000);
      const uPort = options.userProxyPort ?? Number(process.env.USER_PROXY_PORT ?? 4012);
      const oPort = options.orderProxyPort ?? Number(process.env.ORDER_PROXY_PORT ?? 4013);
      const pPort = options.pgProxyPort ?? Number(process.env.PG_PROXY_PORT ?? 5433);

      const listen = (
        srv: { listen: (p: number, h: string, cb: () => void) => unknown },
        port: number
      ) => new Promise<void>((res) => srv.listen(port, "0.0.0.0", res));

      const controlServer = controlApp.listen(cPort, "0.0.0.0");
      await Promise.all([
        listen(userProxy, uPort),
        listen(orderProxy, oPort),
        listen(pgProxy, pPort)
      ]);
      logger.info({ cPort, uPort, oPort, pPort }, "chaos-proxy active");

      return {
        close: async () => {
          rules.clear();
          for (const sock of activePgSockets) sock.destroy();
          await Promise.all([
            new Promise<void>((r) => controlServer.close(() => r())),
            new Promise<void>((r) => userProxy.close(() => r())),
            new Promise<void>((r) => orderProxy.close(() => r())),
            new Promise<void>((r) => pgProxy.close(() => r()))
          ]);
        }
      };
    }
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  await createChaosProxy().start();
}
