import type { GitLastCommit } from "@shared/git";
import { useEffect, useRef, useState } from "react";
import { bridge, showError } from "../state";
import { useVersion } from "./store";

/** The last commit of the branch; nothing before the first one, and `undefined` until it has been read. */
export function useLastCommit(projectId: string): GitLastCommit | null | undefined {
  const version = useVersion(projectId);
  const [last, setLast] = useState<GitLastCommit | null>();
  const isKnown = useRef(false);
  useEffect(() => {
    let isCurrent = version >= 0;
    bridge.invoke("gitLastCommit", projectId).then(
      (read) => {
        if (!isCurrent) return;
        isKnown.current = true;
        setLast(read);
      },
      (error) => {
        // When it is only read once more, the panel itself says why git does not answer.
        if (isCurrent && !isKnown.current) showError(error);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [projectId, version]);
  return last;
}
