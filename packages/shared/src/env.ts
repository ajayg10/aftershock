import { config as loadDotenv } from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  CONTROL_API_PORT: z.coerce.number().int().min(0).max(65535).default(4100),
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  RUNS_DIR: z.string().min(1).default("./runs"),

  // Safety defaults
  CHAOS_ALLOWED_ENV: z.literal("isolated-docker").default("isolated-docker"),
  CHAOS_ARMED: z
    .string()
    .optional()
    .transform((val) => val === "true"),
  CHAOS_CONTROL_TOKEN: z.string().default("local-dev-chaos-token"),

  // Isolated demo application endpoints (loopback / local Docker only)
  DEMO_GATEWAY_URL: z.string().url().default("http://127.0.0.1:4001"),
  DEMO_USER_SERVICE_URL: z.string().url().default("http://127.0.0.1:4002"),
  DEMO_ORDER_SERVICE_URL: z.string().url().default("http://127.0.0.1:4003"),
  DEMO_CHAOS_PROXY_URL: z.string().url().default("http://127.0.0.1:4000"),
  DEMO_POSTGRES_URL: z.string().default("postgresql://127.0.0.1:5432/aftershock_lab"),

  // Future AGI / Omega model configuration
  OMEGA_MODEL_SPEC: z.string().optional(),
  OMEGA_MODEL_BASE_URL: z.string().optional(),
  OMEGA_MODEL_API_KEY: z.string().optional(),
  OMEGA_MODEL: z.string().optional(),
  OMEGA_REQUESTS_PER_SECOND: z.coerce.number().positive().optional(),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),

  // Sonar / Tirion CLI
  TIRION_BIN: z.string().min(1).default("tirion"),
  TIRION_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),
  TIRION_VORTEX_TOKEN: z.string().optional(),
  TIRION_VORTEX_CLOUD: z.enum(["us", "eu"]).default("us"),
  TIRION_VORTEX_ORGANIZATION: z.string().optional(),
  TIRION_VORTEX_PROJECT: z.string().optional(),

  // SonarQube Cloud
  SONAR_HOST_URL: z.string().url().default("https://sonarcloud.io"),
  SONAR_ORGANIZATION: z.string().optional(),
  SONAR_PROJECT_KEY: z.string().default("ajayg10_aftershock"),
  SONAR_BRANCH: z.string().default("main"),
  SONAR_TOKEN: z.string().optional()
});

export type AppConfig = z.infer<typeof EnvSchema>;

const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

function assertLocalTargetUrl(urlString: string, name: string): void {
  const parsed = new URL(urlString);
  if (!ALLOWED_LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Safety violation: ${name} (${parsed.hostname}) must point to localhost/127.0.0.1 in isolated mode.`
    );
  }
}

export function findRepoRoot(startDir = process.cwd()): string {
  let current = resolve(startDir);
  while (true) {
    const pkgPath = join(current, "package.json");
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { workspaces?: unknown };
        if (Array.isArray(pkg.workspaces)) {
          return current;
        }
      } catch {
        // ignore parse errors
      }
    }
    const parent = dirname(current);
    if (parent === current) {
      return resolve(startDir);
    }
    current = parent;
  }
}

export function loadConfig(options?: { envPath?: string; env?: NodeJS.ProcessEnv }): AppConfig {
  const repoRoot = findRepoRoot();
  if (!options?.env) {
    loadDotenv({ path: options?.envPath ?? resolve(repoRoot, ".env"), quiet: true });
  }
  const source = options?.env ?? process.env;
  const parsed = EnvSchema.parse(source);

  assertLocalTargetUrl(parsed.DEMO_GATEWAY_URL, "DEMO_GATEWAY_URL");
  assertLocalTargetUrl(parsed.DEMO_USER_SERVICE_URL, "DEMO_USER_SERVICE_URL");
  assertLocalTargetUrl(parsed.DEMO_ORDER_SERVICE_URL, "DEMO_ORDER_SERVICE_URL");
  assertLocalTargetUrl(parsed.DEMO_CHAOS_PROXY_URL, "DEMO_CHAOS_PROXY_URL");

  const resolvedRunsDir = isAbsolute(parsed.RUNS_DIR)
    ? parsed.RUNS_DIR
    : resolve(repoRoot, parsed.RUNS_DIR);

  return {
    ...parsed,
    RUNS_DIR: resolvedRunsDir
  };
}

export function redactSecret(value: string | undefined): string {
  if (!value || value.length === 0) return "<unset>";
  if (value.length <= 6) return "***";
  return `${value.slice(0, 3)}***${value.slice(-2)}`;
}
