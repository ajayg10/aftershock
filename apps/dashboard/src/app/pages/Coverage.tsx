import { useState } from "react";
import { api, type Data, type FaultVectorCell } from "../api";
import { faults } from "../../landing/content";
import { clock, ms, pct, type Tone } from "../derive";
import { useChange } from "../ui";

const STATE: Record<string, [Tone, string]> = {
  VERIFIED_RESILIENT: ["ok", "verified"],
  ROLLED_BACK: ["held", "held, unverified"],
  INCIDENT_DETECTED: ["bad", "exposed"],
  UNTESTED: ["off", "untested"]
};
const INTENSITY: Record<string, number> = {
  "db-unavailable": 1,
  "api-latency": 600,
  "network-jitter": 0.5,
  "service-restart": 1,
  "resource-pressure": 60,
  "sequential-chain": 1
};

function Cell({ cell, on, onPick }: { cell: FaultVectorCell; on: boolean; onPick: () => void }) {
  const ref = useChange<HTMLButtonElement>(cell.status);
  if (cell.status === "NOT_APPLICABLE") {
    return (
      <span className="cell" data-tone="na" aria-label="Not applicable">
        –
      </span>
    );
  }
  const [tone, word] = STATE[cell.status]!;
  return (
    <button ref={ref} className="cell" data-tone={tone} aria-pressed={on} onClick={onPick}>
      <b>{word}</b>
      <span>
        {cell.experimentCount} run{cell.experimentCount === 1 ? "" : "s"}
      </span>
    </button>
  );
}

export function Coverage({ d }: { d: Data }) {
  const [pick, setPick] = useState<string | null>(null);
  const matrix = d.resilience?.matrix;
  if (!matrix) return <h1 className="title">Loading.</h1>;

  const { testedVectors, totalVectors } = d.resilience!.scorecard;
  const services = [...new Set(matrix.map((c) => c.service))];
  const cell = matrix.find((c) => `${c.service}/${c.failureType}` === pick);
  const active = d.experiments.find((e) => e.plan.experimentId === d.activeId);
  const here =
    active?.plan.targetService === cell?.service && active?.plan.failureType === cell?.failureType;
  const dry = d.ready?.dryRunMode ?? true;

  const run = (c: FaultVectorCell) =>
    d.act(() =>
      api.startExperiment({
        targetService: c.service,
        failureType: c.failureType,
        intensity: INTENSITY[c.failureType],
        durationMs: 10000,
        hypothesis: `${c.failureType} on ${c.service} should be survived without losing data.`,
        dryRun: dry,
        ...(c.failureType === "sequential-chain"
          ? {
              chainSteps: [
                {
                  targetService: "user-service",
                  failureType: "api-latency",
                  intensity: 400,
                  durationMs: 3000
                },
                {
                  targetService: "postgres",
                  failureType: "db-unavailable",
                  intensity: 1,
                  durationMs: 3000
                }
              ]
            }
          : {})
      })
    );

  return (
    <>
      <h1 className="title">
        {testedVectors} of {totalVectors} ways to break it, tried.
      </h1>
      <div className="split cover" data-solo={!cell || undefined}>
        <div className="scroll">
          <div className="matrix">
            <span />
            {faults.map((f) => (
              <b key={f.id} title={f.does}>
                {f.id}
              </b>
            ))}
            {services.map((service) => (
              <div key={service} className="row-of">
                <b>{service}</b>
                {matrix
                  .filter((c) => c.service === service)
                  .map((c) => {
                    const key = `${c.service}/${c.failureType}`;
                    return (
                      <Cell key={key} cell={c} on={key === pick} onPick={() => setPick(key)} />
                    );
                  })}
              </div>
            ))}
          </div>
        </div>
        {cell && (
          <aside className="panel">
            <h2>
              {cell.failureType} on {cell.service}
            </h2>
            <dl>
              <dt>Runs</dt>
              <dd>{cell.experimentCount}</dd>
              <dt>Latest result</dt>
              <dd>
                {STATE[cell.status]![1]}
                {cell.lastTestedAt ? `, ${clock(cell.lastTestedAt)}` : ""}
              </dd>
              <dt>Average error rate</dt>
              <dd>{cell.avgErrorRate === null ? "not recorded" : pct(cell.avgErrorRate)}</dd>
              <dt>Worst p95 latency</dt>
              <dd>{cell.maxP95LatencyMs === null ? "not recorded" : ms(cell.maxP95LatencyMs)}</dd>
              <dt>Average recovery time</dt>
              <dd>
                {cell.avgRecoveryTimeMs === null ? "not recorded" : ms(cell.avgRecoveryTimeMs)}
              </dd>
              <dt>Latest experiment</dt>
              <dd>{cell.latestExperimentId ?? "none yet"}</dd>
            </dl>
            <p>
              {dry
                ? "This will be a dry run: nothing is injected."
                : "The system is armed: this injects the fault for real."}
            </p>
            <button
              className="btn solid"
              disabled={d.busy || (!!d.activeId && !here)}
              onClick={() => (here ? d.act(() => api.stopExperiment(d.activeId!)) : run(cell))}
            >
              {here ? "Stop" : d.activeId ? "Another experiment is running" : "Run this fault"}
            </button>
          </aside>
        )}
      </div>
      <p className="legend">
        Verified, held but unverified, exposed, untested. A dash means the fault does not apply.
      </p>
    </>
  );
}
