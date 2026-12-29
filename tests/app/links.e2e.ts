import { afterAll, expect, it } from "vitest";
import { linkFolder } from "../../src/main/env/folders";
import { claudeProjectKey } from "../../src/main/env/paths";
import type { EnvId } from "../../src/shared/types";
import { describeSharing, twoProfiles } from "../accounts/share-cases";
import { inLinux, LINUX } from "./harness";

const env: EnvId = LINUX;
const root = inLinux("mktemp -d /tmp/ade-links-XXXXXX");
afterAll(() => {
  inLinux(`rm -rf ${root}`);
});

// The same cases for Windows are in `tests/accounts/links.test.ts`.
describeSharing(env, root, "/home/me/x");

it("keeps the rights of the files and works with a profile behind a link", async () => {
  const { main, shared, own, write, merge } = await twoProfiles(env, root, "/home/me/y");
  inLinux(`mkdir -p ${root}/dotfiles && ln -s ${root}/dotfiles ${main}`);
  await write(own, "a.jsonl", "a");
  inLinux(`chmod 600 '${own}/a.jsonl'`);
  expect((await merge()).result).toEqual({ status: "ok" });
  expect(inLinux(`stat -c %a ${shared} ${shared}/a.jsonl`)).toBe("700\n600");
});

it("uses the folder a link in the path of a WSL project leads to", async () => {
  inLinux(`mkdir ${root}/real`);
  await linkFolder(env, `${root}/real`, `${root}/linked`);
  const { main, share } = await twoProfiles(env, root, `${root}/linked`);
  expect(await share()).toEqual({ status: "ok" });
  expect(inLinux(`ls ${main}/projects`)).toBe(claudeProjectKey(`${root}/real`));
});
