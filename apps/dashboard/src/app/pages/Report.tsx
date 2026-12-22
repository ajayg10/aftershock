import { useEffect, useRef, useState } from "react";
import { api, type Data } from "../api";
import { clock, failures, fixRows, namer, runStats, timeline, tirionReason } from "../derive";
import { waiting } from "../ui";

export function Report({ d }: { d: Data }) {
  const [reading, setReading] = useState(false);
  const turn = useRef(0);
  useEffect(() => {
    speechSynthesis.getVoices();
    return () => speechSynthesis.cancel();
  }, []);
  const { details, mission } = d;
  if (!details || !mission) {
    return <h1 className="title">{waiting(d)}</h1>;
  }

  const { rows, gate } = fixRows(details);
  const stats = runStats(details, mission.nightshiftSummary);
  const kept = rows.filter((r) => r.kind === "kept").length;
  const total = stats.completed + stats.failed;
  const resumes = details.logs.filter((e) => e.event === "mission_resumed_from_checkpoint").length;
  const reasons = new Map<string, number>();
  for (const why of failures(details.logs)) reasons.set(why, (reasons.get(why) ?? 0) + 1);
  const brokenTirion = details.tasks.filter((t) => t.succeeded === false);
  const name = namer(details);

  const headline = total
    ? `${stats.hours} hours, ${total} cycles: ${stats.completed} finished, ${stats.failed} failed, ${kept} fixes kept.${kept === 0 ? " The code was no better by morning." : ""}`
    : "This mission recorded no finished or failed cycles.";
  const needs = [
    ...(mission.morningReport?.unresolvedRisks ?? []),
    ...rows.filter((r) => r.kind === "rejected").map((r) => `${r.title}. ${r.verdict}`)
  ];
  const say = (n: number, one: string, many = `${one}s`) => `${n || "no"} ${n === 1 ? one : many}`;
  const rejected = [...new Set(rows.filter((r) => r.kind === "rejected").map((r) => r.title))];
  const needed = rows.filter((r) => r.incident.actionRequired || r.kind === "rejected").length;
  const spoken = [
    "Here is the morning report.",
    total
      ? `The shift ${stats.hours >= 1 ? `ran for ${say(stats.hours, "hour")} and ` : ""}tried ${say(total, "cycle")}. ${stats.completed || "None"} finished and ${stats.failed || "none"} failed.`
      : "This mission recorded no finished or failed cycles.",
    rows.length
      ? `It found ${say(rows.length, "incident")}, and ${needed || "none"} needed action.`
      : "It recorded no incidents.",
    brokenTirion.length ? `Tirion failed ${say(brokenTirion.length, "time")}.` : "",
    kept ? `${say(kept, "fix was", "fixes were")} kept.` : "No fixes were kept.",
    rejected.length
      ? `Please look at ${rejected.length > 3 ? `${rejected.length} rejected checks` : rejected.join(", and ")}.`
      : "",
    "The details are on this page."
  ]
    .filter(Boolean)
    .map((line) => line.replace(/\bapi\b/g, "A P I").replace(/(\w)-(?=\w)/g, "$1 "));
  const live = d.sonar?.configured && !d.sonar.error ? `${d.sonar.status} (live)` : null;

  const read = () => {
    if (reading) {
      turn.current += 1;
      setReading(false);
      return speechSynthesis.cancel();
    }
    const mine = ++turn.current;
    const voice = speechSynthesis
      .getVoices()
      .find((v) => v.lang.startsWith("en") && /natural|google/i.test(v.name));
    setReading(true);
    spoken.forEach((line, i) => {
      const speech = new SpeechSynthesisUtterance(line);
      speech.rate = 0.95;
      if (voice) speech.voice = voice;
      speech.onend = () => {
        if (mine === turn.current && i === spoken.length - 1) setReading(false);
      };
      speech.onerror = () => {
        if (mine !== turn.current) return;
        turn.current += 1;
        setReading(false);
        speechSynthesis.cancel();
      };
      speechSynthesis.speak(speech);
    });
  };

  const download = () =>
    d.act(async () => {
      const manifest = await api.getEvidence(mission.missionId);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" })
      );
      Object.assign(document.createElement("a"), {
        href: url,
        download: `${mission.missionId}-evidence-manifest.json`
      }).click();
      URL.revokeObjectURL(url);
    });

  return (
    <article className="sheet">
      <h1 className="title">{headline}</h1>
      {(stats.killed > 0 || resumes > 0) && (
        <p className="note">
          {stats.killed > 0
            ? `The process was killed ${stats.killed} time${stats.killed > 1 ? "s" : ""} and picked up where it stopped.`
            : `The work stopped and resumed from a checkpoint ${resumes} time${resumes > 1 ? "s" : ""}.`}
        </p>
      )}
      <div className="noprint actions">
        <button className="btn solid" onClick={read}>
          {reading ? "Stop" : "Hear the summary"}
        </button>
        <button className="btn" onClick={() => void download()} disabled={d.busy}>
          Download evidence
        </button>
        <span>An evidence manifest: file sizes and SHA-256 hashes. It is not signed.</span>
      </div>

      <h2>Needs you</h2>
      {needs.length ? (
        <ul className="plain">
          {needs.slice(0, 6).map((n) => (
            <li key={n}>{n}</li>
          ))}
          {needs.length > 6 && <li>And {needs.length - 6} more. The fix trail has them all.</li>}
        </ul>
      ) : (
        <p>Nothing. No unresolved risks and no rejected fixes were recorded.</p>
      )}

      <h2>What happened</h2>
      <ol className="timeline">
        {timeline(details).map((item, i) => (
          <li key={i} data-minor={!item.major || undefined}>
            <time>{clock(item.at)}</time> {item.text}
          </li>
        ))}
      </ol>

      <h2>What went wrong</h2>
      <ul className="plain">
        {[...reasons].map(([why, n]) => (
          <li key={why}>
            {n} cycle{n > 1 ? "s" : ""} failed. {why.charAt(0).toUpperCase() + why.slice(1)}.
          </li>
        ))}
        {brokenTirion.map((t) => (
          <li key={t.taskId}>
            Tirion failed on {name(t.taskId) ?? "an earlier fault"}: {tirionReason(t.errorMessage)}.
          </li>
        ))}
        {reasons.size + brokenTirion.length === 0 && (
          <li>No failed cycles or Tirion calls were recorded.</li>
        )}
      </ul>

      <h2>The numbers</h2>
      <dl className="figures">
        <dt>Cycles completed</dt>
        <dd>{stats.completed}</dd>
        <dt>Cycles failed</dt>
        <dd>{stats.failed}</dd>
        <dt>Pairs tested in this mission</dt>
        <dd>{stats.pairs}</dd>
        <dt>Fixes kept</dt>
        <dd>{kept}</dd>
        <dt>SonarQube gate</dt>
        <dd>{live ?? (gate ? `${gate.status} (recorded ${clock(gate.at!)})` : "not recorded")}</dd>
        <dt>Hours unattended</dt>
        <dd>{stats.hours}</dd>
      </dl>
    </article>
  );
}
