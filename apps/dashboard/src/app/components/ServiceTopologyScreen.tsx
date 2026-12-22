import { useState } from "react";
import type {
  ExperimentRecord,
  FaultVectorCell,
  ResilienceReport,
  TelemetrySnapshot
} from "../api";

interface Props {
  telemetry: TelemetrySnapshot | null;
  activeExperiment: ExperimentRecord | undefined;
  resilience: ResilienceReport | null;
}

const MATRIX_ROWS: Array<FaultVectorCell["service"]> = [
  "api-gateway",
  "user-service",
  "order-service",
  "postgres"
];

const MATRIX_COLS: Array<{ id: FaultVectorCell["failureType"]; label: string }> = [
  { id: "db-unavailable", label: "DB Down" },
  { id: "api-latency", label: "Latency" },
  { id: "network-jitter", label: "Net Jitter" },
  { id: "service-restart", label: "Restart" },
  { id: "resource-pressure", label: "CPU/Mem" },
  { id: "sequential-chain", label: "Seq Chain" }
];

function cellClasses(status: FaultVectorCell["status"]): string {
  switch (status) {
    case "VERIFIED_RESILIENT":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:border-emerald-400";
    case "INCIDENT_DETECTED":
      return "border-rose-500/50 bg-rose-500/15 text-rose-200 hover:border-rose-400";
    case "ROLLED_BACK":
      return "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:border-amber-400";
    default:
      return "border-slate-800 bg-slate-900/40 text-slate-500 hover:border-slate-700";
  }
}

export function ServiceTopologyScreen({ telemetry, activeExperiment, resilience }: Props) {
  const [selectedCell, setSelectedCell] = useState<FaultVectorCell | null>(null);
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

      {resilience && (
        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-100">Fault Coverage Matrix</h2>
              <p className="text-xs text-slate-400">
                Tested {resilience.scorecard.testedVectors}/{resilience.scorecard.totalVectors}{" "}
                attack vectors across all 4 services & 6 fault categories (click any cell to inspect
                evidence)
              </p>
            </div>
            <span className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 font-mono text-xs text-cyan-300">
              SCORE {resilience.scorecard.overallScore}/100 · GRADE {resilience.scorecard.grade}
            </span>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-separate border-spacing-2 text-left font-mono text-xs">
              <thead>
                <tr className="text-slate-400">
                  <th className="py-1 pr-2">Service</th>
                  {MATRIX_COLS.map((c) => (
                    <th key={c.id} className="px-2 py-1 text-center">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MATRIX_ROWS.map((svc) => (
                  <tr key={svc}>
                    <td className="pr-3 font-semibold text-slate-200">{svc}</td>
                    {MATRIX_COLS.map((col) => {
                      const cell = resilience.matrix.find(
                        (m) => m.service === svc && m.failureType === col.id
                      );
                      if (!cell) return null;
                      return (
                        <td key={col.id}>
                          <button
                            onClick={() => setSelectedCell(cell)}
                            className={`w-full rounded-lg border px-2 py-2 text-center transition ${cellClasses(cell.status)}`}
                          >
                            <div className="text-[10px] font-semibold">
                              {cell.status === "VERIFIED_RESILIENT"
                                ? "RESILIENT"
                                : cell.status === "INCIDENT_DETECTED"
                                  ? "INCIDENT"
                                  : cell.status === "ROLLED_BACK"
                                    ? "ROLLED BACK"
                                    : cell.status === "NOT_APPLICABLE"
                                      ? "—"
                                      : "UNTESTED"}
                            </div>
                            <div className="mt-0.5 text-[10px] opacity-80">
                              {cell.experimentCount > 0 ? `${cell.experimentCount} runs` : "—"}
                            </div>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedCell && (
            <div className="mt-4 rounded-lg border border-slate-700 bg-slate-900/70 p-4 font-mono text-xs text-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-cyan-300">
                  {selectedCell.service} × {selectedCell.failureType} ({selectedCell.status})
                </span>
                <span className="text-slate-400">
                  Latest: {selectedCell.latestExperimentId ?? "none"}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>Runs: {selectedCell.experimentCount}</div>
                <div>
                  Avg Error:{" "}
                  {selectedCell.avgErrorRate !== null
                    ? `${(selectedCell.avgErrorRate * 100).toFixed(1)}%`
                    : "N/A"}
                </div>
                <div>Max p95: {selectedCell.maxP95LatencyMs ?? "N/A"}ms</div>
                <div>Avg Recovery: {selectedCell.avgRecoveryTimeMs ?? "N/A"}ms</div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
