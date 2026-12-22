import { useState } from "react";
import { api, type Data } from "../api";
import { agents } from "../../landing/content";
import { clock, crewStats, nodeOf } from "../derive";
import { MEMORY_GONE, waiting } from "../ui";

function lines(content: string): string[] {
  try {
    const parsed: unknown = JSON.parse(content);
    if (parsed && typeof parsed === "object") {
      return Object.entries(parsed).map(
        ([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`
      );
    }
  } catch {
    return [content];
  }
  return [content];
}

export function Crew({ d }: { d: Data }) {
  const [who, setWho] = useState("");
  const { details, mission } = d;
  if (!details || !mission) {
    return <h1 className="title">{waiting(d)}</h1>;
  }
  const { done, stopped } = crewStats(details.logs);
  const memory = (details.memoryEntries ?? []).filter((m) => !who || (m.agentId ?? "none") === who);
  const people = [...new Set((details.memoryEntries ?? []).map((m) => m.agentId ?? "none"))];
  const steps = details.logs.filter((e) =>
    ["workflow_step_finished", "mission_resumed_from_checkpoint", "process_killed"].includes(
      e.event
    )
  );
  const total = agents.reduce((sum, a) => sum + (done.get(nodeOf(a.name)) ?? 0), 0);
  const remembered = details.memoryEntries?.length ?? 0;

  const resume = () => {
    if (!confirm(`Resume ${mission.missionId} from its last checkpoint?`)) return;
    void d.act(() => api.resumeMission(mission.missionId));
  };

  return (
    <>
      <h1 className="title">
        {total} steps by the eight agents{remembered ? `, ${remembered} things remembered` : ""}.
      </h1>
      <div className="split">
        <ol className="crew">
          {agents.map((a, i) => {
            const id = nodeOf(a.name);
            return (
              <li key={id}>
                <b>
                  {i + 1}. {a.name}
                </b>
                <span>{a.does}</span>
                <small>
                  {done.get(id) ?? 0} steps completed
                  {stopped.get(id) ? `. Stopped here: ${stopped.get(id)}` : ""}
                </small>
              </li>
            );
          })}
        </ol>
        <section>
          <h2>Omega's memory</h2>
          {details.memoryEntries?.length ? (
            <>
              <select
                aria-label="Filter by agent"
                value={who}
                onChange={(e) => setWho(e.target.value)}
              >
                <option value="">All agents</option>
                {people.map((p) => (
                  <option key={p} value={p}>
                    {p.replace(/-/g, " ")}
                  </option>
                ))}
              </select>
              <ul className="memory">
                {memory.map((m) => (
                  <li key={m.id}>
                    <small>
                      {m.agentId?.replace(/-/g, " ") ?? "no agent"}, {m.scope}, {clock(m.createdAt)}
                    </small>
                    {lines(m.content).map((line, i) => (
                      <p key={i}>{line}</p>
                    ))}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{MEMORY_GONE}</p>
          )}
        </section>
      </div>

      <section>
        <h2>Step timeline</h2>
        <div className="actions">
          <button className="btn" disabled={d.busy || !mission.hasCheckpoint} onClick={resume}>
            Resume
          </button>
        </div>
        <ol className="plain scroll-y">
          {steps.map((e, i) => (
            <li key={i} data-event={e.event}>
              <time>{clock(e.timestamp)}</time>{" "}
              {e.event === "mission_resumed_from_checkpoint"
                ? `Stopped after step ${e.superstep}. Resumed at step ${Number(e.superstep) + 1}.`
                : e.event === "process_killed"
                  ? `The process was killed (PID ${e.pid}).`
                  : `Step ${e.superstep}: ${String(e.nodeId).replace(/_/g, " ")}.`}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
