import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { host } from "../../src/main/env/host";
import { FileDesk } from "../../src/main/ipc/files";
import { Store } from "../../src/main/store";

const startProgram = vi.hoisted(() => vi.fn(async (_file: string, _args: string[]) => undefined));
vi.mock("../../src/main/env/run", async (original) => ({ ...(await original<object>()), startProgram }));

it("opens a file in the program of the settings, or in the one the app finds", async () => {
  const root = mkdtempSync(join(tmpdir(), "ade-files-"));
  const store = new Store(join(root, "data"), () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  writeFileSync(join(root, "a.txt"), "a");
  const { openInEditor } = new FileDesk(store, { look: vi.fn() }).handlers();
  await openInEditor("p", "a.txt");
  expect(startProgram.mock.lastCall?.[0]).toBe(host.editor());
  store.state.settings.editor = "C:\\tools\\edit.exe";
  await openInEditor("p", "a.txt");
  expect(startProgram.mock.lastCall?.[0]).toBe("C:\\tools\\edit.exe");
  expect(startProgram.mock.lastCall?.[1]).toHaveLength(1);

  store.state.settings.editor = "";
  const editor = vi.spyOn(host, "editor").mockReturnValue(undefined);
  startProgram.mockClear();
  await expect(openInEditor("p", "a.txt")).rejects.toThrow("Program for “Open in editor”");
  expect(startProgram).not.toHaveBeenCalled();
  editor.mockRestore();
  store.flush();
  rmSync(root, { recursive: true, force: true });
});
