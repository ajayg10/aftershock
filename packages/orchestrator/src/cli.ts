import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { loadConfig } from "@aftershock/shared";
import { MissionOrchestrator } from "./workflow.js";
import { NightShiftRunner } from "./nightshift.js";

async function main() {
  const [command = "help", ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      "mission-id": { type: "string" },
      "duration-hours": { type: "string", default: "6" },
      "max-cycles": { type: "string" },
      objective: { type: "string" },
      "pause-seconds": { type: "string", default: "15" }
    },
    allowPositionals: true
  });

  const config = loadConfig();

  if (command === "start") {
    const durationHours = Number(values["duration-hours"] ?? "6");
    const durationMs = Math.max(1000, durationHours * 60 * 60 * 1000);
    const cyclePauseMs = Math.max(0, Number(values["pause-seconds"] ?? "15") * 1000);
    const maxCycles = values["max-cycles"] ? Number(values["max-cycles"]) : undefined;

    const ac = new AbortController();
    const onSignal = () => ac.abort();
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);

    const runner = new NightShiftRunner(config);
    const summary = await runner.run({
      ...(values["mission-id"] ? { missionId: values["mission-id"] } : {}),
      durationMs,
      cyclePauseMs,
      ...(maxCycles !== undefined ? { maxCycles } : {}),
      ...(values.objective ? { objective: values.objective } : {}),
      signal: ac.signal
    });
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  if (command === "resume") {
    const missionId = values["mission-id"];
    if (!missionId) {
      throw new Error("resume requires --mission-id <id>");
    }
    const orchestrator = new MissionOrchestrator(config, missionId);
    const result = await orchestrator.resumeFromCheckpoint();
    console.log(
      JSON.stringify(
        {
          missionId,
          status: result.status,
          supersteps: result.supersteps
        },
        null,
        2
      )
    );
    return;
  }

  console.log(
    [
      "AFTERSHOCK NightShift CLI",
      "Usage:",
      "  nightshift start [--mission-id <id>] [--duration-hours 6] [--max-cycles N] [--pause-seconds 15] [--objective <text>]",
      "  nightshift resume --mission-id <id>"
    ].join("\n")
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
