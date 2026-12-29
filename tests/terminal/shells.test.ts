import { describe, expect, it } from "vitest";
import { launchShell, pathForShell, placeOf } from "../../src/main/terminal/shells";
import { offeredShells, shellEnv } from "../../src/shared/accounts";

const SCRIPTS = "C:\\app\\it's\\shell";

describe("the shells that a project offers", () => {
  const shells = ["powershell", "cmd", "gitbash", "wsl:Ubuntu"].map((id) => ({ id, name: id, env: shellEnv(id) }));
  const offered = (env: "win" | "wsl:Ubuntu") => offeredShells(shells, { env }).map(({ id }) => id);

  it("are all of them in Windows, and all but cmd in WSL", () => {
    expect(offered("win")).toEqual(["powershell", "cmd", "gitbash", "wsl:Ubuntu"]);
    expect(offered("wsl:Ubuntu")).toEqual(["powershell", "gitbash", "wsl:Ubuntu"]);
  });
});

describe("launchShell", () => {
  it("starts WSL in the translated folder of a Windows project", async () => {
    const { file, args } = await launchShell("wsl:Ubuntu", { env: "win", path: "E:\\dev\\x y" }, SCRIPTS);
    expect(file).toBe("wsl.exe");
    expect(args.slice(0, 5)).toEqual(["-d", "Ubuntu", "--cd", "/mnt/e/dev/x y", "--exec"]);
    expect(args.slice(-4, -1)).toEqual(["/mnt/c/app/it's/shell/ade.bash", "", ""]);
    // Another shell than bash says this.
    expect(args.at(-1)).toContain("start it again");
  });

  it("keeps the folder inside the same distro and uses the home folder in another one", async () => {
    const place = { env: "wsl:Ubuntu", path: "/home/me/x" } as const;
    expect((await launchShell("wsl:Ubuntu", place, SCRIPTS)).args[3]).toBe("/home/me/x");
    const { args } = await launchShell("wsl:Debian", place, SCRIPTS);
    expect(args[3]).toBe("~");
    expect(args.at(-3)).toBe("The project folder cannot be reached from “Debian”: /home/me/x");
  });

  it("keeps a folder on a Windows drive in every distro", async () => {
    const place = { env: "wsl:Ubuntu", path: "/mnt/e/dev/x" } as const;
    expect((await launchShell("wsl:Debian", place, SCRIPTS)).args[3]).toBe("/mnt/e/dev/x");
  });

  it("does not pass a network share to WSL as a path", async () => {
    const { args } = await launchShell("wsl:Debian", { env: "win", path: "\\\\server\\share" }, SCRIPTS);
    expect(args[3]).toBe("~");
    expect(args.at(-3)).toContain("\\\\server\\share");
  });

  it("starts cmd on a drive, and says that it does not work in the network", async () => {
    for (const place of [
      { env: "wsl:Ubuntu", path: "/home/me/x" },
      { env: "win", path: "\\\\server\\share" },
    ] as const) {
      await expect(launchShell("cmd", place, SCRIPTS)).rejects.toThrow("Use PowerShell");
    }
    expect(await launchShell("cmd", { env: "win", path: "E:\\dev" }, SCRIPTS)).toEqual({
      file: "cmd.exe",
      args: [],
      cwd: "E:\\dev",
    });
  });

  it("loads the PowerShell script as text", async () => {
    const { args, cwd } = await launchShell("powershell", { env: "win", path: "E:\\dev" }, SCRIPTS);
    expect(args.at(-1)).toBe(". ([scriptblock]::Create([IO.File]::ReadAllText('C:\\app\\it''s\\shell\\ade.ps1')))");
    expect(cwd).toBe("E:\\dev");
  });

  it("refuses an unknown shell", async () => {
    await expect(launchShell("fish", { env: "win", path: "E:\\dev" }, SCRIPTS)).rejects.toThrow("Unknown shell");
  });
});

describe("the folder of a saved command", () => {
  const windows = { env: "win", path: "E:\\dev\\x" } as const;
  const linux = { env: "wsl:Ubuntu", path: "/home/me/x" } as const;

  it("is inside of the project or a full path, whatever separators it has", () => {
    expect(placeOf("powershell", "web/app", windows)).toEqual({ env: "win", path: "E:\\dev\\x\\web\\app" });
    expect(placeOf("powershell", "E:/dev/y", windows)).toEqual({ env: "win", path: "E:\\dev\\y" });
    expect(placeOf("gitbash", "/e/dev/y", windows)).toEqual({ env: "win", path: "E:\\dev\\y" });
    expect(placeOf("wsl:Ubuntu", "web\\app", linux)).toEqual({ ...linux, path: "/home/me/x/web/app" });
  });

  it("may belong to the other system", () => {
    expect(placeOf("wsl:Ubuntu", "E:\\dev\\y", windows)).toEqual({ env: "win", path: "E:\\dev\\y" });
    expect(placeOf("wsl:Ubuntu", "/srv/y", windows)).toEqual({ env: "wsl:Ubuntu", path: "/srv/y" });
    expect(placeOf("powershell", "/srv/y", linux)).toEqual({ env: "wsl:Ubuntu", path: "/srv/y" });
    expect(placeOf("powershell", "\\\\wsl.localhost\\Ubuntu\\srv", windows)).toEqual({
      env: "wsl:Ubuntu",
      path: "/srv",
    });
  });
});

describe("paths for a shell", () => {
  it("knows where a shell runs", () => {
    expect(shellEnv("wsl:Ubuntu")).toBe("wsl:Ubuntu");
    expect(shellEnv("gitbash")).toBe("win");
  });

  it("writes a Windows path the way the shell reads it", () => {
    expect(pathForShell("wsl:Ubuntu", "C:\\a\\b.png")).toBe("/mnt/c/a/b.png");
    expect(pathForShell("wsl:Ubuntu", "\\\\wsl.localhost\\ubuntu\\home\\a")).toBe("/home/a");
    expect(() => pathForShell("wsl:Debian", "\\\\wsl.localhost\\Ubuntu\\a")).toThrow("cannot be reached");
    expect(pathForShell("gitbash", "C:\\a\\b.png")).toBe("C:/a/b.png");
    expect(pathForShell("powershell", "C:\\a\\b.png")).toBe("C:\\a\\b.png");
  });
});
