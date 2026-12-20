import type { ExperimentRecord, TelemetrySnapshot } from "../api";

interface Props {
  telemetry: TelemetrySnapshot | null;
  activeExperiment: ExperimentRecord | undefined;
}

export function ServiceTopologyScreen({ telemetry, activeExperiment }: Props) {
  const byName = new Map((telemetry?.services ?? []).map((s) => [s.service, s]));
  const resourcesByName = new Map((telemetry?.resources ?? []).map((r) => [r.service, r]));

  type NodeId = "api-gateway" | "user-service" | "order-service" | "postgres";

  const activeTarget = activeExperiment?.plan.targetService;

  const nodeCard = (id: NodeId, label: string, port: string, role: string) => {
    const svc = byName.get(id);
    const res = resourcesByName.get(id);
    const isTarget = activeTarget === id;
    const isHealthy = id === "postgres" ? true : Boolean(svc?.healthy && svc?.ready);
    const hasErrors = (svc?.errorRate ?? 0) > 0 || (svc?.dependencyErrors ?? 0) > 0;

    return (
      <div
        key={id}
        className={`rounded-xl border p-4 transition-all ${
          isTarget
            ? "border-rose-500 bg-rose-500/10 shadow-[0_0_24px_rgba(244,63,94,0.2)]"
            : !isHealthy && svc
              ? "border-amber-500/60 bg-amber-500/10"
              : hasErrors
                ? "border-amber-500/40 bg-amber-500/5"
                : "border-slate-800 bg-[#0d131f]"
        }`}
      >
        <div className="flex items-center justify-between">
          <div className="font-semibold text-slate-100">{label}</div>
          <span className="font-mono text-xs text-slate-400">{port}</span>
        </div>
        <div className="mt-0.5 text-xs text-slate-400">{role}</div>

        <div className="mt-3 flex flex-wrap gap-2 font-mono text-[11px]">
          <span
            className={`rounded px-2 py-0.5 ${
              svc
                ? isHealthy
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-rose-500/20 text-rose-300"
                : "bg-slate-800 text-slate-300"
            }`}
          >
            {svc ? (isHealthy ? "READY" : "DEGRADED") : res ? "CONTAINER UP" : "OFFLINE"}
          </span>
          {svc && (
            <>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                err {(svc.errorRate * 100).toFixed(1)}%
              </span>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                p95 {svc.p95LatencyMs}ms
              </span>
            </>
          )}
          {res && (
            <span className="rounded bg-slate-800 px-2 py-0.5 text-cyan-300">
              CPU {res.cpuPercent}% · {res.memoryUsageMb}MB
            </span>
          )}
        </div>
        {isTarget && activeExperiment && (
          <div className="mt-2 rounded bg-rose-500/20 px-2 py-1 font-mono text-[11px] text-rose-200">
            ACTIVE FAULT: {activeExperiment.plan.failureType}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-6">
        <h2 className="text-lg font-semibold text-slate-100">Isolated Docker Service Topology</h2>
        <p className="mt-1 text-xs text-slate-400">
          All inter-service HTTP and PostgreSQL calls route through the in-network Chaos Proxy
          (:4000)
        </p>

        <div className="mt-6 grid grid-cols-1 items-center gap-4 lg:grid-cols-3">
          <div>{nodeCard("api-gateway", "API Gateway", ":4001", "Ingress & Routing")}</div>

          <div className="space-y-4">
            <div className="rounded-lg border border-dashed border-cyan-500/40 bg-cyan-500/5 p-3 text-center">
              <div className="font-mono text-xs font-semibold text-cyan-300">
                CHAOS PROXY (:4000)
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400">
                HTTP :4012/:4013 · PG TCP :5433
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4">
              {nodeCard("user-service", "User Service", ":4002", "Profiles & Credit Check")}
              {nodeCard("order-service", "Order Service", ":4003", "Order Orchestration")}
            </div>
          </div>

          <div>{nodeCard("postgres", "PostgreSQL 16", ":5432", "Synthetic State Store")}</div>
        </div>

        <div className="mt-6 rounded-lg border border-slate-800 bg-slate-900/50 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Dependency & Failure Propagation Paths
          </div>
          <div className="mt-2 grid grid-cols-1 gap-2 font-mono text-xs text-slate-300 md:grid-cols-2">
            <div>api-gateway → chaos-proxy:4012 → user-service → chaos-proxy:5433 → postgres</div>
            <div>
              api-gateway → chaos-proxy:4013 → order-service → chaos-proxy:4012 → user-service
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
