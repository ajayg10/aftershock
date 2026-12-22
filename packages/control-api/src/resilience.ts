import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { FailureType, SonarQualityGateReport, TargetService } from "@aftershock/shared";
import type { ExperimentRecord } from "@aftershock/chaos-engine";
import type { ObservationPacket } from "@aftershock/observability";
import type { VerificationGateResult } from "@aftershock/orchestrator";

interface StoredIncidentSummary {
  readonly experimentId?: string;
  readonly actionRequired?: boolean;
}

export const MATRIX_SERVICES: readonly TargetService[] = [
  "api-gateway",
  "user-service",
  "order-service",
  "postgres"
];

export const MATRIX_FAULTS: readonly FailureType[] = [
  "db-unavailable",
  "api-latency",
  "network-jitter",
  "service-restart",
  "resource-pressure",
  "sequential-chain"
];

export type VectorCellStatus =
  "VERIFIED_RESILIENT" | "ROLLED_BACK" | "INCIDENT_DETECTED" | "UNTESTED" | "NOT_APPLICABLE";

export function isApplicable(service: TargetService, fault: FailureType): boolean {
  if (fault === "db-unavailable") return service === "postgres";
  if (fault === "sequential-chain") return service === "api-gateway";
  if (fault === "service-restart") return true;
  return service !== "postgres";
}

export interface FaultVectorCell {
  readonly service: TargetService;
  readonly failureType: FailureType;
  readonly status: VectorCellStatus;
  readonly experimentCount: number;
  readonly latestExperimentId: string | null;
  readonly avgErrorRate: number | null;
  readonly maxP95LatencyMs: number | null;
  readonly avgRecoveryTimeMs: number | null;
  readonly lastTestedAt: string | null;
}

export interface ResilienceScoreBreakdown {
  readonly overallScore: number;
  readonly grade: "A+" | "A" | "B" | "C" | "D";
  readonly faultCoveragePts: number;
  readonly recoveryPts: number;
  readonly dataIntegrityPts: number;
  readonly verificationAndSonarPts: number;
  readonly testedVectors: number;
  readonly totalVectors: number;
  readonly totalExperiments: number;
  readonly verifiedRecoveries: number;
}

export interface ResilienceReport {
  readonly generatedAt: string;
  readonly scorecard: ResilienceScoreBreakdown;
  readonly matrix: readonly FaultVectorCell[];
}

export interface OmegaMemoryEntryView {
  readonly id: string;
  readonly scope: string;
  readonly agentId: string | null;
  readonly content: string;
  readonly tags: readonly string[];
  readonly importance: number;
  readonly createdAt: string;
}

const SAFE_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export function isSafeResourceId(id: string): boolean {
  return SAFE_ID_PATTERN.test(id) && !id.includes("..");
}

