import type { TelemetrySnapshot } from "../api";

export interface LiveLogEntry {
  service: string;
  timestamp: string;
  level: string;
  correlationId?: string;
  requestId?: string;
  experimentId?: string;
  statusCode?: number;
  msg: string;
  errorMessage?: string;
}

interface Props {
  telemetry: TelemetrySnapshot | null;
  history: TelemetrySnapshot[];
  logs: LiveLogEntry[];
}

export function LiveObservabilityScreen({ telemetry, history, logs }: Props) {
  const gatewaySeries = history.map((snap) => {
    const gw = snap.services.find((s) => s.service === "api-gateway");
    return {
      time: snap.timestamp.slice(11, 19),
      p95: gw?.p95LatencyMs ?? 0,
      err: (gw?.errorRate ?? 0) * 100
    };
  });

  const maxP95 = Math.max(100, ...gatewaySeries.map((d) => d.p95));

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Live Telemetry Stream (API Gateway p95 Latency & Error Rate)
            </h2>
            <p className="text-xs text-slate-400">
              Real-time SSE snapshots from /api/stream (last {gatewaySeries.length} samples)
            </p>
          </div>
          <span className="font-mono text-xs text-cyan-300">
            {telemetry?.timestamp ? telemetry.timestamp.slice(11, 19) : "Connecting..."}
          </span>
        </div>

        <div className="mt-4 h-44 w-full rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          {gatewaySeries.length < 2 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-500">
              Collecting live SSE samples...
            </div>
          ) : (
            <svg viewBox="0 0 600 120" className="h-full w-full" preserveAspectRatio="none">
              <polyline
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2.5"
                points={gatewaySeries
                  .map((pt, idx) => {
                    const x = (idx / Math.max(1, gatewaySeries.length - 1)) * 590 + 5;
                    const y = 110 - (pt.p95 / maxP95) * 95;
                    return `${x},${y}`;
                  })
                  .join(" ")}
              />
              <polyline
                fill="none"
                stroke="#f43f5e"
                strokeWidth="2"
                points={gatewaySeries
                  .map((pt, idx) => {
                    const x = (idx / Math.max(1, gatewaySeries.length - 1)) * 590 + 5;
                    const y = 110 - (Math.min(100, pt.err) / 100) * 95;
                    return `${x},${y}`;
                  })
                  .join(" ")}
              />
            </svg>
          )}
        </div>
        <div className="mt-2 flex gap-4 font-mono text-xs text-slate-400">
          <span className="text-cyan-300">── p95 Latency (peak {maxP95.toFixed(0)}ms)</span>
          <span className="text-rose-400">── Error Rate (%)</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
          <h3 className="text-base font-semibold text-slate-100">Service Metrics</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2">Service</th>
                  <th>Status</th>
                  <th>Reqs</th>
                  <th>Err%</th>
                  <th>p50</th>
                  <th>p95</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {(telemetry?.services ?? []).map((svc) => (
                  <tr key={svc.service}>
                    <td className="py-2 text-slate-200">{svc.service}</td>
                    <td className={svc.ready ? "text-emerald-300" : "text-rose-400"}>
                      {svc.ready ? "READY" : "DOWN"}
                    </td>
                    <td>{svc.requestCount}</td>
                    <td>{(svc.errorRate * 100).toFixed(1)}%</td>
                    <td>{svc.p50LatencyMs}ms</td>
                    <td>{svc.p95LatencyMs}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
          <h3 className="text-base font-semibold text-slate-100">
            Container Resource Utilisation (Docker Caps: 256MB / 0.5 CPU)
          </h3>
          <div className="mt-3 space-y-3">
            {(telemetry?.resources ?? []).length === 0 ? (
              <div className="text-xs text-slate-500">No container stats available yet.</div>
            ) : (
              (telemetry?.resources ?? []).map((res) => (
                <div key={res.container} className="space-y-1 text-xs">
                  <div className="flex justify-between font-mono">
                    <span className="text-slate-200">{res.service}</span>
                    <span className="text-slate-400">
                      CPU {res.cpuPercent}% · MEM {res.memoryUsageMb}/{res.memoryLimitMb}MB (
                      {res.memoryPercent}%)
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full bg-cyan-500"
                      style={{ width: `${Math.min(100, res.memoryPercent)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-100">
            Live Event & Correlated Container Log Stream
          </h3>
          <span className="font-mono text-xs text-slate-400">{logs.length} recent entries</span>
        </div>
        <div className="mt-3 max-h-64 space-y-1.5 overflow-auto font-mono text-xs">
          {logs.length === 0 ? (
            <div className="text-slate-500">
              No recent structured container logs available (start Docker demo stack to stream).
            </div>
          ) : (
            logs.map((entry, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center gap-2 rounded border border-slate-800/80 bg-slate-950/60 px-3 py-1.5"
              >
                <span className="text-slate-500">{entry.timestamp.slice(11, 19)}</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-cyan-300">
                  {entry.service}
                </span>
                <span
                  className={
                    entry.level === "error"
                      ? "text-rose-400"
                      : entry.level === "warn"
                        ? "text-amber-300"
                        : "text-emerald-300"
                  }
                >
                  {entry.level}
                </span>
                {entry.statusCode !== undefined && (
                  <span className="text-slate-300">HTTP {entry.statusCode}</span>
                )}
                {entry.correlationId && (
                  <span className="text-slate-500">corr={entry.correlationId.slice(0, 8)}</span>
                )}
                <span className="text-slate-200">{entry.msg}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
