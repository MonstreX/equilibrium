import { t } from "@shared/texts";
import { useEffect, useState } from "react";
import { sizeText } from "../components/ConversationFacts";
import { bridge, showError, useSettings } from "../state";

/** The size of the index of texts, and the way to build it anew. */
export function TextIndex({ id }: { id: string }) {
  const { searchTexts } = useSettings();
  const [size, setSize] = useState<number>();
  const [isCleared, setCleared] = useState(false);
  const asked = `${searchTexts} ${isCleared}`;
  useEffect(() => {
    // The core deletes the index together with the setting.
    if (asked) bridge.invoke("textsSize").then(setSize, showError);
  }, [asked]);
  const clear = () => bridge.invoke("clearTexts").then(() => setCleared(true), showError);
  return (
    <span className="setting__program">
      {size !== undefined && <span className="remark">{isCleared ? t().settings.willBeRead : sizeText(size)}</span>}
      <button id={id} type="button" className="button" disabled={!size || isCleared} onClick={() => void clear()}>
        {t().settings.buildAnew}
      </button>
    </span>
  );
}
