import { folderOf } from "@shared/file-links";
import { t } from "@shared/texts";
import type { FileTab } from "@shared/types";
import { useMemo } from "react";
import { LinkedFiles } from "../chat/links";
import { Markdown } from "../chat/Markdown";
import { IconButton } from "../components/IconButton";
import { useSettings } from "../state";
import { showSource, useFiles } from "./store";

export const isDocument = (path: string) => /\.(md|markdown)$/i.test(path);

/** Facts about the document at its start, between two lines of `---`; Markdown would make a heading of them. */
export const withFacts = (text: string) =>
  text.replace(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/, (_, facts: string) => `\`\`\`yaml\n${facts}\n\`\`\`\n`);

/** A Markdown file as it is meant to be read. */
export function Document({ tab, text }: { tab: FileTab; text: string }) {
  const { projectId, path } = tab;
  const base = useMemo(() => ({ projectId, folder: folderOf(path) }), [projectId, path]);
  return (
    <LinkedFiles value={base}>
      <article className="file-view__document">
        <Markdown text={withFacts(text)} />
      </article>
    </LinkedFiles>
  );
}

/** Whether the tab shows the plain text; until the user has chosen, the settings say so. */
export function useSource(tabId: string): boolean {
  const { markdownSource } = useSettings();
  return useFiles((view) => view.source[tabId] ?? markdownSource);
}

const LOOKS = [
  { name: "look", source: false },
  { name: "source", source: true },
] as const;

export function LookSwitch({ tabId }: { tabId: string }) {
  const chosen = useSource(tabId);
  return LOOKS.map(({ name, source }) => (
    <IconButton
      key={name}
      icon={source ? "code" : "eye"}
      label={t().files[name]}
      aria-pressed={chosen === source}
      onClick={() => showSource(tabId, source)}
    />
  ));
}
