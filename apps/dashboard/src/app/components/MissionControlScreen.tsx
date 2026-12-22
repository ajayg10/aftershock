import type {
  ExperimentRecord,
  MissionDetails,
  MissionSummary,
  ReadinessResponse,
  TelemetrySnapshot
} from "../api";

const OMEGA_AGENTS = [
  { id: "mission-controller", name: "Mission Controller", node: "mission_controller" },
  { id: "scenario-planner", name: "Scenario Planner", node: "scenario_planner" },
  { id: "chaos-operator", name: "Chaos Operator", node: "chaos_operator" },
  { id: "observability-agent", name: "Observability Agent", node: "observability_agent" },
  { id: "incident-commander", name: "Incident Commander", node: "incident_commander" },
  { id: "recovery-engineer", name: "Recovery Engineer (Tirion)", node: "recovery_engineer" },
  { id: "verification-agent", name: "Verification Agent", node: "verification_agent" },
  { id: "morning-reporter", name: "Morning Reporter", node: "morning_reporter" }
];

interface Props {
  ready: ReadinessResponse | null;
  telemetry: TelemetrySnapshot | null;
  activeExperiment: ExperimentRecord | undefined;
  selectedMission: MissionSummary | undefined;
  missionDetails: MissionDetails | null;
  onStartMission: () => void;
  onRunBaseline: () => void;
  onEmergencyStop: () => void;
  onClearKillSwitch: () => void;
  busyAction: string | null;
}

