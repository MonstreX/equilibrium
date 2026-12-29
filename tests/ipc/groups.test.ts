import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { addGroup, placeProjects, removeGroup, reorderGroups, updateGroup } from "../../src/main/ipc/groups";
import { addProject } from "../../src/main/ipc/projects";
import { schemas } from "../../src/main/ipc/schemas";
import { Store } from "../../src/main/store";

let root: string;
let store: Store;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(join(root, "data"), () => undefined);
  for (const name of ["a", "b", "c", "d"]) {
    mkdirSync(join(root, name));
    await addProject(store, { env: "win", path: join(root, name) });
  }
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

const idsOf = (names: string) =>
  [...names].map((name) => store.state.projects.find((one) => one.name === name)?.id ?? "");
const make = (name: string, members: string) =>
  addGroup(store, { name, icon: "star", color: "#112233", projectIds: idsOf(members) });
/** `G:ab H:c d`: the projects with their groups in the order of the sidebar. */
const shown = () => {
  const { groups, projects } = store.state;
  const inside = (groupId?: string) => projects.filter((one) => one.groupId === groupId).map(({ name }) => name);
  const parts = [...groups.map(({ id, name }) => `${name}:${inside(id).join("")}`), inside().join("")];
  // The list itself has the same order.
  const all = [...groups.flatMap(({ id }) => inside(id)), ...inside()];
  expect(projects.map(({ name }) => name)).toEqual(all);
  return parts.join(" ");
};

it("makes groups of projects, also of those from other groups", () => {
  const first = make("G", "bd");
  expect(first).toMatchObject({ name: "G", icon: "star", color: "#112233", folded: false });
  expect(shown()).toBe("G:bd ac");
  make("H", "dc");
  expect(shown()).toBe("G:b H:dc a");
});

it("changes a group: its name, its fold and its projects", () => {
  const { id } = make("G", "ab");
  updateGroup(store, id, { folded: true });
  expect(store.state.groups).toMatchObject([{ name: "G", folded: true }]);
  updateGroup(store, id, { name: "N", projectIds: idsOf("cb") });
  expect(shown()).toBe("N:cb ad");
  expect(store.state.groups).toMatchObject([{ folded: true }]);
});

it("moves projects between the groups and out of them", () => {
  const [g] = [make("G", "ab"), make("H", "c")];
  placeProjects(store, g.id, idsOf("adb"));
  expect(shown()).toBe("G:adb H:c ");
  placeProjects(store, null, idsOf("d"));
  expect(shown()).toBe("G:ab H:c d");
  expect(() => placeProjects(store, "gone", idsOf("d"))).toThrow("Group not found");
});

it("keeps the same project while it moves: other work holds on to it", () => {
  const [before] = store.state.projects;
  const { id } = make("G", "a");
  expect(store.project(before.id)).toBe(before);
  expect(before.groupId).toBe(id);
});

it("sorts the groups with their projects, and removes a group without them", () => {
  const [g, h] = [make("G", "ab"), make("H", "c")];
  reorderGroups(store, [h.id, g.id]);
  expect(shown()).toBe("H:c G:ab d");
  removeGroup(store, h.id);
  expect(shown()).toBe("G:ab cd");
  expect(store.state.projects.filter(({ groupId }) => groupId === h.id)).toEqual([]);
  expect(() => removeGroup(store, h.id)).toThrow("Group not found");
});

it("adds a project to a group, also one that is in the list already", async () => {
  const { id } = make("G", "a");
  mkdirSync(join(root, "e"));
  await addProject(store, { env: "win", path: join(root, "e"), groupId: id });
  await addProject(store, { env: "win", path: join(root, "b"), groupId: id });
  expect(shown()).toBe("G:aeb cd");
  // Without a group nothing changes.
  await addProject(store, { env: "win", path: join(root, "a") });
  expect(shown()).toBe("G:aeb cd");
});

it("takes only names and pictures that are there", () => {
  const right = { name: "G", icon: "star", color: "#112233", projectIds: [] };
  expect(schemas.addGroup.safeParse([right]).success).toBe(true);
  for (const wrong of [{ name: " " }, { icon: "skull" }, { color: "red" }, { folded: true }]) {
    expect(schemas.addGroup.safeParse([{ ...right, ...wrong }]).success, JSON.stringify(wrong)).toBe(false);
  }
  expect(schemas.updateGroup.safeParse(["id", { folded: true }]).success).toBe(true);
  expect(schemas.placeProjects.safeParse([null, ["a"]]).success).toBe(true);
});
