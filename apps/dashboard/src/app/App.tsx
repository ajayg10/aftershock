import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FileText,
  FlaskConical,
  History,
  Network,
  ShieldAlert,
  Terminal
} from "lucide-react";
import {
  api,
  type ExperimentRecord,
  type MissionDetails,
  type MissionSummary,
  type ReadinessResponse,
  type ResilienceReport,
  type ScreenId,
  type SonarStatusResponse,
  type TelemetrySnapshot
} from "./api";
import { MissionControlScreen } from "./components/MissionControlScreen";
import { ServiceTopologyScreen } from "./components/ServiceTopologyScreen";
import { ExperimentLabScreen } from "./components/ExperimentLabScreen";
import { LiveObservabilityScreen, type LiveLogEntry } from "./components/LiveObservabilityScreen";
import { IncidentRoomScreen } from "./components/IncidentRoomScreen";
import { RecoveryVerificationScreen } from "./components/RecoveryVerificationScreen";
import { MissionHistoryScreen } from "./components/MissionHistoryScreen";
import { MorningReportScreen } from "./components/MorningReportScreen";

const NAV_ITEMS: Array<{ id: ScreenId; label: string; icon: typeof Terminal }> = [
  { id: "mission-control", label: "Mission Control", icon: Terminal },
  { id: "topology", label: "Service Topology", icon: Network },
  { id: "experiments", label: "Experiment Lab", icon: FlaskConical },
  { id: "observability", label: "Live Observability", icon: Activity },
  { id: "incidents", label: "Incident Room", icon: AlertTriangle },
  { id: "verification", label: "Recovery Verification", icon: CheckCircle2 },
  { id: "history", label: "Mission History", icon: History },
  { id: "report", label: "Morning Report", icon: FileText }
];

