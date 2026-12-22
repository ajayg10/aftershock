import { agents } from "../landing/content";
import type { MissionDetails } from "./api";

export type Log = MissionDetails["logs"][number];
export type Tone = "ok" | "bad" | "held" | "off";
export interface Stage {
  name: string;
  tone: Tone;
  word: string;
  note: string;
}
export interface FixRow {
  incident: MissionDetails["incidents"][number];
  check?: MissionDetails["verifications"][number];
  task?: MissionDetails["tasks"][number];
  at: string | null;
  title: string;
  stages: Stage[];
  verdict: string;
  diff: string | null;
  files: string[];
  kind: "kept" | "held" | "rejected" | "open";
}

const str = (e: Log, key: string) => String(e[key] ?? "");
const num = (e: Log, key: string) => Number(e[key]);
const FAILED = ["nightshift_cycle_failed_status", "nightshift_cycle_error"];

export const nodeOf = (name: string) => name.replace(/ /g, "_");
export const clock = (ts: string) =>
  new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const pct = (n: number) => `${+(n * 100).toFixed(1)}%`;
export const ms = (n: number) =>
  n >= 1000 ? `${+(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`;
const reasonOf = (e: Log) => str(e, "statusReason") || str(e, "error") || "reason not recorded";
export const failures = (logs: Log[]) => logs.filter((e) => FAILED.includes(e.event)).map(reasonOf);

const finished = (e: Log) =>
  (e.event === "mission_cycle_finished" && e.status !== "failed") ||
  (e.event === "mission_resume_finished" && e.status === "succeeded");

export type Namer = (id: string) => string | undefined;

export function namer(d: MissionDetails): Namer {
  const byExp = new Map<string, string>();
  let last = "";
  for (const e of d.logs) {
    if (e.event === "experiment_starting")
      last = `${str(e, "failureType")} on ${str(e, "targetService")}`;
    if (e.event === "experiment_finished") byExp.set(str(e, "experimentId"), last);
  }
  for (const i of d.incidents) {
    if (i.comparison) {
      byExp.set(i.experimentId, `${i.comparison.failureType} on ${i.comparison.targetService}`);
    }
  }
  return (id) => [...byExp].find(([exp]) => id.includes(exp.replace(/^exp-/, "")))?.[1];
}

export function describe(e: Log, name: Namer = () => undefined): string {
  const s = (key: string) => str(e, key);
  const fault = (key: string) => name(s(key)) ?? "an earlier fault";
  const recovery =
    typeof e.recoveryTimeMs === "number"
      ? `recovered in ${ms(e.recoveryTimeMs)}`
      : "no recovery time recorded";
  switch (e.event) {
    case "nightshift_started":
      return `Night shift started: ${+(num(e, "durationMs") / 3.6e6).toFixed(1)} hours, ${+(num(e, "cyclePauseMs") / 6e4).toFixed(1)} minutes between cycles.`;
    case "mission_cycle_started":
      return "A cycle began.";
    case "environment_reconciled":
      return e.allReady
        ? "The demo environment checked out."
        : "The demo environment was not ready.";
    case "experiment_starting":
      return `Started ${s("failureType")} on ${s("targetService")}.`;
    case "experiment_finished":
      return `Finished ${fault("experimentId")}: ${s("state").toLowerCase()}, ${pct(num(e, "errorRate"))} errors, ${recovery}.`;
    case "incident_diagnosed":
      return `Diagnosed ${fault("incidentId")}: ${s("severity")} severity, ${e.actionRequired ? "action required" : "no action needed"}.`;
    case "tirion_invoked":
      return `Handed ${fault("incidentId")} to Tirion.`;
    case "tirion_completed":
      return e.succeeded ? "Tirion finished." : `Tirion failed (exit code ${s("exitCode")}).`;
    case "verification_completed":
      return `${name(s("taskId")) ? `The check on ${name(s("taskId"))}` : "A check not linked to an incident"} was ${e.verified ? "verified" : "rejected"}.`;
    case "morning_report_written":
      return "The morning report was written.";
    case "mission_cycle_finished":
      return `The cycle ${s("status") === "failed" ? "failed" : "finished"}.`;
    case "nightshift_cycle_failed_status":
    case "nightshift_cycle_error":
      return `Cycle ${s("cycleNumber")} failed: ${reasonOf(e)}.`;
    case "nightshift_completed":
      return `Night shift ended: ${s("cyclesCompleted")} cycles completed, ${s("cyclesFailed")} failed.`;
    case "mission_resumed_from_checkpoint":
      return `The work stopped after step ${num(e, "superstep")} and resumed at step ${num(e, "superstep") + 1}.`;
    case "mission_resume_finished":
      return "The resumed run finished.";
    case "process_killed":
      return `Process ${s("pid")} was killed.`;
    case "workflow_step_finished":
      return `Step ${s("superstep")}: ${s("nodeId").replace(/_/g, " ")} finished.`;
    default:
      return e.event.replace(/_/g, " ");
  }
}

