import { useCallback, useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Draggable } from "gsap/Draggable";
import { api, type Data } from "../api";
import { agents, page } from "../../landing/content";
import { nodeOf, type Log } from "../derive";
import { Print } from "../ui";

gsap.registerPlugin(Draggable);

const DRILL = "pull-the-plug-drill";
const THRESHOLD = 80;

export function Plug({ d }: { d: Data }) {
  const [run, setRun] = useState<{ running: boolean; error: string | null }>({
    running: false,
    error: null
  });
  const [logs, setLogs] = useState<Log[]>([]);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [watched, setWatched] = useState(false);
  const [hold, setHold] = useState(false);
  const [round, setRound] = useState(0);
  const cord = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const poll = async () => {
      try {
        const drill = await api.getDrill();
        const details = await api.getMissionDetails(DRILL).catch(() => null);
        if (!alive) return;
        setRun(drill);
        setLogs(details?.logs ?? []);
        if (drill.running) {
          setWatched(true);
          timer = window.setTimeout(() => void poll(), 500);
        }
      } catch {
        if (alive) setRefusal("The Control API isn't answering.");
      }
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [round]);

  const killed = logs.find((e) => e.event === "process_killed");
  const resumeAt = logs.findIndex((e) => e.event === "mission_resumed_from_checkpoint");
  const resumed = resumeAt >= 0 ? logs[resumeAt] : undefined;
  const killStamp = killed?.timestamp;

  useEffect(() => {
    if (!watched || !killStamp) return;
    setHold(true);
    const timer = setTimeout(() => setHold(false), 1200);
    return () => clearTimeout(timer);
  }, [watched, killStamp]);

  const pull = useCallback(async () => {
    setRefusal(null);
    try {
      await api.runDrill();
      setWatched(true);
      setRound((n) => n + 1);
    } catch (err) {
      setRefusal(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    const [drag] = Draggable.create(cord.current!, {
      type: "y",
      zIndexBoost: false,
      bounds: { minY: 0, maxY: 150 },
      onDragEnd: function (this: Draggable) {
        gsap.to(cord.current, {
          y: 0,
          duration: page.reduced ? 0 : 0.9,
          ease: "elastic.out(1, 0.4)"
        });
        if (this.y >= THRESHOLD) void pull();
      }
    });
    return () => {
      drag!.kill();
    };
  }, [pull]);

  const dark = !!killed && (hold || (run.running && !resumed));
  const finishedSteps = new Set(
    logs.filter((e) => e.event === "workflow_step_finished").map((e) => String(e.nodeId))
  );
  const before = (resumed?.completedNodeIds as string[] | undefined) ?? [];
  const repeated = resumed
    ? logs
        .slice(resumeAt + 1)
        .filter((e) => e.event === "workflow_step_finished" && before.includes(String(e.nodeId)))
        .length
    : 0;
  const when = logs[0]
    ? new Date(logs[0].timestamp).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "";
  const step = Number(resumed?.superstep);

  const headline = run.running
    ? killed && !resumed
      ? `The process was killed. Nothing is running right now.`
      : "The drill is running."
    : !logs.length
      ? "No drill has been recorded. Pull the plug to run one."
      : resumed
        ? `Killed after step ${step}, resumed at step ${step + 1}, and finished.`
        : "This drill was recorded without a resume.";

  return (
    <>
      <h1 className="title plugged">{headline}</h1>
      <p className="lede">
        {d.ready?.dryRunMode
          ? "The system is in dry-run mode, so the server will refuse the drill until it is armed."
          : "Drag the cord down, or focus it and press Enter. This runs the real drill."}
      </p>

      <button
        ref={cord}
        className="pull"
        aria-label="Pull the plug"
        onKeyDown={(event) => event.key === "Enter" && !event.repeat && void pull()}
      />

      {refusal && (
        <p className="alert" role="alert">
          The drill didn't start: {refusal}
        </p>
      )}
      {run.error && <p className="alert">The last drill failed: {run.error}</p>}
      {!run.running && logs.length > 0 && (
        <p>
          {watched ? "Just now." : `Recorded ${when}.`}
          {resumed && !killed && " This recording is from before the kill was logged."}
          {refusal && " Showing the last recorded drill."}
        </p>
      )}

      <ol className="prints agents">
        {agents.map((a) => {
          const id = nodeOf(a.name);
          return (
            <li key={id}>
              {finishedSteps.has(id) ? (
                <Print name={a.photo} caption={a.name} state="done" word="done" fresh={watched} />
              ) : (
                <div className="slot">
                  <b>{a.name}</b>
                  <span>waiting</span>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {resumed && !run.running && <p className="score">Finished steps repeated: {repeated}</p>}

      <p className="legend">
        The process, the kill, the fault and the checkpoint are real. The agents use a scripted
        model here so the test takes about 10 seconds.
      </p>

      <div className="dark-room" data-on={dark || undefined} aria-hidden={!dark}>
        <p>{killed ? `Process ${String(killed.pid)} was killed.` : ""}</p>
      </div>
    </>
  );
}
