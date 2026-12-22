import { api, type Data, type ServiceSample } from "../api";
import { agents } from "../../landing/content";
import { describe, clock, namer, nodeOf } from "../derive";
import { Print, useChange } from "../ui";

const SERVICES = ["api-gateway", "user-service", "order-service", "postgres"] as const;

function health(d: Data, name: string): [string, string] {
  const sample: ServiceSample | undefined = d.telemetry?.services.find((s) => s.service === name);
  const container = d.telemetry?.resources.some((r) => r.service === name);
  if (!sample && !container) return ["down", "not reporting"];
  if (sample && (!sample.healthy || !sample.ready)) return ["down", "down"];
  if (sample && sample.errorRate > 0) return ["degraded", "degraded"];
  return ["up", "healthy"];
}

export function Tonight({ d }: { d: Data }) {
  const states = SERVICES.map((name) => ({ name, state: health(d, name) }));
  const allDown = states.every((s) => s.state[0] === "down");
  const score = d.resilience?.scorecard;
  const scoreRef = useChange<HTMLDivElement>(score?.overallScore);
  const checkpoint = d.mission?.checkpoint?.checkpoint;
  const running = !!d.ready?.runningMissionId && d.ready.runningMissionId === d.mission?.missionId;
  const events = d.details?.logs.slice(-5).reverse() ?? [];
  const name = d.details ? namer(d.details) : undefined;
  const parts = score && [
    ["Fault coverage", score.faultCoveragePts],
    ["Recovery", score.recoveryPts],
    ["Data integrity", score.dataIntegrityPts],
    ["Verification and SonarQube", score.verificationAndSonarPts]
  ];

  const startShift = () => {
    if (!confirm("Start a night shift? It runs for up to 6 hours, with 40 minutes between cycles."))
      return;
    void d.act(async () => api.startMission({ durationHours: 6, pauseSeconds: 2400 }));
  };

  return (
    <>
      <h1 className="title">
        {running
          ? `Mission ${d.mission!.missionId} is running.`
          : d.mission
            ? `Nothing is running. The last mission was ${d.mission.missionId}.`
            : d.loaded
              ? "Nothing is running, and no mission has been recorded."
              : "Loading."}
      </h1>

      <section>
        <ul className="prints">
          {states.map(({ name, state: [state, word] }) => (
            <li key={name}>
              <Print
                name={name}
                caption={name}
                state={allDown ? "dim" : state}
                word={allDown ? "not running" : word}
              />
            </li>
          ))}
        </ul>
        {allDown && <p>The demo services aren't running here.</p>}
      </section>

      <section>
        <h2>{running ? "The agents now" : "The agents, last recorded state"}</h2>
        {checkpoint ? (
          <ol className="prints agents">
            {agents.map((a) => {
              const id = nodeOf(a.name);
              const [state, word] = checkpoint.completedNodeIds.includes(id)
                ? ["done", "done"]
                : checkpoint.nextNodeIds.includes(id)
                  ? ["current", "current"]
                  : ["waiting", "waiting"];
              return (
                <li key={id}>
                  <Print name={a.photo} caption={a.name} state={state} word={word} />
                </li>
              );
            })}
          </ol>
        ) : (
          <p>This mission has no checkpoint recorded.</p>
        )}
      </section>

      <section className="pair">
        <div>
          <h2>Resilience score</h2>
          {score ? (
            <>
              <div ref={scoreRef} className="score">
                {score.overallScore}
                <small> / 100, grade {score.grade}</small>
              </div>
              <ul className="plain">
                {parts!.map(([label, pts]) => (
                  <li key={label}>
                    {label}: {pts} of 25
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Loading the score.</p>
          )}
        </div>
        <div>
          <h2>Last five events</h2>
          {events.length ? (
            <ol className="plain">
              {events.map((e, i) => (
                <li key={`${e.timestamp}${i}`}>
                  <time>{clock(e.timestamp)}</time> {describe(e, name)}
                </li>
              ))}
            </ol>
          ) : (
            <p>No events recorded for this mission.</p>
          )}
        </div>
      </section>

      <div className="actions">
        <button
          className="btn"
          disabled={d.busy}
          onClick={() => void d.act(() => api.runBaseline())}
        >
          Run baseline
        </button>
        <button className="btn solid" disabled={d.busy} onClick={startShift}>
          Start night shift
        </button>
      </div>
    </>
  );
}
