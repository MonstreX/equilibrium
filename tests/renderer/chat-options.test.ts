import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AcpOptions } from "../../src/main/agents/acp/options";
import { setLanguage } from "../../src/shared/texts";
import type { ChatInfo } from "../../src/shared/types";

vi.stubGlobal("window", { ade: { invoke: vi.fn() } });
const { Permissions } = await import("../../src/renderer/chat/ChatOptions");
const { Models } = await import("../../src/renderer/chat/Chooser");

const START: ChatInfo = { tabId: "t", status: "idle", models: [], permissionMode: "", modes: [], commands: [] };
const labels = (info: Partial<ChatInfo>) => {
  setLanguage("en");
  const shown = { ...START, ...info };
  const parts = [
    createElement(Models, { info: shown }),
    createElement(Permissions, { info: shown, provider: "opencode" }),
  ];
  const html = parts.map((part) => renderToStaticMarkup(part)).join("");
  return [...html.matchAll(/aria-label="([^"]+)"/g)].map(([, label]) => label);
};

it("offers only what the agent leaves to choose", () => {
  // Not told yet.
  expect(labels({})).toEqual(["Model"]);
  const options = new AcpOptions();
  expect(labels(options.info)).toEqual([]);
  options.tell({ modes: { currentModeId: "a", availableModes: [{ id: "a", name: "A" }] } });
  expect(labels(options.info)).toEqual(["Permissions"]);
  const effort = { id: "e", category: "thought_level", type: "select", currentValue: "low" };
  const choices = ["low", "high"].map((value) => ({ value, name: value }));
  options.tell({ configOptions: [{ ...effort, options: [{ group: "g", name: "G", options: choices }] }] });
  // There is an effort to choose, though no model has a name.
  expect(options.info).toMatchObject({ efforts: ["low", "high"], effort: "low", models: [] });
  expect(labels(options.info)).toEqual(["Effort", "Permissions"]);
});
