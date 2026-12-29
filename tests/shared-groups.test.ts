import { describe, expect, it } from "vitest";
import { groupSigns } from "../src/renderer/project-sign";
import { arranged, dropOf, headId, type ProjectGroup, sectionsOf } from "../src/shared/groups";
import type { AppState, Project, TabState } from "../src/shared/types";

const group = (id: string): ProjectGroup => ({ id, name: id, icon: "folder", color: "#000000", folded: false });
const project = (id: string, groupId?: string) => ({ id, name: id.toUpperCase(), groupId }) as unknown as Project;
const ids = (list: { id: string }[]) => list.map(({ id }) => id).join(" ");

const groups = [group("g"), group("h")];
const projects = [project("a", "g"), project("b", "g"), project("c", "h"), project("d"), project("e")];

describe("the order of the projects", () => {
  it("goes group after group, and the projects without one come last", () => {
    expect(ids(arranged([...projects].reverse(), groups))).toBe("b a c e d");
    expect(ids(arranged([...projects].reverse(), [group("h"), group("g")]))).toBe("c b a e d");
  });

  it("takes the wanted one within a group and leaves the others", () => {
    expect(ids(arranged(projects, groups, ["b", "a"]))).toBe("b a c d e");
    expect(ids(arranged(projects, groups, ["e", "d"]))).toBe("a b c e d");
  });

  it("puts a project of an unknown group to those without one", () => {
    const lost = [...projects, project("x", "gone")];
    expect(sectionsOf(lost, groups).map((part) => ids(part.projects))).toEqual(["a b", "c", "d e x"]);
    expect(ids(arranged(lost, groups))).toBe("a b c d e x");
  });
});

describe("a dropped project", () => {
  const [g, h, none] = [headId("g"), headId("h"), headId()];

  it("belongs to the group whose row is above it, at its place there", () => {
    expect(dropOf([g, "a", "d", "b", h, "c", none, "e"], "d", projects)).toEqual({
      groupId: "g",
      ids: ["a", "d", "b"],
    });
    expect(dropOf([g, "b", h, "c", "a", none, "d", "e"], "a", projects)).toEqual({ groupId: "h", ids: ["c", "a"] });
  });

  it("leaves its group under the last row", () => {
    expect(dropOf([g, "b", h, "c", none, "d", "a", "e"], "a", projects)).toEqual({
      ...{ groupId: null, ids: ["d", "a", "e"] },
    });
  });

  it("comes last in a folded group, whose projects are not seen", () => {
    expect(dropOf([g, "d", h, "c", none, "e"], "d", projects)).toEqual({ groupId: "g", ids: ["a", "b", "d"] });
  });

  it("only gets a new place if there are no groups", () => {
    expect(dropOf(["e", "d"], "e", [project("d"), project("e")])).toEqual({ groupId: null, ids: ["e", "d"] });
  });
});

describe("the signs of a folded group", () => {
  const tab = (id: string, projectId: string, kind = "chat") => ({ id, projectId, kind, provider: "claude" });
  const app = {
    tabs: [tab("1", "a"), tab("2", "a"), tab("3", "b"), tab("4", "b"), tab("5", "c"), tab("6", "a", "terminal")],
  } as unknown as AppState;
  const signs = (tabStates: Record<string, TabState>, finished: string[] = [], of = ["a", "b"]) =>
    groupSigns(
      { app, tabStates },
      finished,
      projects.filter(({ id }) => of.includes(id)),
    ).map(({ state, tabs, names }) => `${state} ${ids(tabs)}: ${names.join(" ")}`);

  it("tell all that goes on in its projects, the most urgent first", () => {
    const states = { 1: "working", 2: "attention", 3: "idle", 4: "working", 5: "attention", 6: "working" } as const;
    expect(signs(states, ["3"])).toEqual(["attention 2: A", "working 1 4: A B", "finished 3: B"]);
  });

  it("are one sign of rest if no agent is at work, and none without agents", () => {
    expect(signs({ 1: "idle", 2: "exited" })).toEqual(["paused 1 2 3 4: A B"]);
    expect(signs({}, [], ["d"])).toEqual([]);
  });
});
