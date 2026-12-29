import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accountsOf } from "../../src/main/agents";
import { linkFolder, makeFolder, realPath } from "../../src/main/env/folders";
import { claudeProjectKey, hostPath, joinEnv } from "../../src/main/env/paths";
import type { EnvId } from "../../src/shared/types";

let number = 0;

/** Two empty profiles; the name of the second one has a space in it. */
export async function twoProfiles(env: EnvId, root: string, projectPath: string, spelled = (key: string) => key) {
  const [main, profile] = [`main-${++number}`, `second ${number}`].map((name) => joinEnv(env, root, name));
  const key = claudeProjectKey(projectPath);
  const shared = joinEnv(env, main, "projects", key);
  const own = joinEnv(env, profile, "projects", spelled(key));
  const write = async (folder: string, name: string, text: string) => {
    const linked = await realPath(env, folder);
    if (linked === null) await makeFolder(env, folder);
    writeFileSync(join(hostPath(env, linked ?? folder), name), text);
  };
  const read = async (folder: string, name: string) =>
    readFileSync(join(hostPath(env, (await realPath(env, folder)) ?? ""), name), "utf8");
  const share = (backupDir?: string) => accountsOf("claude").share({ env, main, profile, projectPath, backupDir });
  /** Asks first, then agrees. */
  const merge = async () => {
    const offer = await share();
    if (offer.status !== "merge") throw new Error("Nothing was asked");
    return { offer, result: await share(offer.backupDir) };
  };
  return { main, profile, shared, own, write, read, share, merge };
}

/** The same rules for Windows (a unit test) and for WSL (a live test). */
export function describeSharing(env: EnvId, root: string, projectPath: string): void {
  const profiles = () => twoProfiles(env, root, projectPath);

  describe(`shared conversations in ${env}`, () => {
    it("links a profile that has no conversations yet, and again without a change", async () => {
      const { shared, own, write, read, share } = await profiles();
      await write(shared, "a.jsonl", "a");
      expect(await share()).toEqual({ status: "ok" });
      expect(await share()).toEqual({ status: "ok" });
      expect(await read(own, "a.jsonl")).toBe("a");
      await write(own, "b.jsonl", "b");
      expect(await read(shared, "b.jsonl")).toBe("b");
    });

    it("changes nothing before the user agrees to merge, and puts the copy where it has said", async () => {
      const { profile, shared, own, write, read, share } = await profiles();
      await write(shared, "same.jsonl", "main");
      await write(own, "same.jsonl", "second");
      await write(joinEnv(env, own, "memory", "deep"), "note.md", "note");
      const offer = await share();
      if (offer.status !== "merge") throw new Error("Nothing was asked");
      expect(offer).toMatchObject({ files: 2, links: [] });
      expect(await read(own, "same.jsonl")).toBe("second");
      expect(readdirSync(hostPath(env, shared))).toEqual(["same.jsonl"]);

      expect(await share(offer.backupDir)).toEqual({ status: "ok" });
      expect(await read(own, "same.jsonl")).toBe("main");
      expect(await read(joinEnv(env, shared, "memory", "deep"), "note.md")).toBe("note");
      expect(readdirSync(hostPath(env, joinEnv(env, profile, "backups", "ade")))).toHaveLength(1);
      expect(await read(offer.backupDir, "same.jsonl")).toBe("second");
      expect(await read(joinEnv(env, offer.backupDir, "memory", "deep"), "note.md")).toBe("note");
    });

    it("replaces an empty folder without a question", async () => {
      const { shared, own, write, read, share } = await profiles();
      await write(shared, "a.jsonl", "a");
      await makeFolder(env, own);
      expect(await share()).toEqual({ status: "ok" });
      expect(await read(own, "a.jsonl")).toBe("a");
    });

    it("asks about a folder with nothing but a link in it", async () => {
      const { own, write, share, merge } = await profiles();
      const elsewhere = joinEnv(env, root, `memory-${number}`);
      await write(elsewhere, "note.md", "note");
      await makeFolder(env, own);
      await linkFolder(env, elsewhere, joinEnv(env, own, "memory"));
      expect(await share()).toMatchObject({ status: "merge", files: 0, links: ["memory"] });
      const { offer } = await merge();
      expect(await realPath(env, joinEnv(env, offer.backupDir, "memory"))).toBe(await realPath(env, elsewhere));
    });

    /** The app has ended right after it had moved the own folder and copied a part of it. */
    const cutShort = async () => {
      const stage = await profiles();
      const { profile, shared, own, write } = stage;
      const backup = joinEnv(env, profile, "backups", "ade", "copy");
      await write(shared, "a.jsonl", "a");
      await write(backup, "a.jsonl", "a");
      await write(joinEnv(env, backup, "memory"), "b.md", "b");
      const key = own.slice(joinEnv(env, profile, "projects").length + 1);
      await write(joinEnv(env, profile, "backups", "ade"), `${key}.merge`, backup);
      return stage;
    };

    it("finishes a merge that was cut short", async () => {
      const { own, read, share } = await cutShort();
      expect(await share()).toEqual({ status: "ok" });
      expect(await read(joinEnv(env, own, "memory"), "b.md")).toBe("b");
      expect(await share()).toEqual({ status: "ok" });
    });

    it("finishes it also if an agent has made the folder anew, and asks about the new one", async () => {
      const { shared, own, write, read, share, merge } = await cutShort();
      await write(own, "new.jsonl", "new");
      expect(await share()).toMatchObject({ status: "merge", files: 1 });
      expect(await read(joinEnv(env, shared, "memory"), "b.md")).toBe("b");
      await merge();
      expect(await read(shared, "new.jsonl")).toBe("new");
    });

    it("does not touch a link to another place", async () => {
      const { main, profile, own, write, read, share } = await profiles();
      const elsewhere = joinEnv(env, root, `elsewhere-${number}`);
      await write(elsewhere, "x.jsonl", "x");
      await makeFolder(env, joinEnv(env, profile, "projects"));
      await linkFolder(env, elsewhere, own);
      await expect(share(joinEnv(env, profile, "backup"))).rejects.toThrow("a link to another place");
      expect(await read(own, "x.jsonl")).toBe("x");
      expect(existsSync(hostPath(env, joinEnv(env, main, "backups")))).toBe(false);
    });
  });
}