const MAJOR = [
  "nightshift_started",
  "tirion_completed",
  "verification_completed",
  "process_killed",
  "mission_resumed_from_checkpoint",
  "nightshift_completed"
];
const MINOR = ["experiment_finished", "incident_diagnosed", "morning_report_written"];

export function timeline(d: MissionDetails): Array<{ at: string; text: string; major: boolean }> {
  type Run = { at: string; to: string; first: string; n: number; reasons: Set<string> };
  const name = namer(d);
  const items: Array<{ at: string; text: string; major: boolean } | Run> = [];
  let run: Run | null = null;
  for (const e of d.logs) {
    if (FAILED.includes(e.event)) {
      if (run) {
        run.n += 1;
        run.to = e.timestamp;
        run.reasons.add(reasonOf(e));
      } else {
        run = {
          at: e.timestamp,
          to: e.timestamp,
          first: str(e, "cycleNumber"),
          n: 1,
          reasons: new Set([reasonOf(e)])
        };
        items.push(run);
      }
    } else if (finished(e)) {
      run = null;
    } else if (MAJOR.includes(e.event) || MINOR.includes(e.event)) {
      items.push({ at: e.timestamp, text: describe(e, name), major: MAJOR.includes(e.event) });
    }
  }
  return items.map((item) => {
    if (!("n" in item)) return item;
    const list = [...item.reasons].join("; ");
    const why = list === "reason not recorded" ? "Reason not recorded." : `Reasons: ${list}.`;
    const when =
      item.n === 1
        ? `Cycle ${item.first} failed at ${clock(item.at)}.`
        : `${item.n} cycles in a row failed between ${clock(item.at)} and ${clock(item.to)}.`;
    return { at: item.at, text: `${when} ${why}`, major: true };
  });
}

export function crewStats(logs: Log[]) {
  const done = new Map<string, number>();
  const stopped = new Map<string, number>();
  let last = "";
  for (const e of logs) {
    if (e.event === "mission_cycle_started") last = "";
    if (e.event === "workflow_step_finished") {
      last = str(e, "nodeId");
      done.set(last, (done.get(last) ?? 0) + 1);
    }
    if (FAILED.includes(e.event)) {
      const at = agents.findIndex((a) => nodeOf(a.name) === last);
      const next = last === "" || last === "input" ? agents[0] : agents[at + 1];
      if (at >= 0 || last === "" || last === "input") {
        const key = nodeOf(next!.name);
        stopped.set(key, (stopped.get(key) ?? 0) + 1);
      }
    }
  }
  return { done, stopped };
}

export function runStats(
  d: MissionDetails,
  summary: { cyclesCompleted: number } | null | undefined
) {
  const count = (event: string) => d.logs.filter((e) => e.event === event).length;
  const failed = d.logs.filter((e) => FAILED.includes(e.event)).length;
  const completed = summary?.cyclesCompleted ?? d.logs.filter(finished).length;
  const pairs = new Set(
    d.logs
      .filter((e) => e.event === "experiment_starting")
      .map((e) => `${str(e, "targetService")} ${str(e, "failureType")}`)
  );
  const first = d.logs[0]?.timestamp;
  const last = d.logs.at(-1)?.timestamp;
  const hours = first && last ? (Date.parse(last) - Date.parse(first)) / 3.6e6 : 0;
  return {
    failed,
    completed,
    pairs: pairs.size,
    hours: +hours.toFixed(1),
    killed: count("process_killed")
  };
}

const quota = /quota|RESOURCE_EXHAUSTED|rate.?limit/i;

export function tirionReason(message = ""): string {
  if (quota.test(message)) return "the model quota was exhausted";
  const line = message
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /error|failed/i.test(l))
    .at(-1);
  return line ? line.slice(0, 120) : "reason not recorded";
}