function safeReadJson<T>(filePath: string): T | null {
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function computeGrade(score: number): "A+" | "A" | "B" | "C" | "D" {
  if (score >= 90) return "A+";
  if (score >= 80) return "A";
  if (score >= 70) return "B";
  if (score >= 60) return "C";
  return "D";
}

function collectMissionArtifacts(missionsDir: string): {
  incidentsByExp: Map<string, StoredIncidentSummary>;
  verifications: VerificationGateResult[];
} {
  const incidentsByExp = new Map<string, StoredIncidentSummary>();
  const verifications: VerificationGateResult[] = [];
  if (!existsSync(missionsDir)) {
    return { incidentsByExp, verifications };
  }

  for (const dirEntry of readdirSync(missionsDir, { withFileTypes: true })) {
    if (!dirEntry.isDirectory()) continue;
    const mDir = join(missionsDir, dirEntry.name);

    const incDir = join(mDir, "incidents");
    if (existsSync(incDir)) {
      for (const f of readdirSync(incDir)) {
        if (!f.endsWith(".json")) continue;
        const inc = safeReadJson<StoredIncidentSummary>(join(incDir, f));
        if (inc?.experimentId) incidentsByExp.set(inc.experimentId, inc);
      }
    }

    const verDir = join(mDir, "verifications");
    if (existsSync(verDir)) {
      for (const f of readdirSync(verDir)) {
        if (!f.endsWith(".json")) continue;
        const ver = safeReadJson<VerificationGateResult>(join(verDir, f));
        if (ver?.taskId) verifications.push(ver);
      }
    }
  }
  return { incidentsByExp, verifications };
}

export function computeResilienceReport(
  runsDir: string,
  sonarReport?: Pick<SonarQualityGateReport, "status"> | null
): ResilienceReport {
  const expDir = join(runsDir, "experiments");
  const obsDir = join(runsDir, "observations");
  const missionsDir = join(runsDir, "missions");

  const experiments: ExperimentRecord[] = [];
  if (existsSync(expDir)) {
    for (const f of readdirSync(expDir)) {
      if (!f.endsWith(".json")) continue;
      const rec = safeReadJson<ExperimentRecord>(join(expDir, f));
      if (rec?.plan?.experimentId) experiments.push(rec);
    }
  }

  const obsByExp = new Map<string, ObservationPacket>();
  if (existsSync(obsDir)) {
    for (const f of readdirSync(obsDir)) {
      if (!f.endsWith(".json")) continue;
      const obs = safeReadJson<ObservationPacket>(join(obsDir, f));
      if (obs?.experimentId) obsByExp.set(obs.experimentId, obs);
    }
  }

  const { incidentsByExp, verifications } = collectMissionArtifacts(missionsDir);

  const matrix: FaultVectorCell[] = [];
  let testedVectors = 0;

  for (const service of MATRIX_SERVICES) {
    for (const failureType of MATRIX_FAULTS) {
      if (!isApplicable(service, failureType)) {
        matrix.push({
          service,
          failureType,
          status: "NOT_APPLICABLE",
          experimentCount: 0,
          latestExperimentId: null,
          avgErrorRate: null,
          maxP95LatencyMs: null,
          avgRecoveryTimeMs: null,
          lastTestedAt: null
        });
        continue;
      }

      const matching = experiments
        .filter((e) => e.plan.targetService === service && e.plan.failureType === failureType)
        .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

      if (matching.length === 0) {
        matrix.push({
          service,
          failureType,
          status: "UNTESTED",
          experimentCount: 0,
          latestExperimentId: null,
          avgErrorRate: null,
          maxP95LatencyMs: null,
          avgRecoveryTimeMs: null,
          lastTestedAt: null
        });
        continue;
      }

      testedVectors += 1;
      const latest = matching[matching.length - 1]!;
      const matchingObs = matching
        .map((e) => obsByExp.get(e.plan.experimentId))
        .filter((o): o is ObservationPacket => Boolean(o));

      const avgErrorRate =
        matchingObs.length > 0
          ? Number(
              (
                matchingObs.reduce((acc, o) => acc + o.workload.errorRate, 0) / matchingObs.length
              ).toFixed(4)
            )
          : null;
      const maxP95LatencyMs =
        matchingObs.length > 0
          ? Number(Math.max(...matchingObs.map((o) => o.workload.latencyMs.p95)).toFixed(2))
          : null;
      const recTimes = matchingObs
        .map((o) => o.recoveryTimeMs)
        .filter((ms): ms is number => typeof ms === "number");
      const avgRecoveryTimeMs =
        recTimes.length > 0
          ? Math.round(recTimes.reduce((a, b) => a + b, 0) / recTimes.length)
          : null;

      const latestInc = incidentsByExp.get(latest.plan.experimentId);
      const latestObs = obsByExp.get(latest.plan.experimentId);
      let cellVerification: VerificationGateResult | undefined;
      let cellVerificationStartedAt = "";
      for (const v of verifications) {
        const owner = matching
          .filter((e) => {
            if (v.experimentId) return e.plan.experimentId === v.experimentId;
            const stem = e.plan.experimentId.replace(/^exp-/, "").replace(/-verify$/, "");
            return stem.length > 0 && v.taskId.includes(stem);
          })
          .at(-1);
        if (owner && owner.startedAt >= cellVerificationStartedAt) {
          cellVerification = v;
          cellVerificationStartedAt = owner.startedAt;
        }
      }

      let status: VectorCellStatus = "ROLLED_BACK";
      if ((latestObs?.workload.errorRate ?? 0) > 0 || latestInc?.actionRequired === true) {
        status = "INCIDENT_DETECTED";
      } else if (cellVerification?.verified === true) {
        status = "VERIFIED_RESILIENT";
      }

      matrix.push({
        service,
        failureType,
        status,
        experimentCount: matching.length,
        latestExperimentId: latest.plan.experimentId,
        avgErrorRate,
        maxP95LatencyMs,
        avgRecoveryTimeMs,
        lastTestedAt: latest.endedAt ?? latest.startedAt
      });
    }
  }

  const allObs = [...obsByExp.values()];
  const recoveredObs = allObs.filter((o) => o.autoRecovered).length;
  const integrityOkObs = allObs.filter((o) => o.dataIntegrity.ok).length;
  const verifiedRecoveries = verifications.filter((v) => v.verified).length;

  const totalVectors = matrix.filter((c) => c.status !== "NOT_APPLICABLE").length;
  const faultCoveragePts = Number(((testedVectors / totalVectors) * 25).toFixed(1));
  const recoveryPts =
    allObs.length > 0
      ? Number(((recoveredObs / allObs.length) * 25).toFixed(1))
      : experiments.some((e) => e.rollbackVerified)
        ? 20
        : 0;
  const dataIntegrityPts =
    allObs.length > 0 ? Number(((integrityOkObs / allObs.length) * 25).toFixed(1)) : 0;

  const verificationRatio =
    verifications.length > 0 ? verifiedRecoveries / verifications.length : 0.5;
  const sonarPts = sonarReport?.status === "OK" ? 10 : sonarReport?.status === "ERROR" ? 4 : 6;
  const verificationAndSonarPts = Number((verificationRatio * 15 + sonarPts).toFixed(1));

  const overallScore = Math.min(
    100,
    Math.round(faultCoveragePts + recoveryPts + dataIntegrityPts + verificationAndSonarPts)
  );

  return {
    generatedAt: new Date().toISOString(),
    scorecard: {
      overallScore,
      grade: computeGrade(overallScore),
      faultCoveragePts,
      recoveryPts,
      dataIntegrityPts,
      verificationAndSonarPts,
      testedVectors,
      totalVectors,
      totalExperiments: experiments.length,
      verifiedRecoveries
    },
    matrix
  };
}

export function readOmegaMissionMemory(missionDir: string, limit = 25): OmegaMemoryEntryView[] {
  const dbPath = join(missionDir, "memory.sqlite");
  if (!existsSync(dbPath)) {
    const exported = safeReadJson<OmegaMemoryEntryView[]>(join(missionDir, "memory.json"));
    return Array.isArray(exported)
      ? exported.slice(0, Math.max(1, Math.min(100, Math.trunc(limit))))
      : [];
  }

  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)));
    const rows = db
      .prepare(
        "SELECT id, scope, agent_id, content, tags_json, importance, created_at FROM omega_memory ORDER BY created_at DESC LIMIT ?"
      )
      .all(bounded) as Array<{
      id: string;
      scope: string;
      agent_id: string | null;
      content: string;
      tags_json: string;
      importance: number;
      created_at: string;
    }>;

    return rows.map((row) => {
      let tags: string[] = [];
      try {
        const parsed = JSON.parse(row.tags_json) as unknown;
        if (Array.isArray(parsed)) {
          tags = parsed.map(String);
        }
      } catch {
        tags = [];
      }
      return {
        id: row.id,
        scope: row.scope,
        agentId: row.agent_id,
        content: row.content,
        tags,
        importance: row.importance,
        createdAt: row.created_at
      };
    });
  } catch {
    return [];
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close error
    }
  }
}