export function App() {
  const [screen, setScreen] = useState<ScreenId>("mission-control");
  const [ready, setReady] = useState<ReadinessResponse | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetrySnapshot[]>([]);
  const [experiments, setExperiments] = useState<ExperimentRecord[]>([]);
  const [activeExperimentId, setActiveExperimentId] = useState<string | null>(null);
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const [missionDetails, setMissionDetails] = useState<MissionDetails | null>(null);
  const [sonarStatus, setSonarStatus] = useState<SonarStatusResponse | null>(null);
  const [resilience, setResilience] = useState<ResilienceReport | null>(null);
  const [liveLogs, setLiveLogs] = useState<LiveLogEntry[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [r, exp, m, sonar, logsRes, resReport] = await Promise.all([
        api.getReady(),
        api.getExperiments(),
        api.getMissions(),
        api.getSonarStatus(),
        api.getLogs(60),
        api.getResilience()
      ]);
      setReady(r);
      setExperiments(exp.experiments);
      setActiveExperimentId(exp.activeExperimentId);
      setMissions(m.missions);
      setSonarStatus(sonar);
      setResilience(resReport);
      setLiveLogs(logsRes.logs);
      setSelectedMissionId((prev) => prev ?? m.missions[0]?.missionId ?? null);
      setBannerError(null);
    } catch (err) {
      setBannerError(
        err instanceof Error ? `Control API unreachable: ${err.message}` : "Control API offline"
      );
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    const timer = setInterval(() => void refreshAll(), 5000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  useEffect(() => {
    const source = new EventSource("/api/stream");
    source.addEventListener("telemetry", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as {
          telemetry: TelemetrySnapshot;
          activeExperimentId: string | null;
        };
        setTelemetry(parsed.telemetry);
        setActiveExperimentId(parsed.activeExperimentId);
        setTelemetryHistory((prev) => [...prev.slice(-29), parsed.telemetry]);
      } catch {
        // Ignore parse failure
      }
    });
    return () => source.close();
  }, []);

  useEffect(() => {
    if (!selectedMissionId) {
      setMissionDetails(null);
      return;
    }
    void api
      .getMissionDetails(selectedMissionId)
      .then(setMissionDetails)
      .catch(() => setMissionDetails(null));
  }, [selectedMissionId, missions]);

  const activeExperiment = experiments.find((e) => e.plan.experimentId === activeExperimentId);
  const selectedMission = missions.find((m) => m.missionId === selectedMissionId);

  const handleEmergencyStop = async () => {
    setBusyAction("emergency-stop");
    try {
      await api.emergencyStop();
      await refreshAll();
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearKillSwitch = async () => {
    setBusyAction("clear-kill");
    try {
      await api.clearEmergencyStop();
      await refreshAll();
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartMission = async () => {
    setBusyAction("mission");
    try {
      const res = await api.startMission({ durationHours: 6 });
      setSelectedMissionId(res.missionId);
      await refreshAll();
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunBaseline = async () => {
    setBusyAction("baseline");
    try {
      await api.runBaseline();
      await refreshAll();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#070a10] text-slate-100 antialiased selection:bg-cyan-500/30">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-[#090d16]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_12px_#22d3ee]" />
              <h1 className="font-display text-lg font-bold tracking-tight text-white">
                AFTERSHOCK <span className="text-cyan-400">NIGHTSHIFT CHAOS LAB</span>
              </h1>
            </div>
            <p className="text-xs text-slate-400">
              Break it safely. Understand why. Make it resilient.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {resilience && (
              <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs text-emerald-300">
                RESILIENCE {resilience.scorecard.overallScore}/100 · GRADE{" "}
                {resilience.scorecard.grade}
              </span>
            )}
            <span className="rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-300">
              {ready?.dryRunMode ? "DRY-RUN" : "ARMED"} · {ready?.environment ?? "isolated-docker"}
            </span>
            <button
              onClick={handleEmergencyStop}
              disabled={busyAction !== null || ready?.killSwitchEngaged}
              className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-40"
            >
              <ShieldAlert className="h-4 w-4" />
              {ready?.killSwitchEngaged ? "Kill Switch Active" : "Emergency Stop"}
            </button>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = screen === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setScreen(item.id)}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/40"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {bannerError && (
          <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 font-mono text-xs text-amber-200">
            {bannerError} — Start Control API with{" "}
            <code>npm --workspace=@aftershock/control-api start</code>
          </div>
        )}

        {screen === "mission-control" && (
          <MissionControlScreen
            ready={ready}
            telemetry={telemetry}
            activeExperiment={activeExperiment}
            selectedMission={selectedMission}
            missionDetails={missionDetails}
            resilience={resilience}
            onStartMission={() => void handleStartMission()}
            onRunBaseline={() => void handleRunBaseline()}
            onEmergencyStop={() => void handleEmergencyStop()}
            onClearKillSwitch={() => void handleClearKillSwitch()}
            busyAction={busyAction}
          />
        )}
        {screen === "topology" && (
          <ServiceTopologyScreen
            telemetry={telemetry}
            activeExperiment={activeExperiment}
            resilience={resilience}
          />
        )}
        {screen === "experiments" && (
          <ExperimentLabScreen
            ready={ready}
            experiments={experiments}
            activeExperimentId={activeExperimentId}
            onStartExperiment={async (payload) => {
              await api.startExperiment(payload);
              await refreshAll();
            }}
            onStopExperiment={async (id) => {
              await api.stopExperiment(id);
              await refreshAll();
            }}
          />
        )}
        {screen === "observability" && (
          <LiveObservabilityScreen
            telemetry={telemetry}
            history={telemetryHistory}
            logs={liveLogs}
          />
        )}
        {screen === "incidents" && <IncidentRoomScreen missionDetails={missionDetails} />}
        {screen === "verification" && (
          <RecoveryVerificationScreen missionDetails={missionDetails} sonarStatus={sonarStatus} />
        )}
        {screen === "history" && (
          <MissionHistoryScreen
            missions={missions}
            selectedMissionId={selectedMissionId}
            onSelectMission={setSelectedMissionId}
            onResumeMission={(id) => {
              void api.resumeMission(id).then(() => refreshAll());
            }}
            omegaConfigured={Boolean(ready?.integrations.omega.modelConfigured)}
            missionDetails={missionDetails}
            experiments={experiments}
          />
        )}
        {screen === "report" && (
          <MorningReportScreen selectedMission={selectedMission} missionDetails={missionDetails} />
        )}
      </main>
    </div>
  );
}
