import { useState } from "react";
import type { Data } from "../api";
import { clock, fixRows, ms, pct } from "../derive";
import { waiting } from "../ui";

export function Fixes({ d }: { d: Data }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!d.details) {
    return <h1 className="title">{waiting(d)}</h1>;
  }
  const { rows, unlinked, gate, stamp } = fixRows(d.details);
  const kept = rows.filter((r) => r.kind === "kept").length;
  const needed = rows.filter((r) => r.incident.actionRequired || r.kind === "rejected");
  const unfixed = needed.filter((r) => r.kind !== "kept").length;
  const sonar = d.ready?.integrations.sonarqubeCloud;
  const live = d.sonar?.configured && !d.sonar.error ? d.sonar.status : null;

  return (
    <>
      <h1 className="title">
        {rows.length
          ? `${rows.length} incidents, ${needed.length} needed action: ${kept} fixes kept, ${unfixed} not fixed.`
          : "No incidents were recorded for this mission."}
      </h1>
      <p className="lede">
        {rows.length - needed.length} needed no action.{" "}
        {live
          ? `SonarQube gate right now: ${live}.`
          : gate
            ? `Live SonarQube status is unavailable here. The last recorded gate was ${gate.status} at ${clock(gate.at!)}.`
            : "Live SonarQube status is unavailable here, and no gate result was recorded."}{" "}
        {sonar && (
          <a
            href={`${sonar.hostUrl}/project/overview?id=${sonar.projectKey}`}
            target="_blank"
            rel="noreferrer"
          >
            Open the SonarQube project
          </a>
        )}
      </p>

      <ol className="rows">
        {rows.map((row) => {
          const id = row.incident.incidentId;
          const { check, task } = row;
          return (
            <li key={id}>
              <button
                className="row"
                aria-expanded={open === id}
                onClick={() => setOpen(open === id ? null : id)}
              >
                <span>
                  {row.at ? clock(row.at) : "time not recorded"} · {row.title}
                </span>
                <span className="verdict">{row.verdict}</span>
              </button>
              <ol className="trail">
                {row.stages.map((s) => (
                  <li key={s.name} data-tone={s.tone}>
                    <span>{s.name}</span>
                    <b>{s.word}</b>
                    <small>{s.note}</small>
                  </li>
                ))}
              </ol>
              {open === id && (
                <div className="detail">
                  <div>
                    <h3>Confirmed</h3>
                    <ul>
                      {row.incident.confirmedFindings.map((f) => (
                        <li key={f}>{f}</li>
                      ))}
                    </ul>
                    <h3>Hypotheses, not confirmed</h3>
                    <ul>
                      {row.incident.hypotheses.map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3>Tirion</h3>
                    <p>
                      {task
                        ? `Session ${task.sessionId ?? "not recorded"}, ${task.durationMs ? ms(task.durationMs) : "duration not recorded"}.`
                        : "No Tirion call was recorded."}
                    </p>
                    {row.diff ? (
                      <>
                        <p>Changed: {row.files.join(", ")}</p>
                        <pre>{row.diff}</pre>
                      </>
                    ) : (
                      <p>No change from Tirion was recorded.</p>
                    )}
                  </div>
                  <div>
                    <h3>Checks</h3>
                    {check ? (
                      <dl>
                        <dt>Checked</dt>
                        <dd>{stamp(check) ? clock(stamp(check)!) : "time not recorded"}</dd>
                        <dt>Tests</dt>
                        <dd>{check.testsPassed ? "passed" : "failed"}</dd>
                        <dt>SonarQube gate</dt>
                        <dd>
                          {check.sonarStatus}, {check.sonarNewBugs} new bugs,{" "}
                          {check.sonarNewVulnerabilities} new vulnerabilities
                        </dd>
                        <dt>Error rate</dt>
                        <dd>
                          {pct(check.beforeErrorRate)} before, {pct(check.afterErrorRate)} after
                        </dd>
                        <dt>p95 latency</dt>
                        <dd>
                          {ms(check.beforeP95LatencyMs)} before, {ms(check.afterP95LatencyMs)} after
                        </dd>
                      </dl>
                    ) : (
                      <p>No verification was recorded.</p>
                    )}
                    <p>{row.verdict}</p>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {unlinked.length > 0 && (
        <section>
          <h2>Checks not linked to an incident</h2>
          <ul className="plain">
            {unlinked.map((v) => (
              <li key={v.taskId}>
                {v.taskId}: tests {v.testsPassed ? "passed" : "failed"}, gate {v.sonarStatus},{" "}
                {v.verified
                  ? "verified"
                  : `rejected (${v.rejectionReasons.join("; ") || "no reason recorded"})`}
                {stamp(v) ? `, ${clock(stamp(v)!)}` : ""}.
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
