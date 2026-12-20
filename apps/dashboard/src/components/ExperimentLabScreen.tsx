import { useState } from "react";
import type { ExperimentRecord, ReadinessResponse } from "../api";

interface Props {
  ready: ReadinessResponse | null;
  experiments: ExperimentRecord[];
  activeExperimentId: string | null;
  onStartExperiment: (payload: Record<string, unknown>) => Promise<void>;
  onStopExperiment: (id: string) => Promise<void>;
}

const FAILURE_PRESETS = [
  {
    type: "db-unavailable",
    label: "Database Unavailability",
    defaultTarget: "postgres",
    defaultIntensity: 1,
    unit: "binary"
  },
  {
    type: "api-latency",
    label: "Increased API Latency",
    defaultTarget: "user-service",
    defaultIntensity: 600,
    unit: "ms"
  },
  {
    type: "network-jitter",
    label: "Intermittent Network Failures",
    defaultTarget: "user-service",
    defaultIntensity: 0.5,
    unit: "errorRatio"
  },
  {
    type: "service-restart",
    label: "Service Restart / Unavailability",
    defaultTarget: "user-service",
    defaultIntensity: 1,
    unit: "count"
  },
  {
    type: "resource-pressure",
    label: "CPU & Memory Pressure (Bounded)",
    defaultTarget: "order-service",
    defaultIntensity: 60,
    unit: "cpu%"
  },
  {
    type: "sequential-chain",
    label: "Sequential Multi-Fault Chain",
    defaultTarget: "api-gateway",
    defaultIntensity: 1,
    unit: "chain"
  }
] as const;

export function ExperimentLabScreen({
  ready,
  experiments,
  activeExperimentId,
  onStartExperiment,
  onStopExperiment
}: Props) {
  const [failureType, setFailureType] = useState<string>("api-latency");
  const [targetService, setTargetService] = useState<string>("user-service");
  const [intensity, setIntensity] = useState<number>(600);
  const [durationMs, setDurationMs] = useState<number>(10000);
  const [hypothesis, setHypothesis] = useState<string>(
    "Injected latency on user-service will cascade into order-service timeouts."
  );
  const [dryRun, setDryRun] = useState<boolean>(ready?.dryRunMode ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handlePreset = (type: string) => {
    const preset = FAILURE_PRESETS.find((p) => p.type === type);
    setFailureType(type);
    if (preset) {
      setTargetService(preset.defaultTarget);
      setIntensity(preset.defaultIntensity);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const payload: Record<string, unknown> = {
        targetService,
        failureType,
        intensity: Number(intensity),
        durationMs: Number(durationMs),
        hypothesis,
        dryRun
      };
      if (failureType === "sequential-chain") {
        payload.chainSteps = [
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
        ];
      }
      await onStartExperiment(payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-slate-800 bg-[#0d131f] p-5 lg:col-span-2"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-100">Experiment Configurator</h2>
          <span className="rounded bg-slate-800 px-2.5 py-1 font-mono text-xs text-cyan-300">
            SafetyGuard: {ready?.environment ?? "isolated-docker"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {FAILURE_PRESETS.map((p) => (
            <button
              type="button"
              key={p.type}
              onClick={() => handlePreset(p.type)}
              className={`rounded-lg border p-2.5 text-left text-xs transition ${
                failureType === p.type
                  ? "border-cyan-500 bg-cyan-500/15 text-cyan-200"
                  : "border-slate-800 bg-slate-900/50 text-slate-300 hover:border-slate-700"
              }`}
            >
              <div className="font-semibold">{p.label}</div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-400">{p.type}</div>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block text-xs">
            <span className="text-slate-400">Target Service</span>
            <select
              value={targetService}
              onChange={(e) => setTargetService(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
            >
              <option value="api-gateway">api-gateway</option>
              <option value="user-service">user-service</option>
              <option value="order-service">order-service</option>
              <option value="postgres">postgres</option>
            </select>
          </label>

          <label className="block text-xs">
            <span className="text-slate-400">Intensity</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="10000"
              value={intensity}
              onChange={(e) => setIntensity(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-slate-100"
            />
          </label>

          <label className="block text-xs">
            <span className="text-slate-400">Duration (ms, max 120000)</span>
            <input
              type="number"
              min="500"
              max="120000"
              step="500"
              value={durationMs}
              onChange={(e) => setDurationMs(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-slate-100"
            />
          </label>
        </div>

        <label className="block text-xs">
          <span className="text-slate-400">Hypothesis</span>
          <input
            type="text"
            value={hypothesis}
            onChange={(e) => setHypothesis(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
          />
        </label>

        <label className="flex items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={dryRun}
            onChange={(e) => setDryRun(e.target.checked)}
            className="rounded border-slate-700 bg-slate-900"
          />
          Run in Dry-Run mode (validates SafetyGuard without injecting faults)
        </label>

        {errorMsg && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 font-mono text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={submitting || activeExperimentId !== null || ready?.killSwitchEngaged}
            className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
          >
            {submitting ? "Launching..." : dryRun ? "Run Dry-Run Check" : "Inject Controlled Fault"}
          </button>
          {activeExperimentId && (
            <button
              type="button"
              onClick={() => void onStopExperiment(activeExperimentId)}
              className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
            >
              Stop & Rollback ({activeExperimentId})
            </button>
          )}
        </div>
      </form>

      <div className="rounded-xl border border-slate-800 bg-[#0d131f] p-5">
        <h3 className="text-sm font-semibold text-slate-100">Recent Experiments</h3>
        <div className="mt-3 space-y-2.5">
          {experiments.length === 0 ? (
            <div className="text-xs text-slate-500">No experiments recorded yet.</div>
          ) : (
            experiments.slice(0, 8).map((exp) => (
              <div
                key={exp.plan.experimentId}
                className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-xs"
              >
                <div className="flex items-center justify-between font-mono">
                  <span className="text-cyan-300">{exp.plan.experimentId}</span>
                  <span className="text-slate-400">{exp.state}</span>
                </div>
                <div className="mt-1 text-slate-300">
                  {exp.plan.failureType} → {exp.plan.targetService} ({exp.plan.durationMs}ms)
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
