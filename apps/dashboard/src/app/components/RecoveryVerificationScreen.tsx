import type { MissionDetails, SonarStatusResponse } from "../api";

interface Props {
  missionDetails: MissionDetails | null;
  sonarStatus: SonarStatusResponse | null;
}

export function RecoveryVerificationScreen({ missionDetails, sonarStatus }: Props) {
  const tasks = missionDetails?.tasks ?? [];
  const verifications = missionDetails?.verifications ?? [];

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              SonarQube Cloud Quality Gate & Code Health
            </h2>
            <p className="text-xs text-slate-400">
              Project: {sonarStatus?.projectKey ?? "ajayg10_aftershock"} · Branch:{" "}
              {sonarStatus?.branch ?? "main"}
            </p>
          </div>
          <span
            className={`rounded-lg px-3 py-1 font-mono text-xs font-semibold ${
              sonarStatus?.status === "OK"
                ? "bg-emerald-500/20 text-emerald-300"
                : sonarStatus?.configured
                  ? "bg-rose-500/20 text-rose-300"
                  : "bg-amber-500/20 text-amber-300"
            }`}
          >
            {sonarStatus?.configured ? `QUALITY GATE: ${sonarStatus.status}` : "SONAR TOKEN NEEDED"}
          </span>
        </div>

        {sonarStatus?.configured && !sonarStatus.error && (
          <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
            <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
              <div className="text-slate-400">Open Issues</div>
              <div className="mt-1 text-lg font-semibold">{sonarStatus.openIssuesCount ?? 0}</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
              <div className="text-slate-400">Bugs</div>
              <div className="mt-1 text-lg font-semibold">{sonarStatus.bugsCount ?? 0}</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
              <div className="text-slate-400">Vulnerabilities</div>
              <div className="mt-1 text-lg font-semibold">
                {sonarStatus.vulnerabilitiesCount ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
              <div className="text-slate-400">Code Smells</div>
              <div className="mt-1 text-lg font-semibold">{sonarStatus.codeSmellsCount ?? 0}</div>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
        <h2 className="text-lg font-semibold text-slate-100">
          Before-vs-After Verification & Tirion Patches
        </h2>

        {verifications.length === 0 && tasks.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
            No Tirion recovery tasks or before-vs-after verifications recorded for this mission yet.
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {verifications.map((v) => (
              <div
                key={v.taskId}
                className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs"
              >
                <div className="flex items-center justify-between font-mono">
                  <span className="text-cyan-300">{v.taskId}</span>
                  <span
                    className={`rounded px-2 py-0.5 ${
                      v.verified
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-rose-500/20 text-rose-300"
                    }`}
                  >
                    {v.verified ? "VERIFIED" : "REJECTED"}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 font-mono sm:grid-cols-4">
                  <div>
                    Error Rate: {(v.beforeErrorRate * 100).toFixed(1)}% →{" "}
                    {(v.afterErrorRate * 100).toFixed(1)}%
                  </div>
                  <div>
                    p95 Latency: {v.beforeP95LatencyMs}ms → {v.afterP95LatencyMs}ms
                  </div>
                  <div>
                    Failed Reqs: {v.beforeFailedRequests} → {v.afterFailedRequests}
                  </div>
                  <div>
                    Tests: {v.testsPassed ? "PASS" : "FAIL"} · Sonar: {v.sonarStatus}
                  </div>
                </div>
                {v.rejectionReasons.length > 0 && (
                  <div className="mt-2 text-rose-300">
                    Rejection reasons: {v.rejectionReasons.join("; ")}
                  </div>
                )}
              </div>
            ))}

            {tasks.map((t) => (
              <div
                key={t.taskId}
                className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs"
              >
                <div className="flex items-center justify-between font-mono">
                  <span className="text-slate-200">Tirion Task: {t.taskId}</span>
                  <span className={t.succeeded ? "text-emerald-300" : "text-amber-300"}>
                    exit {t.exitCode ?? "N/A"}
                  </span>
                </div>
                {t.filesChanged && t.filesChanged.length > 0 && (
                  <div className="mt-1 font-mono text-slate-400">
                    Files: {t.filesChanged.join(", ")}
                  </div>
                )}
                {t.gitDiff && (
                  <pre className="mt-2 max-h-48 overflow-auto rounded bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
                    {t.gitDiff}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
