import { t } from "@shared/texts";
import type { PageTab } from "@shared/types";
import { useEffect, useState } from "react";
import { useIsAway } from "../machines";
import { bridge, showError } from "../state";
import { RunningPage } from "./ShownPage";

/** A page an agent has shown in a chat, in a tab of its own. */
export function PageView({ tab }: { tab: PageTab }) {
  const [html, setHtml] = useState<string | null>();
  const isAway = useIsAway(tab.projectId);
  useEffect(() => {
    if (isAway) return;
    let isHere = true;
    bridge.invoke("readPage", tab.id).then((text) => isHere && setHtml(text), showError);
    return () => {
      isHere = false;
    };
  }, [tab.id, isAway]);
  if (html === undefined) return null;
  if (html === null) return <p className="hint">{t().chat.pictures.pageGone}</p>;
  return (
    <div className="page-view">
      <RunningPage html={html} title={tab.title} isSeen />
    </div>
  );
}
