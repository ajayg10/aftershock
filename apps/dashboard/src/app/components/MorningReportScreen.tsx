import type { MissionDetails, MissionSummary } from "../api";

interface Props {
  selectedMission: MissionSummary | undefined;
  missionDetails: MissionDetails | null;
}

function downloadBlob(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function MorningReportScreen({ selectedMission, missionDetails }: Props) {
  const report = selectedMission?.morningReport;
  const md = missionDetails?.morningReportMarkdown;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Autonomous Morning Report</h2>
            <p className="mt-1 text-xs text-slate-400">
              Generated from real persisted checkpoints, observations, Tirion diffs, and
              verification results
            </p>
          </div>
          {(report || md) && (
            <div className="flex gap-2">
              {md && (
                <button
                  onClick={() =>
                    downloadBlob(
                      `${selectedMission?.missionId ?? "morning"}-report.md`,
                      md,
                      "text/markdown"
                    )
                  }
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  Download .md
                </button>
              )}
              {report && (
                <button
                  onClick={() =>
                    downloadBlob(
                      `${selectedMission?.missionId ?? "morning"}-report.json`,
                      JSON.stringify(report, null, 2),
                      "application/json"
                    )
                  }
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  Download .json
                </button>
              )}
            </div>
          )}
        </div>

        {!report && !md ? (
          <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
            No Morning Report generated for the selected mission yet.
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {report && (
              <>
                <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
                    Executive Summary
                  </div>
                  <p className="mt-1.5 text-sm text-slate-200">{report.executiveSummary}</p>
                  <div className="mt-2 font-mono text-xs text-slate-400">
                    Generated: {report.generatedAt} · Experiments: {report.experimentsExecuted}
                  </div>
                </div>

                {report.unresolvedRisks.length > 0 && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                      Unresolved Risks
                    </div>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-amber-100">
                      {report.unresolvedRisks.map((risk, idx) => (
                        <li key={idx}>{risk}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {md && (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Markdown Report Artifact (MORNING_REPORT.md)
                </div>
                <pre className="mt-2 max-h-96 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-slate-300">
                  {md}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
