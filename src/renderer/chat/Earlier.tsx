import { t } from "@shared/texts";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** Begins to load this far before the user comes to the top. */
const AHEAD = "1200px 0px 0px";

/** Reads older messages; what it returns puts them into the window. */
export type LoadEarlier = () => Promise<() => void>;

interface Props {
  load: LoadEarlier;
  /** What is scrolled. */
  list: RefObject<HTMLElement | null>;
}

/** Stands above the conversation while something is before it, and adds it when the user comes near. */
export function Earlier({ load: read, list }: Props) {
  const [state, setState] = useState<{ loads: boolean; problem?: string }>({ loads: false });
  const place = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    // As high as before: nothing may move under the eyes of the user while they wait.
    setState(({ problem }) => ({ loads: true, problem }));
    try {
      const show = await read();
      const box = list.current;
      const toEnd = box ? box.scrollHeight - box.scrollTop : 0;
      flushSync(() => {
        show();
        setState({ loads: false });
      });
      // What the user reads stays where it is.
      if (box) box.scrollTop = box.scrollHeight - toEnd;
    } catch (error) {
      setState({ loads: false, problem: (error as Error).message || t().chat.unknownReason });
    }
  }, [read, list]);
  const waits = !state.loads && !state.problem;
  useEffect(() => {
    if (!waits || !place.current) return;
    const watcher = new IntersectionObserver((seen) => seen.some((one) => one.isIntersecting) && void load(), {
      root: list.current,
      rootMargin: AHEAD,
    });
    watcher.observe(place.current);
    return () => watcher.disconnect();
  }, [waits, load, list]);
  return (
    <div className="chat__earlier" ref={place} role="status">
      {state.problem && <span className="remark--error">{state.problem}</span>}
      <button type="button" className="button" disabled={state.loads} onClick={() => void load()}>
        {state.loads ? t().chat.loadingEarlier : state.problem ? t().chat.tryAgain : t().chat.showEarlier}
      </button>
    </div>
  );
}
