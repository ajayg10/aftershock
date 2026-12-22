import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listUntrackedFiles } from "@aftershock/integrations";

const execFileAsync = promisify(execFile);

/** The only directory Tirion may change; rollbacks and patch detection never look outside it. */
export const DEMO_APP_PATH = "packages/demo-app";

async function git(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd: repoRoot,
    timeout: 10_000,
    windowsHide: true
  });
  return stdout;
}

/**
 * True when Tirion left a real patch under packages/demo-app: either edits to tracked files or new
 * untracked files that are not git-ignored. A git failure counts as "no patch".
 */
export async function hasDemoAppPatch(repoRoot: string): Promise<boolean> {
  const trackedChanges = await git(repoRoot, ["diff", "--name-only", "--", DEMO_APP_PATH])
    .then((stdout) => stdout.trim().length > 0)
    .catch(() => false);
  if (trackedChanges) {
    return true;
  }
  return (await listUntrackedFiles(repoRoot, DEMO_APP_PATH)).length > 0;
}

/**
 * Discards an unaccepted patch: restores tracked files under packages/demo-app and removes new
 * untracked files there. `git clean` runs without -x, so git-ignored files are kept, and the
 * pathspec keeps every other directory untouched.
 */
export async function rollbackDemoApp(repoRoot: string): Promise<void> {
  await git(repoRoot, ["checkout", "--", DEMO_APP_PATH]).catch(() => undefined);
  await git(repoRoot, ["clean", "-f", "-d", "--", DEMO_APP_PATH]).catch(() => undefined);
}
