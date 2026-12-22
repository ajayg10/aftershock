import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { captureChangedFiles, captureGitDiff, listUntrackedFiles } from "../index.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe", windowsHide: true });
}

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function createRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "aftershock-tirion-git-"));
  tempDirs.push(repo);
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  write(repo, ".gitignore", "*.log\n");
  write(repo, "packages/demo-app/src/a.ts", "export const a = 1;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  return repo;
}

describe("Tirion patch capture includes new untracked files", { timeout: 30_000 }, () => {
  it("puts new files in the diff and the changed-file list, next to tracked edits", async () => {
    const repo = createRepo();
    write(repo, "packages/demo-app/src/a.ts", "export const a = 2;\n");
    write(repo, "packages/demo-app/src/__tests__/new.test.ts", "// brand new test\n");

    const diff = await captureGitDiff(repo);
    expect(diff).toContain("a/packages/demo-app/src/a.ts");
    expect(diff).toContain("diff --git a/packages/demo-app/src/__tests__/new.test.ts");
    expect(diff).toContain("new file mode");
    expect(diff).toContain("+// brand new test");

    const files = await captureChangedFiles(repo);
    expect(files).toContain("packages/demo-app/src/a.ts");
    expect(files).toContain("packages/demo-app/src/__tests__/new.test.ts");
  });

  it("produces a patch that recreates the new file when applied to a clean checkout", async () => {
    const repo = createRepo();
    write(repo, "packages/demo-app/src/__tests__/new.test.ts", "// brand new test\n");
    const diff = await captureGitDiff(repo);

    const patchFile = join(repo, "..", `${repo.split(/[\\/]/).pop()}.patch`);
    writeFileSync(patchFile, diff);
    tempDirs.push(patchFile);
    rmSync(join(repo, "packages/demo-app/src/__tests__"), { recursive: true, force: true });
    git(repo, ["apply", patchFile]);

    const files = await listUntrackedFiles(repo, "packages");
    expect(files).toEqual(["packages/demo-app/src/__tests__/new.test.ts"]);
  });

  it("never reports git-ignored files and ignores untracked files outside packages", async () => {
    const repo = createRepo();
    write(repo, "packages/demo-app/debug.log", "ignored\n");
    write(repo, "scratch.txt", "outside packages\n");

    expect(await captureGitDiff(repo)).toBe("");
    expect(await captureChangedFiles(repo)).toEqual([]);
    expect(await listUntrackedFiles(repo, "packages")).toEqual([]);
  });

  it("returns empty results outside a git repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aftershock-tirion-nogit-"));
    tempDirs.push(dir);
    write(dir, "packages/demo-app/x.ts", "x\n");
    expect(await captureGitDiff(dir)).toBe("");
    expect(await captureChangedFiles(dir)).toEqual([]);
  });
});
