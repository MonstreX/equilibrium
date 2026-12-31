import type { SavedSession } from "@shared/api";
import { isServer } from "@shared/env";
import type { AppState, Project, ProviderId } from "@shared/types";
import { useEffect, useState } from "react";
import { folded } from "./chains";
import { providersOf } from "./listing";
import { bridge, isClosing, useView } from "./state";

const MOST_SHOWN = 5;

/** The newest conversations of a project: first the ones known from before, then what the agents have now. */
export function useLastSessions(app: AppState, { id, env }: Project): SavedSession[] {
  const [found, setFound] = useState<SavedSession[]>([]);
  // The window "Session" looks for them itself, and stops every search when it closes.
  const isFree = useView((view) => view.session === null);
  const asked = JSON.stringify(providersOf(app, { projectId: id }));
  useEffect(() => {
    if (!isFree) return;
    let isCurrent = true;
    const providers: ProviderId[] = JSON.parse(asked);
    const lists = new Map<ProviderId, SavedSession[]>();
    const show = () => {
      if (!isCurrent) return;
      const all = [...lists.values()].flat();
      setFound(all.sort((a, b) => b.updatedAt - a.updatedAt));
    };
    // These are only an offer, so a failure needs no message: the window "Session" tells what is wrong. A connection to a
    // server may be cut at any time.
    const failed = (error: Error) => isClosing() || isServer(env) || console.error(error.message);
    const kept = bridge.invoke("keptSessions", env).then((all) => {
      for (const { provider, sessions } of all) {
        if (!providers.includes(provider) || lists.has(provider)) continue;
        const own = sessions.filter(({ projectId }) => projectId === id);
        lists.set(provider, own);
      }
      show();
    }, failed);
    for (const provider of providers) {
      const read = bridge.invoke("listSessions", { projectId: id }, provider, false);
      Promise.all([read, kept]).then(([{ sessions, isWhole }]) => {
        if (isWhole) lists.set(provider, sessions);
        show();
      }, failed);
    }
    return () => {
      isCurrent = false;
    };
  }, [id, env, asked, isFree]);
  // The archived ones go only now: one of them may stand for a chat with several agents.
  const { shown } = folded(app, found);
  return shown.filter(({ isArchived }) => !isArchived).slice(0, MOST_SHOWN);
}
