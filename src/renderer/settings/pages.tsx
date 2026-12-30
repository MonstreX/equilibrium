import { aboutAgent, PROVIDERS } from "@shared/agents";
import { ARRANGEMENTS, partsOf } from "@shared/arrangement";
import { THEMES } from "@shared/defaults";
import { LANGUAGES, type Texts, t } from "@shared/texts";
import { namesOfModes } from "@shared/texts/names";
import type { ProviderId } from "@shared/types";
import { UPDATE_PERIODS } from "@shared/updates";
import { agreesToEverything } from "../chat/ChatOptions";
import { onLinux } from "../host";
import { useView } from "../state";
import { Accounts } from "./Accounts";
import { AgentChecks } from "./AgentChecks";
import { check, choice, type Item, number } from "./controls";
import { Distros } from "./Distros";
import { EditorChoice } from "./EditorChoice";
import { Keys, keyWords } from "./Keys";
import { OwnAgents } from "./OwnAgents";
import { sectionLook } from "./SectionLook";
import { sound, volume } from "./Sound";
import { TextIndex } from "./TextIndex";
import { colorWords, ThemeColors } from "./ThemeColors";
import { USAGE_NAMES, UsagePlaces, usageWords } from "./UsagePlaces";
import { hintOf, nameOf } from "./words";

export type PageId = keyof Texts["settings"]["pages"];

const languages = () => LANGUAGES.map(({ id, name }) => ({ value: id, name, lang: id }));
const themes = () => [
  { value: "system", name: t().appearance.asSystem },
  ...[...THEMES, ...(useView.getState().app?.settings.customThemes ?? [])].map(({ id, name }) => ({ value: id, name })),
];

/** The rights of a new chat. The agent's own settings come first: they are what happens without a choice. */
function usualMode(provider: ProviderId): Item[] {
  const { modeSetting, modes, followsSettings } = aboutAgent(provider);
  // The modes of the others are known only while they run.
  if (!modeSetting) return [];
  const named = () => namesOfModes(provider);
  const own = followsSettings ? modes[0] : undefined;
  const choices = () => [
    { value: "", name: own ? named()[own] : t().chat.asInAgent },
    ...modes.filter((id) => id !== own).map((value) => ({ value, name: named()[value] })),
  ];
  return [choice(modeSetting, choices, agreed)];
}
const agreed = async (mode: unknown) => mode !== "bypassPermissions" || agreesToEverything();

const ALL_PAGES: { id: PageId; items: Item[] }[] = [
  {
    id: "general",
    items: [
      choice("language", languages),
      choice("confirmClose", () => [
        { value: "always", name: t().settings.always },
        { value: "busy", name: t().settings.whenBusy },
        { value: "never", name: t().settings.never },
      ]),
      check("copyOnSelect"),
      check("leftHidden", false),
      check("rightHidden", false),
      check("statusBar"),
      { id: "usage", names: USAGE_NAMES, draw: () => <UsagePlaces />, wide: true, words: usageWords },
      choice("arrangement", () =>
        ARRANGEMENTS.map((value) => ({
          value,
          name: partsOf(value)
            .map((part) => t().settings.parts[part])
            .join(" · "),
        })),
      ),
      choice("updateCheck", () => UPDATE_PERIODS.map((value) => ({ value, name: t().settings.updatePeriods[value] }))),
    ],
  },
  {
    id: "appearance",
    items: [
      choice("theme", themes),
      { id: "colors", names: [], draw: () => <ThemeColors />, wide: true, words: colorWords },
      sectionLook("interfaceLook", "interface"),
      sectionLook("chatLook", "chat"),
      sectionLook("terminalLook", "terminal"),
      sectionLook("editorLook", "editor"),
      number("lineHeight", { min: 1, max: 2, step: 0.05 }),
    ],
  },
  {
    id: "chat",
    items: [
      choice("sendWith", () => [
        { value: "enter", name: "Enter" },
        { value: "ctrlEnter", name: "Ctrl+Enter" },
      ]),
      check("followAnswer"),
      check("foldActions"),
      check("openEdits"),
      check("showThoughts"),
      check("searchTexts"),
      { id: "textIndex", names: [], draw: (field) => <TextIndex id={field} />, asks: true },
    ],
  },
  {
    id: "terminal",
    items: [
      check("commandField"),
      check("pasteWarning"),
      {
        id: "hiddenDistros",
        names: ["hiddenDistros"],
        draw: () => <Distros />,
        wide: true,
        asks: true,
        onlyWindows: true,
      },
    ],
  },
  {
    id: "agents",
    items: [
      { id: "agentsOff", names: ["agentsOff"], draw: () => <AgentChecks />, wide: true },
      { id: "ownAgents", names: ["ownAgents"], draw: () => <OwnAgents />, wide: true },
      ...PROVIDERS.flatMap(usualMode),
      check("resumeSessions"),
      check("agentTasks"),
    ],
  },
  { id: "accounts", items: [{ id: "accounts", names: [], draw: () => <Accounts />, wide: true, asks: true }] },
  { id: "browser", items: [check("localLinks"), check("agentBrowser")] },
  {
    id: "files",
    items: [
      choice("fileIcons", () => [
        { value: "jetbrains", name: "JetBrains" },
        { value: "material", name: "Material" },
        { value: "mono", name: t().settings.monoIcons },
        { value: "none", name: t().settings.noIcons },
      ]),
      choice("diffColumns", () => [
        { value: 1, name: t().settings.oneColumn },
        { value: 2, name: t().settings.twoColumns },
      ]),
      check("wrapLines"),
      choice("markdownSource", () => [
        { value: false, name: t().settings.formatted },
        { value: true, name: t().settings.source },
      ]),
      { id: "editor", names: ["editor"], draw: (field) => <EditorChoice id={field} /> },
    ],
  },
  {
    id: "notifications",
    items: [
      sound("soundAsk"),
      sound("soundDone"),
      volume,
      { ...check("taskbarBadge"), onlyWindows: true },
      check("taskbarFlash"),
      check("notifyAttention"),
      check("notifyDone"),
    ],
  },
  { id: "keys", items: [{ id: "keys", names: [], draw: () => <Keys />, wide: true, words: keyWords }] },
];

/** Without those that have nothing to change on this computer. */
export const PAGES = ALL_PAGES.map(({ id, items }) => ({
  id,
  items: items.filter(({ onlyWindows }) => !onlyWindows || !onLinux()),
}));

const textsOf = ({ id, words }: Item): string[] => [nameOf(id), hintOf(id), ...(words?.() ?? [])];

/** The settings that have every one of these words, with their pages. The name of a page finds all it holds. */
export function findSettings(query: string): typeof PAGES {
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  return PAGES.map(({ id, items }) => ({
    id,
    items: items.filter((item) => {
      const text = [t().settings.pages[id], ...textsOf(item)].join("\n").toLowerCase();
      return wanted.every((word) => text.includes(word));
    }),
  })).filter(({ items }) => items.length > 0);
}
