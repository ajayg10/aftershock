import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hasDemoAppPatch, rollbackDemoApp } from "../demo-app-git.js";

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

/** Temporary git repo with a tracked demo-app file, a tracked file elsewhere and a .gitignore. */
function createRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "aftershock-git-"));
  tempDirs.push(repo);
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  write(repo, ".gitignore", "*.log\n");
  write(repo, "packages/demo-app/src/a.ts", "export const a = 1;\n");
  write(repo, "packages/other/keep.ts", "export const keep = 1;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  return repo;
}

describe("demo-app patch detection", { timeout: 30_000 }, () => {
  it("is false for a clean tree", async () => {
    expect(await hasDemoAppPatch(createRepo())).toBe(false);
  });

  it("is true when only a new untracked file was added under packages/demo-app", async () => {
    const repo = createRepo();
    write(repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");
    expect(await hasDemoAppPatch(repo)).toBe(true);
  });

  it("is true when a tracked file was edited", async () => {
    const repo = createRepo();
    write(repo, "packages/demo-app/src/a.ts", "export const a = 2;\n");
    expect(await hasDemoAppPatch(repo)).toBe(true);
  });

  it("ignores git-ignored files and files outside packages/demo-app", async () => {
    const repo = createRepo();
    write(repo, "packages/demo-app/debug.log", "ignored\n");
    write(repo, "packages/other/new.ts", "outside\n");
    expect(await hasDemoAppPatch(repo)).toBe(false);
  });

  it("is false outside a git repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aftershock-nogit-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "packages/demo-app"), { recursive: true });
    writeFileSync(join(dir, "packages/demo-app/x.ts"), "x");
    expect(await hasDemoAppPatch(dir)).toBe(false);
  });
});

describe("demo-app rollback", { timeout: 30_000 }, () => {
  it("removes new untracked files, restores edits, and leaves ignored and outside files alone", async () => {
    const repo = createRepo();
    write(repo, "packages/demo-app/src/a.ts", "export const a = 99;\n");
    write(repo, "packages/demo-app/src/__tests__/new.test.ts", "// new test\n");
    write(repo, "packages/demo-app/debug.log", "ignored\n");
    write(repo, "packages/other/untracked.ts", "outside\n");
    write(repo, "packages/other/keep.ts", "export const keep = 2;\n");
    write(repo, "notes.txt", "root level\n");

    await rollbackDemoApp(repo);

    expect(readFileSync(join(repo, "packages/demo-app/src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n"
    );
    expect(existsSync(join(repo, "packages/demo-app/src/__tests__/new.test.ts"))).toBe(false);
    // The ignored file must survive.
    expect(existsSync(join(repo, "packages/demo-app/debug.log"))).toBe(true);
    // Nothing outside packages/demo-app is touched, tracked edits and untracked files alike.
    expect(readFileSync(join(repo, "packages/other/keep.ts"), "utf8")).toBe(
      "export const keep = 2;\n"
    );
    expect(existsSync(join(repo, "packages/other/untracked.ts"))).toBe(true);
    expect(existsSync(join(repo, "notes.txt"))).toBe(true);
    expect(await hasDemoAppPatch(repo)).toBe(false);
  });

  it("does not throw when the directory is not a git repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aftershock-nogit-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "packages/demo-app"), { recursive: true });
    writeFileSync(join(dir, "packages/demo-app/x.ts"), "x");
    await expect(rollbackDemoApp(dir)).resolves.toBeUndefined();
    expect(existsSync(join(dir, "packages/demo-app/x.ts"))).toBe(true);
  });
});
