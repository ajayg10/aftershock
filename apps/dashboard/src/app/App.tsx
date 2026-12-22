import { useCallback, useEffect, useState } from "react";
import "../tokens.css";
import "./app.css";
import {
  api,
  type Data,
  type ExperimentRecord,
  type LiveLog,
  type MissionDetails,
  type MissionSummary,
  type ReadinessResponse,
  type ResilienceReport,
  type SonarStatusResponse,
  type TelemetrySnapshot
} from "./api";
import { Link, usePath } from "./ui";
import { Coverage } from "./pages/Coverage";
import { Crew } from "./pages/Crew";
import { Fixes } from "./pages/Fixes";
import { Live } from "./pages/Live";
import { Plug } from "./pages/Plug";
import { Report } from "./pages/Report";
import { Tonight } from "./pages/Tonight";

const ROUTES = [
  ["Tonight", "/app", Tonight],
  ["Coverage", "/app/coverage", Coverage],
  ["Fix trail", "/app/fixes", Fixes],
  ["Crew", "/app/crew", Crew],
  ["Plug", "/app/plug", Plug],
  ["Live", "/app/live", Live],
  ["Morning", "/app/report", Report]
] as const;

export function App() {
  const path = usePath().replace(/\/$/, "");
  const route = ROUTES.find(([, to]) => to === path) ?? ROUTES[0];
  const Page = route[2];

  const [ready, setReady] = useState<ReadinessResponse | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [history, setHistory] = useState<TelemetrySnapshot[]>([]);
  const [experiments, setExperiments] = useState<ExperimentRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [details, setDetails] = useState<MissionDetails | null>(null);
  const [sonar, setSonar] = useState<SonarStatusResponse | null>(null);
  const [resilience, setResilience] = useState<ResilienceReport | null>(null);
  const [logs, setLogs] = useState<LiveLog[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [r, exp, m, sonarStatus, logRes, score] = await Promise.all([
        api.getReady(),
        api.getExperiments(),
        api.getMissions(),
        api.getSonarStatus().catch(() => null),
        api.getLogs(60).catch(() => ({ logs: [] })),
        api.getResilience()
      ]);
      setReady(r);
      setExperiments(exp.experiments);
      setActiveId(exp.activeExperimentId);
      setMissions(m.missions);
      setSonar(sonarStatus);
      setResilience(score);
      setLogs(logRes.logs);
      setSelected((prev) => prev ?? r.runningMissionId ?? m.missions[0]?.missionId ?? null);
      setOffline(false);
    } catch {
      setOffline(true);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const source = new EventSource("/api/stream");
    source.addEventListener("telemetry", (event) => {
      const parsed = JSON.parse((event as MessageEvent<string>).data) as {
        telemetry: TelemetrySnapshot;
        activeExperimentId: string | null;
      };
      setTelemetry(parsed.telemetry);
      setActiveId(parsed.activeExperimentId);
      setHistory((prev) => [...prev.slice(-29), parsed.telemetry]);
    });
    return () => source.close();
  }, []);

  const mission = missions.find((m) => m.missionId === selected);
  const savedAt = mission?.checkpoint?.savedAt;
  const summary = JSON.stringify(mission?.nightshiftSummary ?? null);
  useEffect(() => {
    if (!selected) return;
    api
      .getMissionDetails(selected)
      .then(setDetails)
      .catch(() => setDetails(null));
  }, [selected, savedAt, summary]);

  const act = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setError(null);
      try {
        await action();
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  const stopped = ready?.killSwitchEngaged;
  const toggleStop = () => {
    if (stopped && !confirm("Clear the emergency stop? Faults can be injected again.")) return;
    void act(() => (stopped ? api.clearEmergencyStop() : api.emergencyStop()));
  };

  const data: Data = {
    ready,
    telemetry,
    history,
    experiments,
    activeId,
    missions,
    mission,
    details: details?.missionId === selected ? details : null,
    sonar,
    resilience,
    logs,
    loaded,
    busy,
    act
  };

  return (
    <div className="desk" data-paper={route[1] === "/app/report" || undefined}>
      <header className="bar">
        <a href="/" className="mark">
          aftershock
        </a>
        <select
          aria-label="Mission"
          value={selected ?? ""}
          onChange={(event) => setSelected(event.target.value)}
        >
          {missions.length === 0 && <option value="">No missions recorded</option>}
          {missions.map((m) => (
            <option key={m.missionId} value={m.missionId}>
              {m.missionId}
              {m.missionId === ready?.runningMissionId ? " (running)" : ""}
            </option>
          ))}
        </select>
        <span className="mode">
          {ready ? (ready.dryRunMode ? "Dry run" : "Armed") : "Connecting"}
          {stopped ? ", stopped" : ""}
        </span>
        <button className="btn stop" onClick={toggleStop} disabled={busy || !ready}>
          {stopped ? "Clear stop" : "Emergency stop"}
        </button>
        <nav className="links">
          {ROUTES.map(([label, to]) => (
            <Link key={to} to={to} aria-current={to === route[1] ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
      </header>
      <main>
        {offline && (
          <p className="alert">The Control API isn't answering. Start it with npm start.</p>
        )}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <Page d={data} />
      </main>
    </div>
  );
}