export function MissionControlScreen({
  ready,
  telemetry,
  activeExperiment,
  selectedMission,
  missionDetails,
  onStartMission,
  onRunBaseline,
  onEmergencyStop,
  onClearKillSwitch,
  busyAction
}: Props) {
  const services = telemetry?.services ?? [];
  const allHealthy = services.length > 0 && services.every((s) => s.healthy && s.ready);
  const completedNodes = new Set(selectedMission?.checkpoint?.checkpoint.completedNodeIds ?? []);
  const nextNodes = new Set(selectedMission?.checkpoint?.checkpoint.nextNodeIds ?? []);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-4">
          <div className="text-xs uppercase tracking-wider text-slate-400">Overall Health</div>
          <div className="mt-2 flex items-center gap-2 text-2xl font-semibold">
            <span
              className={`h-3 w-3 rounded-full ${
                allHealthy ? "bg-emerald-400 shadow-[0_0_10px_#34d399]" : "bg-amber-400"
              }`}
            />
            {services.length === 0 ? "Awaiting Stack" : allHealthy ? "Nominal" : "Degraded"}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-400">
            Env: {ready?.environment ?? "isolated-docker"}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-4">
          <div className="text-xs uppercase tracking-wider text-slate-400">Safety Posture</div>
          <div className="mt-2 text-2xl font-semibold">
            {ready?.killSwitchEngaged
              ? "KILL SWITCH ON"
              : ready?.dryRunMode
                ? "Dry-Run Guard"
                : "Armed (Isolated)"}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-400">
            {ready?.dryRunMode ? "CHAOS_ARMED=false" : "CHAOS_ARMED=true"}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-4">
          <div className="text-xs uppercase tracking-wider text-slate-400">Current Experiment</div>
          <div className="mt-2 truncate font-mono text-lg font-semibold text-cyan-300">
            {activeExperiment ? activeExperiment.plan.experimentId : "Idle"}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {activeExperiment
              ? `${activeExperiment.plan.failureType} → ${activeExperiment.plan.targetService}`
              : "No active fault injection"}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-4">
          <div className="text-xs uppercase tracking-wider text-slate-400">Active Mission</div>
          <div className="mt-2 truncate font-mono text-lg font-semibold text-slate-100">
            {selectedMission?.missionId ?? "No Mission Loaded"}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Superstep: {selectedMission?.checkpoint?.checkpoint.superstep ?? "—"} · Logs:{" "}
            {missionDetails?.logs.length ?? 0}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5 lg:col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-100">
                Omega 8-Agent Autonomous Team
              </h2>
              <p className="text-xs text-slate-400">
                Real @future-agi/omega-core workflow supersteps & checkpoint handoffs
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={onRunBaseline}
                disabled={busyAction !== null}
                className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {busyAction === "baseline" ? "Running Baseline..." : "Run Baseline"}
              </button>
              <button
                onClick={onStartMission}
                disabled={busyAction !== null || !ready?.integrations.omega.modelConfigured}
                title={
                  ready?.integrations.omega.modelConfigured
                    ? "Start autonomous mission"
                    : "Configure OMEGA_MODEL_SPEC in .env to run live LLM mission"
                }
                className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busyAction === "mission" ? "Starting..." : "Start Night Shift"}
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {OMEGA_AGENTS.map((agent, idx) => {
              const isDone = completedNodes.has(agent.node);
              const isNext = nextNodes.has(agent.node);
              return (
                <div
                  key={agent.id}
                  className={`flex items-center justify-between rounded-lg border p-3 ${
                    isNext
                      ? "border-cyan-500/60 bg-cyan-500/10"
                      : isDone
                        ? "border-emerald-500/30 bg-emerald-500/5"
                        : "border-slate-800 bg-slate-900/50"
                  }`}
                >
                  <div>
                    <div className="font-mono text-xs text-slate-400">0{idx + 1}</div>
                    <div className="text-sm font-medium text-slate-100">{agent.name}</div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] ${
                      isNext
                        ? "bg-cyan-500/20 text-cyan-300"
                        : isDone
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {isNext ? "queued" : isDone ? "completed" : "standby"}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0d131f] p-5">
          <h2 className="text-lg font-semibold text-slate-100">Sponsor Integrations & Controls</h2>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-3">
              <div>
                <div className="font-medium text-slate-200">Future AGI / Omega</div>
                <div className="font-mono text-slate-400">
                  {ready?.integrations.omega.package ?? "@future-agi/omega-core"}
                </div>
              </div>
              <span
                className={`rounded px-2 py-0.5 font-mono ${
                  ready?.integrations.omega.modelConfigured
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-amber-500/20 text-amber-300"
                }`}
              >
                {ready?.integrations.omega.modelConfigured ? "READY" : "KEY NEEDED"}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-3">
              <div>
                <div className="font-medium text-slate-200">Sonar / Tirion CLI</div>
                <div className="font-mono text-slate-400">
                  {ready?.integrations.tirion.version ?? "Probing binary..."}
                </div>
              </div>
              <span
                className={`rounded px-2 py-0.5 font-mono ${
                  ready?.integrations.tirion.available
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {ready?.integrations.tirion.available ? "ONLINE" : "MISSING"}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 p-3">
              <div>
                <div className="font-medium text-slate-200">SonarQube Cloud</div>
                <div className="font-mono text-slate-400">
                  {ready?.integrations.sonarqubeCloud.projectKey ?? "ajayg10_aftershock"}
                </div>
              </div>
              <span
                className={`rounded px-2 py-0.5 font-mono ${
                  ready?.integrations.sonarqubeCloud.configured
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-amber-500/20 text-amber-300"
                }`}
              >
                {ready?.integrations.sonarqubeCloud.configured ? "CONFIGURED" : "TOKEN NEEDED"}
              </span>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4">
            {ready?.killSwitchEngaged ? (
              <button
                onClick={onClearKillSwitch}
                className="w-full rounded-lg border border-amber-500/50 bg-amber-500/20 py-2.5 text-sm font-semibold text-amber-200 hover:bg-amber-500/30"
              >
                Clear Emergency Kill Switch
              </button>
            ) : (
              <button
                onClick={onEmergencyStop}
                className="w-full rounded-lg bg-rose-600 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rose-900/30 hover:bg-rose-500"
              >
                EMERGENCY STOP (KILL SWITCH)
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
