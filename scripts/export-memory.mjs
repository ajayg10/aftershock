import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../packages/shared/dist/index.js";
import { readOmegaMissionMemory } from "../packages/control-api/dist/resilience.js";

const missionsDir = join(loadConfig().RUNS_DIR, "missions");

if (existsSync(missionsDir)) {
  for (const entry of readdirSync(missionsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(missionsDir, entry.name);
    if (!existsSync(join(dir, "memory.sqlite"))) continue;
    const entries = readOmegaMissionMemory(dir, 100);
    writeFileSync(join(dir, "memory.json"), JSON.stringify(entries, null, 2));
    console.log(`${entry.name}: exported ${entries.length} memory entries`);
  }
}
