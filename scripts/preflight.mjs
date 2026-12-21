import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadConfig, redactSecret } from "../packages/shared/dist/index.js";
import { probeService } from "../packages/demo-app/dist/index.js";
import {
  SonarQubeClient,
  TirionWorker,
  hasOmegaModelConfig
} from "../packages/integrations/dist/index.js";

const execFileAsync = promisify(execFile);

async function checkTirionProviderAuth(binary) {
  try {
    const { stdout, stderr } = await execFileAsync(binary, ["doctor"], {
      timeout: 15_000,
      windowsHide: true
    });
    const combined = `${stdout}\n${stderr}`;
    const hasMissingAuth = /provider is not configured/i.test(combined);
    return !hasMissingAuth;
  } catch {
    return false;
  }
}

async function main() {
  const config = loadConfig();
  const tirion = new TirionWorker(config);
  const sonar = new SonarQubeClient(config);

  const [tirionProbe, gw, usr, ord] = await Promise.all([
    tirion.probe(),
    probeService("api-gateway", config.DEMO_GATEWAY_URL),
    probeService("user-service", config.DEMO_USER_SERVICE_URL),
    probeService("order-service", config.DEMO_ORDER_SERVICE_URL)
  ]);

  const tirionAuthed = tirionProbe.available
    ? await checkTirionProviderAuth(tirionProbe.binary)
    : false;
  const omegaOk = hasOmegaModelConfig(config);
  const sonarOk = sonar.isConfigured();

  const checks = [
    {
      name: "Node.js >= 22.18",
      ok: Number(process.versions.node.split(".")[0]) >= 22,
      detail: `v${process.versions.node}`
    },
    {
      name: "Safety Isolation",
      ok: config.CHAOS_ALLOWED_ENV === "isolated-docker",
      detail: `env=${config.CHAOS_ALLOWED_ENV}, CHAOS_ARMED=${config.CHAOS_ARMED}`
    },
    {
      name: "Demo Stack (Docker)",
      ok: gw.ready && usr.ready && ord.ready,
      detail: `gateway=${gw.ready}, user=${usr.ready}, order=${ord.ready}`
    },
    {
      name: "Omega LLM Provider",
      ok: omegaOk,
      detail: omegaOk
        ? `spec=${config.OMEGA_MODEL_SPEC || config.OMEGA_MODEL}`
        : "Set OMEGA_MODEL_SPEC + provider key in .env"
    },
    {
      name: "Tirion CLI Binary",
      ok: tirionProbe.available,
      detail: tirionProbe.available ? tirionProbe.version : tirionProbe.error
    },
    {
      name: "Tirion Provider Auth",
      ok: tirionAuthed,
      detail: tirionAuthed
        ? "Authenticated"
        : "Run `tirion auth` (or set provider credentials) before autonomous fixes"
    },
    {
      name: "SonarQube Cloud",
      ok: sonarOk,
      detail: sonarOk
        ? `org=${config.SONAR_ORGANIZATION}, project=${config.SONAR_PROJECT_KEY}, token=${redactSecret(config.SONAR_TOKEN)}`
        : "Set SONAR_TOKEN and SONAR_ORGANIZATION in .env"
    }
  ];

  console.log("\nAFTERSHOCK — Preflight Doctor\n");
  for (const c of checks) {
    const icon = c.ok ? "[PASS]" : "[TODO]";
    console.log(`${icon} ${c.name.padEnd(22)} ${c.detail}`);
  }
  console.log("");

  if (checks.some((c) => !c.ok)) {
    process.exitCode = 1;
  }
}

await main();
