import type { Data } from "../api";
import { ms } from "../derive";

export function Live({ d }: { d: Data }) {
  const { telemetry, history, logs } = d;
  const series = history.map((snap) => snap.services.find((s) => s.service === "api-gateway"));
  const peak = Math.max(100, ...series.map((s) => s?.p95LatencyMs ?? 0));
  const line = (value: (s: (typeof series)[number]) => number) =>
    series
      .map((s, i) => `${(i / Math.max(1, series.length - 1)) * 590 + 5},${110 - value(s) * 95}`)
      .join(" ");
  const reporting = telemetry?.services.some((s) => s.healthy);

  return (
    <>
      <h1 className="title">
        {reporting
          ? `${telemetry!.services.filter((s) => s.healthy).length} of ${telemetry!.services.length} services are reporting.`
          : "No service is reporting. The demo services aren't running here."}
      </h1>

      {reporting && (
        <section>
          <h2>Gateway latency and errors</h2>
          {series.length < 2 ? (
            <p>Waiting for two samples from the live stream.</p>
          ) : (
            <>
              <svg
                viewBox="0 0 600 120"
                preserveAspectRatio="none"
                className="chart"
                role="img"
                aria-label="Gateway p95 latency and error rate"
              >
                <polyline
                  fill="none"
                  stroke="var(--bone)"
                  strokeWidth="2.5"
                  points={line((s) => (s?.p95LatencyMs ?? 0) / peak)}
                />
                <polyline
                  fill="none"
                  stroke="var(--fault-light)"
                  strokeWidth="2"
                  points={line((s) => Math.min(1, s?.errorRate ?? 0))}
                />
              </svg>
              <p>Bone line: p95 latency, peak {ms(peak)}. Red line: error rate, from 0% to 100%.</p>
            </>
          )}
        </section>
      )}

      <section className="pair">
        <div>
          <h2>Services</h2>
          <ul className="plain">
            {(telemetry?.services ?? []).map((s) => (
              <li key={s.service}>
                {s.service}: {s.ready ? "ready" : "not ready"}, {s.requestCount} requests,{" "}
                {(s.errorRate * 100).toFixed(1)}% errors, p95 {ms(s.p95LatencyMs)}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2>Containers</h2>
          {telemetry?.resources.length ? (
            <ul className="plain">
              {telemetry.resources.map((r) => (
                <li key={r.container}>
                  {r.service}: CPU {r.cpuPercent}%, memory {r.memoryUsageMb} of {r.memoryLimitMb} MB
                  <progress value={r.memoryPercent} max={100} />
                </li>
              ))}
            </ul>
          ) : (
            <p>No container stats. Docker isn't reporting any.</p>
          )}
        </div>
      </section>

      <section>
        <h2>Logs</h2>
        {logs.length ? (
          <pre className="log">
            {logs
              .map(
                (l) =>
                  `${l.timestamp.slice(11, 19)} ${l.service} ${l.level}${l.statusCode ? ` ${l.statusCode}` : ""} ${l.msg}`
              )
              .join("\n")}
          </pre>
        ) : (
          <p>No container logs. They appear when the demo services run in Docker.</p>
        )}
      </section>
    </>
  );
}
