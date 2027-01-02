import { create } from "zustand";

/** Messages of commits that are not made yet, by project. They stay on this computer until the commit has succeeded. */
const PLACE = "commit-drafts";

const useDrafts = create<Record<string, string>>(() => JSON.parse(window.localStorage.getItem(PLACE) ?? "{}"));

export const draftOf = (projectId: string): string => useDrafts.getState()[projectId] ?? "";
export const useDraft = (projectId: string): string => useDrafts((drafts) => drafts[projectId] ?? "");

export function setDraft(projectId: string, text: string): void {
  useDrafts.setState({ [projectId]: text });
  const kept = Object.entries(useDrafts.getState()).filter(([, draft]) => draft);
  window.localStorage.setItem(PLACE, JSON.stringify(Object.fromEntries(kept)));
}
