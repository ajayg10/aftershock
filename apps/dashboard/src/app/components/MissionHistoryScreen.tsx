import type { ExperimentRecord, MissionDetails, MissionSummary } from "../api";

interface Props {
  missions: MissionSummary[];
  selectedMissionId: string | null;
  onSelectMission: (id: string) => void;
  onResumeMission: (id: string) => void;
  omegaConfigured: boolean;
  missionDetails: MissionDetails | null;
  experiments: ExperimentRecord[];
}

export function MissionHistoryScreen({
  missions,
  selectedMissionId,
  onSelectMission,
  onResumeMission,
  omegaConfigured,
  missionDetails,
  experiments
}: Props) {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
        <h2 className="text-base font-semibold text-slate-100">Persisted Missions</h2>
        <div className="mt-3 space-y-2">
          {missions.length === 0 ? (
            <div className="text-xs text-slate-500">No persisted missions under runs/missions.</div>
          ) : (
            missions.map((m) => {
              const canResume = m.hasCheckpoint && !m.hasMorningReport;
              return (
                <div
                  key={m.missionId}
                  className={`rounded-lg border p-3 text-xs transition ${
                    selectedMissionId === m.missionId
                      ? "border-cyan-500 bg-cyan-500/10"
                      : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                  }`}
                >
                  <button onClick={() => onSelectMission(m.missionId)} className="w-full text-left">
                    <div className="font-mono font-semibold text-slate-100">{m.missionId}</div>
                    <div className="mt-1 text-slate-400">
                      Checkpoint superstep: {m.checkpoint?.checkpoint.superstep ?? "—"} · Report:{" "}
                      {m.hasMorningReport ? "Yes" : "No"}
                    </div>
                  </button>
                  {canResume && (
                    <button
                      onClick={() => onResumeMission(m.missionId)}
                      disabled={!omegaConfigured}
                      title={
                        omegaConfigured
                          ? "Resume interrupted mission from checkpoint"
                          : "Configure OMEGA_MODEL_SPEC in .env to resume"
                      }
                      className="mt-2 rounded bg-cyan-500/20 px-2.5 py-1 font-mono text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/30 disabled:opacity-40"
                    >
                      Resume From Checkpoint
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="space-y-6 lg:col-span-2">
        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
          <h3 className="text-base font-semibold text-slate-100">
            Checkpoint & Agent Execution Log
          </h3>
          <div className="mt-3 max-h-72 space-y-1.5 overflow-auto font-mono text-xs">
            {(missionDetails?.logs ?? []).length === 0 ? (
              <div className="text-slate-500">Select a mission to view execution audit logs.</div>
            ) : (
              (missionDetails?.logs ?? []).map((entry, idx) => (
                <div
                  key={idx}
                  className="rounded border border-slate-800/80 bg-slate-950/60 px-3 py-1.5 text-slate-300"
                >
                  <span className="text-slate-500">{entry.timestamp.slice(11, 19)}</span>{" "}
                  <span className="text-cyan-300">{entry.event}</span>{" "}
                  <span className="text-slate-400">
                    {JSON.stringify(
                      Object.fromEntries(
                        Object.entries(entry).filter(
                          ([k]) => k !== "timestamp" && k !== "event" && k !== "missionId"
                        )
                      )
                    )}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
          <h3 className="text-base font-semibold text-slate-100">Experiment Audit History</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2">Experiment ID</th>
                  <th>Target</th>
                  <th>Fault</th>
                  <th>State</th>
                  <th>Rollback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {experiments.map((exp) => (
                  <tr key={exp.plan.experimentId}>
                    <td className="py-2 text-cyan-300">{exp.plan.experimentId}</td>
                    <td>{exp.plan.targetService}</td>
                    <td>{exp.plan.failureType}</td>
                    <td>{exp.state}</td>
                    <td>{exp.rollbackVerified ? "Verified" : "Pending"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
