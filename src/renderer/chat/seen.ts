import { createContext, type RefObject, useEffect, useRef, useState } from "react";

/** Brings the end of the conversation back into view if the user was reading there, see `Feed`. */
export const KeepEnd = createContext<() => void>(() => undefined);

/** So far before it comes into view something is made ready. */
const AHEAD = "400px 0px";

/** Whether the element is in view or nearly so. What is scrolled around it counts, not the window. */
export function useSeen<T extends Element>(): { place: RefObject<T | null>; isSeen: boolean } {
  const place = useRef<T>(null);
  const [isSeen, setSeen] = useState(false);
  useEffect(() => {
    const element = place.current;
    if (!element) return;
    const options = { root: element.closest(".chat__items"), rootMargin: AHEAD };
    const watcher = new IntersectionObserver((all) => setSeen(all.at(-1)?.isIntersecting ?? false), options);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  return { place, isSeen };
}
