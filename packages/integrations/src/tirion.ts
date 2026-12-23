import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  CommandSubagentRunner,
  LocalSandbox,
  createShellSubagentProfile
} from "@future-agi/omega-core";
import type { AppConfig, TirionExecutionResult } from "@aftershock/shared";

const execFileAsync = promisify(execFile);

export interface TirionInvokeOptions {
  readonly taskId: string;
  readonly prompt: string;
  readonly workspaceDir: string;
  readonly mode?: "build" | "ask" | "plan";
  readonly resumeSessionId?: string;
  readonly timeoutMs?: number;
}

export interface TirionProbeResult {
  readonly available: boolean;
  readonly binary: string;
  readonly version?: string;
  readonly error?: string;
}

const FORWARDED_ENV_KEYS = [
  "PATH",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "SYSTEMROOT",
  "COMSPEC",
  "PATHEXT",
  "WINDIR",
  "TIRION_HOME",
  "TIRION_SETTINGS_PATH",
  "TIRION_VORTEX_TOKEN",
  "TIRION_VORTEX_CLOUD",
  "TIRION_VORTEX_ORGANIZATION",
  "TIRION_VORTEX_PROJECT",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY"
] as const;

export function collectAllowedTirionEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of FORWARDED_ENV_KEYS) {
    const val = env[key];
    if (typeof val === "string" && val.length > 0) {
      result[key] = val;
    }
  }
  return result;
}

export class TirionWorker {
  private readonly runner = new CommandSubagentRunner();

  constructor(private readonly config: AppConfig) {}

  resolveBinary(): string {
    if (this.config.TIRION_BIN !== "tirion") {
      return this.config.TIRION_BIN;
    }
    if (process.platform === "win32" && process.env.LOCALAPPDATA) {
      const candidate = join(process.env.LOCALAPPDATA, "Programs", "tirion", "tirion.exe");
      if (existsSync(candidate)) {
        return candidate;
      }
    }
    return this.config.TIRION_BIN;
  }

  async probe(): Promise<TirionProbeResult> {
    const binary = this.resolveBinary();
    try {
      const { stdout } = await execFileAsync(binary, ["--version"], {
        timeout: 10_000,
        windowsHide: true
      });
      return {
        available: true,
        binary,
        version: stdout.trim()
      };
    } catch (error) {
      return {
        available: false,
        binary,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  async runTask(options: TirionInvokeOptions): Promise<TirionExecutionResult> {
    const started = Date.now();
    const timeoutMs = options.timeoutMs ?? this.config.TIRION_TIMEOUT_MS;
    const args: string[] = [
      "--prompt",
      options.prompt,
      "--format",
      "result-json",
      "--cd",
      options.workspaceDir,
      "--prompt-permission-mode",
      "fail-on-ask"
    ];

    if (options.mode) {
      args.push("--mode", options.mode);
    }
    if (options.resumeSessionId) {
      args.push("--resume", options.resumeSessionId);
    }

    const profile = createShellSubagentProfile({
      id: `tirion-${options.taskId}`,
      name: "Sonar Tirion Coding Agent",
      command: this.resolveBinary(),
      args,
      cwd: options.workspaceDir,
      env: collectAllowedTirionEnv(process.env),
      timeoutMs
    });

    const sandbox = new LocalSandbox({
      mode: "local",
      root: options.workspaceDir,
      inheritEnv: false
    });

    const result = await this.runner.run({
      task: options.prompt,
      profile,
      sandbox,
      parent: { agentId: "recovery-engineer" },
      timeoutMs
    });

    let parsedJson: { final_text?: string; session_id?: string } | undefined;
    try {
      parsedJson = JSON.parse(result.stdout) as { final_text?: string; session_id?: string };
    } catch {
      parsedJson = undefined;
    }

    const [filesChanged, gitDiff] = await Promise.all([
      captureChangedFiles(options.workspaceDir),
      captureGitDiff(options.workspaceDir)
    ]);

    return {
      taskId: options.taskId,
      exitCode: result.exitCode,
      ...(parsedJson?.session_id ? { sessionId: parsedJson.session_id } : {}),
      finalText: parsedJson?.final_text ?? result.stdout.trim(),
      filesChanged,
      gitDiff,
      durationMs: Date.now() - started,
      succeeded: result.status === "succeeded" && result.exitCode === 0,
      ...(result.status !== "succeeded" ? { errorMessage: result.stderr || result.summary } : {})
    };
  }
}

/**
 * Lists new files that git does not track yet, honouring .gitignore so ignored files are never
 * reported. Paths are relative to `cwd`, use forward slashes and are limited to `pathspec`.
 */
export async function listUntrackedFiles(cwd: string, pathspec: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["ls-files", "--others", "--exclude-standard", "-z", "--", pathspec],
      { cwd, timeout: 10_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }
    );
    return stdout.split("\0").filter((file) => file.length > 0);
  } catch {
    return [];
  }
}

export async function captureChangedFiles(cwd: string): Promise<string[]> {
  try {
    // --untracked-files=all lists each new file instead of collapsing a new directory to `dir/`.
    const { stdout } = await execFileAsync(
      "git",
      ["status", "--porcelain", "--untracked-files=all", "--", "packages"],
      {
        cwd,
        timeout: 10_000,
        windowsHide: true
      }
    );
    return stdout
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => line.slice(3).trim());
  } catch {
    return [];
  }
}

/** Diff of one untracked file against an empty file, so it appears as a new file in the patch. */
async function diffNewFile(cwd: string, file: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["diff", "--no-color", "--no-index", "--", "/dev/null", file],
      { cwd, timeout: 10_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }
    );
    return stdout;
  } catch (error) {
    // `git diff --no-index` exits with 1 when the files differ, which is the expected result here.
    const failure = error as { code?: number; stdout?: string };
    return failure.code === 1 && typeof failure.stdout === "string" ? failure.stdout : "";
  }
}

export async function captureGitDiff(cwd: string): Promise<string> {
  let tracked = "";
  try {
    const { stdout } = await execFileAsync("git", ["diff", "--no-color", "--", "packages"], {
      cwd,
      timeout: 10_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true
    });
    tracked = stdout;
  } catch {
    tracked = "";
  }
  const untracked = await listUntrackedFiles(cwd, "packages");
  const newFileDiffs: string[] = [];
  for (const file of untracked) {
    newFileDiffs.push(await diffNewFile(cwd, file));
  }
  return [tracked, ...newFileDiffs].filter((part) => part.length > 0).join("");
}