/** What only Windows does. */
export function describeSharingInWindows(root: string): void {
  describe("shared conversations with the habits of Windows", () => {
    it("knows a folder that is written in other letters", async () => {
      const { shared, own, write, read, merge } = await twoProfiles("win", root, "C:\\dev\\x", (key) =>
        key.toLowerCase(),
      );
      await write(own, "a.jsonl", "a");
      expect((await merge()).result).toEqual({ status: "ok" });
      expect(await read(shared, "a.jsonl")).toBe("a");
    });

    it("leaves everything as it was if a conversation is open, and takes its newest state later", async () => {
      const { shared, own, write, read, share, merge } = await twoProfiles("win", root, "C:\\dev\\x");
      await write(own, "a.jsonl", "1\n");
      const open = openSync(join(own, "a.jsonl"), "r");
      try {
        await expect(merge()).rejects.toThrow("conversation folder is in use");
      } finally {
        closeSync(open);
      }
      expect(readdirSync(shared)).toEqual([]);
      expect(await share()).toMatchObject({ status: "merge", files: 1 });
      await write(own, "a.jsonl", "1\n2\n");
      await merge();
      expect(await read(shared, "a.jsonl")).toBe("1\n2\n");
    });

    it("uses the folder a link in the path of the project leads to", async () => {
      const real = join(root, "real project");
      mkdirSync(real);
      await linkFolder("win", real, join(root, "linked"));
      const { main, share } = await twoProfiles("win", root, join(root, "linked"));
      expect(await share()).toEqual({ status: "ok" });
      expect(readdirSync(join(main, "projects"))).toEqual([claudeProjectKey(real)]);
    });
  });
}
