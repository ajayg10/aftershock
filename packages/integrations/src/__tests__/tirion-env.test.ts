import { describe, expect, it } from "vitest";
import { collectAllowedTirionEnv } from "../tirion.js";

describe("collectAllowedTirionEnv", () => {
  it("forwards PATHEXT and WINDIR", () => {
    const result = collectAllowedTirionEnv({
      PATH: "C:\\Windows",
      PATHEXT: ".COM;.EXE;.BAT;.CMD",
      WINDIR: "C:\\Windows"
    });
    expect(result.PATHEXT).toBe(".COM;.EXE;.BAT;.CMD");
    expect(result.WINDIR).toBe("C:\\Windows");
  });

  it("leaves out empty and undefined values", () => {
    const result = collectAllowedTirionEnv({ PATH: "/usr/bin", PATHEXT: "", WINDIR: undefined });
    expect(result).toEqual({ PATH: "/usr/bin" });
    expect("PATHEXT" in result).toBe(false);
  });

  it("does not forward unrelated secret-looking variables", () => {
    const result = collectAllowedTirionEnv({
      PATHEXT: ".EXE",
      AWS_SECRET_ACCESS_KEY: "super-secret",
      GITHUB_TOKEN: "ghp_secret"
    });
    expect(result).toEqual({ PATHEXT: ".EXE" });
    expect(Object.keys(result)).not.toContain("AWS_SECRET_ACCESS_KEY");
    expect(Object.keys(result)).not.toContain("GITHUB_TOKEN");
  });
});
