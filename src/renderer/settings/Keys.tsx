import { type Texts, t } from "@shared/texts";
import type { Settings } from "@shared/types";
import { settingsNow, useSettings } from "../state";

type KeyId = keyof Texts["settings"]["keys"];
type Group = { id: keyof Texts["settings"]["keyGroups"]; keys: [string, KeyId][] };

/** What the keys do. They are fixed; the ones that send a message follow the setting for it. */
const groupsOf = ({ sendWith }: Pick<Settings, "sendWith">): Group[] => [
  {
    id: "everywhere",
    keys: [
      ["Ctrl+,", "settings"],
      ["Ctrl++  Ctrl+−", "larger"],
      ["Ctrl+0", "initialSize"],
      ["F2", "renameTab"],
    ],
  },
  {
    id: "chat",
    keys: [
      [sendWith === "enter" ? "Enter" : "Ctrl+Enter", "send"],
      [sendWith === "enter" ? "Shift+Enter" : "Enter", "newLine"],
      ["Esc", "stop"],
      ["Ctrl+F  F3  Shift+F3", "findText"],
      ["/", "commands"],
      ["@", "mention"],
      ["↑  ↓", "sentBefore"],
      ["Ctrl+S", "shelf"],
    ],
  },
  {
    id: "terminal",
    keys: [
      ["Ctrl+C", "copy"],
      ["Ctrl+V", "paste"],
      ["Ctrl+Shift+F", "find"],
      ["Ctrl+Shift+D", "splitRight"],
      ["Ctrl+Shift+E", "splitDown"],
      ["Ctrl+Shift+W", "closePane"],
      ["Ctrl+Alt+← → ↑ ↓", "movePane"],
    ],
  },
  {
    id: "field",
    keys: [
      ["Shift+Enter", "newLine"],
      ["Tab", "complete"],
      ["↑  ↓", "history"],
      ["Ctrl+R", "findCommand"],
      ["Ctrl+L", "clear"],
      ["Ctrl+D", "leave"],
    ],
  },
  {
    id: "files",
    keys: [
      ["Ctrl+S", "save"],
      ["Tab  Shift+Tab", "indent"],
      ["Ctrl+F  F3  Shift+F3", "findText"],
      ["Ctrl+H", "replaceText"],
      ["Ctrl+G", "goToRow"],
      ["Ctrl+/", "comment"],
      ["Alt+↑ ↓", "moveRow"],
      ["Shift+Alt+↑ ↓", "copyRow"],
      ["Ctrl+Shift+K", "deleteRow"],
      ["Ctrl+L", "selectRow"],
      ["Ctrl+Enter  Ctrl+Shift+Enter", "openRow"],
      ["Ctrl+C  Ctrl+X", "copyWholeRow"],
      ["Ctrl+M", "tabMode"],
    ],
  },
];

export const keyWords = (): string[] =>
  groupsOf(settingsNow()).flatMap(({ id, keys }) => [
    t().settings.keyGroups[id],
    ...keys.flatMap(([key, what]) => [key, t().settings.keys[what]]),
  ]);

export function Keys() {
  const settings = useSettings();
  const { keyGroups, keys: words } = t().settings;
  return groupsOf(settings).map(({ id, keys }) => (
    <table key={id} className="key-list">
      <caption className="key-list__title">{keyGroups[id]}</caption>
      <tbody>
        {keys.map(([key, what]) => (
          <tr key={what}>
            <th scope="row" className="key-list__what">
              {words[what]}
            </th>
            <td>
              <kbd className="key-list__key">{key}</kbd>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  ));
}
