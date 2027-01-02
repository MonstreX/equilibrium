import { ARRANGEMENTS, partsOf } from "@shared/arrangement";
import { CHAT_LOOK, type ChatLook } from "@shared/chat-look";
import { THEMES } from "@shared/defaults";
import { LANGUAGES, type Texts, t } from "@shared/texts";
import { UPDATE_PERIODS } from "@shared/updates";
import { onLinux } from "../host";
import { useView } from "../state";
import { Agents, agentWords } from "./Agents";
import { chatWidth } from "./ChatWidth";
import { Choice, check, choice, grouped, type Item, number } from "./controls";
import { Distros } from "./Distros";
import { EditorChoice } from "./EditorChoice";
import { Keys, keyWords } from "./Keys";
import { Machines } from "./Machines";
import { MineColor } from "./MineColor";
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

/** A choice of the look of a chat. */
const style = (name: keyof ChatLook): Item => {
  const names = (): Record<string, string> => t().settings.chatStyle[name];
  return {
    id: name,
    names: [name],
    draw: (field) => (
      <Choice id={field} name={name} options={CHAT_LOOK[name].map((value) => ({ value, name: names()[value] }))} />
    ),
    words: () => Object.values(names()),
  };
};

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
      check("leftNarrow"),
      check("rightHidden", false),
      check("statusBar"),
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
      ...grouped("writing", [
        choice("sendWith", () => [
          { value: "enter", name: "Enter" },
          { value: "ctrlEnter", name: "Ctrl+Enter" },
        ]),
        choice("duringWork", () => [
          { value: "queue", name: t().settings.duringWork.queue },
          { value: "answer", name: t().settings.duringWork.answer },
        ]),
      ]),
      ...grouped("answers", [
        ...[check("followAnswer"), check("foldActions"), check("openEdits")],
        ...[check("thoughts"), check("showThoughts")],
      ]),
      ...grouped("style", [
        style("chatMine"),
        style("chatMineLook"),
        {
          ...{ id: "chatMineColor", names: ["chatMineColor"], draw: (field) => <MineColor id={field} /> },
          words: () => Object.values(t().settings.chatStyle.chatMineColor),
        },
        style("chatColors"),
        style("chatWork"),
        style("chatLoader"),
        style("chatOpened"),
        style("chatBottom"),
        style("chatSigns"),
        style("chatLimits"),
        chatWidth,
        style("chatDensity"),
        style("chatText"),
        style("chatWaiting"),
      ]),
      ...grouped("past", [
        check("searchTexts"),
        { id: "textIndex", names: [], draw: (field) => <TextIndex id={field} />, asks: true },
      ]),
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
      {
        ...{ id: "agents", draw: () => <Agents />, wide: true, asks: true, words: agentWords },
        ...{ names: ["agentsOff", "ownAgents", "newChats"], hasParts: true },
      },
      check("resumeSessions"),
      check("agentTasks"),
      check("agentShows"),
      { id: "usage", names: USAGE_NAMES, draw: () => <UsagePlaces />, wide: true, words: usageWords },
    ],
  },
  {
    id: "machines",
    items: [
      { id: "machines", names: ["machines"], hasParts: true, draw: () => <Machines />, wide: true },
      choice("machinesStop", () => [
        { value: false, name: t().servers.goesOn },
        { value: true, name: t().servers.stops },
      ]),
    ],
  },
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
      choice("changesLook", () => [
        { value: "tree", name: t().settings.asTree },
        { value: "list", name: t().settings.asList },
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
