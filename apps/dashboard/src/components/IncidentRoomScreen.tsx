import type { MissionDetails } from "../api";

interface Props {
  missionDetails: MissionDetails | null;
}

export function IncidentRoomScreen({ missionDetails }: Props) {
  const incidents = missionDetails?.incidents ?? [];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
        <h2 className="text-lg font-semibold text-slate-100">
          Incident Room & Root-Cause Analysis
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Confirmed evidence-backed findings separated from hypotheses by Omega Incident Commander
        </p>

        {incidents.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
            No incidents recorded for the selected mission yet. Run an experiment or mission cycle
            to generate root-cause diagnostics.
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {incidents.map((inc) => (
              <div
                key={inc.incidentId}
                className="rounded-xl border border-slate-800 bg-slate-900/50 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-sm font-semibold text-cyan-300">
                    {inc.incidentId} · Exp {inc.experimentId}
                  </div>
                  <div className="flex gap-2 font-mono text-xs">
                    <span
                      className={`rounded px-2 py-0.5 uppercase ${
                        inc.severity === "critical" || inc.severity === "high"
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      {inc.severity}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                      Confidence {(inc.confidence * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>

                {inc.comparison && (
                  <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-200">
                    {inc.comparison.answers.whatFailed}
                  </div>
                )}

                <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                      Confirmed Findings
                    </div>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-300">
                      {inc.confirmedFindings.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                      Hypotheses & Recovery Recommendation
                    </div>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-300">
                      {inc.hypotheses.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