export function fixRows(d: MissionDetails) {
  type Check = MissionDetails["verifications"][number];
  const owns = (exp: string, x: { taskId: string; experimentId?: string }) => {
    const stem = exp.replace(/^exp-/, "").replace(/-verify$/, "");
    return x.experimentId ? x.experimentId === exp : stem.length > 0 && x.taskId.includes(stem);
  };
  const when = (event: string, key: string, id?: string) =>
    (id && d.logs.find((e) => e.event === event && e[key] === id)?.timestamp) || null;
  const linked = new Set<Check>();

  const rows = d.incidents.map((incident): FixRow => {
    const exp = incident.experimentId;
    const check = d.verifications.filter((v) => owns(exp, v)).at(-1);
    if (check) linked.add(check);
    const task = d.tasks.filter((t) => owns(exp, t) || t.taskId === check?.taskId).at(-1);
    const applied = check?.fixApplied === true;
    const cmp = incident.comparison;
    const stage = (name: string, tone: Tone, word: string, note = ""): Stage => ({
      name,
      tone,
      word,
      note
    });
    const skipped = (name: string) => stage(name, "off", "not reached");
    const diff = applied && task?.gitDiff ? task.gitDiff : null;
    const verdict = !check
      ? "No verification was recorded."
      : check.verified
        ? applied
          ? "Kept. Tirion's change passed the checks."
          : "No code change. The service held on its own."
        : `Rejected: ${check.rejectionReasons.join("; ") || "no reason recorded"}.${applied ? "" : " No change from Tirion was recorded."}`;

    let tirion = stage("Tirion", "off", incident.actionRequired ? "not called" : "not needed");
    if (task?.succeeded === false)
      tirion = stage("Tirion", "bad", "failed", tirionReason(task.errorMessage));
    else if (task?.succeeded)
      tirion = applied
        ? stage("Tirion", "ok", "changed code")
        : stage("Tirion", "off", "no change");
    else if (task) tirion = stage("Tirion", "off", "no result");

    return {
      incident,
      check,
      task,
      diff,
      verdict,
      files: [...(diff?.matchAll(/^diff --git a\/(\S+)/gm) ?? [])].map((m) => m[1]!),
      at:
        when("incident_diagnosed", "incidentId", incident.incidentId) ??
        when("verification_completed", "taskId", check?.taskId),
      title: cmp ? `${cmp.failureType} on ${cmp.targetService}` : incident.incidentId,
      kind: !check ? "open" : !check.verified ? "rejected" : applied ? "kept" : "held",
      stages: [
        cmp
          ? stage(
              "Fault",
              cmp.chaosErrorRate > 0 ? "bad" : "held",
              cmp.chaosErrorRate > 0 ? "exposed" : "held",
              `${pct(cmp.chaosErrorRate)} errors, p95 ${ms(cmp.chaosP95LatencyMs)}`
            )
          : stage("Fault", "off", "no comparison"),
        stage(
          "Diagnosis",
          "ok",
          "diagnosed",
          `${incident.severity}${incident.actionRequired ? ", action required" : ""}`
        ),
        tirion,
        check
          ? stage(
              "Tests",
              check.testsPassed ? "ok" : "bad",
              check.testsPassed ? "passed" : "failed"
            )
          : skipped("Tests"),
        check
          ? stage(
              "SonarQube",
              check.sonarStatus === "OK" ? "ok" : check.sonarStatus === "ERROR" ? "bad" : "off",
              `gate ${check.sonarStatus}`
            )
          : skipped("SonarQube"),
        check
          ? stage(
              "Same fault again",
              check.afterErrorRate > check.beforeErrorRate ? "bad" : "ok",
              check.afterErrorRate > check.beforeErrorRate ? "worse" : "no worse",
              `${pct(check.beforeErrorRate)} to ${pct(check.afterErrorRate)} errors`
            )
          : skipped("Same fault again"),
        check
          ? stage(
              "Result",
              check.verified ? "ok" : "bad",
              !check.verified ? "rejected" : applied ? "kept" : "no change needed"
            )
          : skipped("Result")
      ]
    };
  });

  rows.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  const stamp = (v: Check) => when("verification_completed", "taskId", v.taskId);
  const unlinked = d.verifications.filter((v) => !linked.has(v));
  const gate = d.verifications
    .map((v) => ({ status: v.sonarStatus, at: stamp(v) }))
    .filter((g) => g.at)
    .sort((a, b) => a.at!.localeCompare(b.at!))
    .at(-1);
  return { rows, unlinked, gate, stamp };
}
