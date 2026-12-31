import type { UpdateState } from "@shared/updates";
import { create } from "zustand";
import { bridge, showError } from "../state";

interface AboutView {
  update: UpdateState | null;
  /** The window that is open. */
  page: "about" | "updates" | null;
  /** The user has looked at what the last update has brought. */
  seen: boolean;
}

export const useAbout = create<AboutView>(() => ({ update: null, page: null, seen: false }));

export const openAbout = () => useAbout.setState({ page: "about" });
export const openUpdates = () => useAbout.setState({ page: "updates", seen: true });
export const closeAbout = () => useAbout.setState({ page: null });

export function connectUpdates(): void {
  bridge.on("update", (update) => useAbout.setState({ update }));
  bridge.invoke("updateState").then((update) => useAbout.setState({ update }), showError);
}

/** What the button says beside its name: there is something to look at. */
export function newsFor({ update, seen }: AboutView): "offered" | "ready" | "updated" | null {
  if (!update) return null;
  if (update.step === "ready") return "ready";
  if (update.release && update.offered) return "offered";
  return update.updated && !seen ? "updated" : null;
}
