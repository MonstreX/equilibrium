import type { GitLastCommit } from "@shared/git";
import { useEffect, useState } from "react";
import { bridge, showError } from "../state";
import { useVersion } from "./store";

/** The last commit of the branch; nothing before the first one, and `undefined` until it has been read. */
export function useLastCommit(projectId: string): GitLastCommit | null | undefined {
  const version = useVersion(projectId);
  const [last, setLast] = useState<GitLastCommit | null>();
  useEffect(() => {
    let isCurrent = version >= 0;
    bridge.invoke("gitLastCommit", projectId).then((read) => {
      if (isCurrent) setLast(read);
    }, showError);
    return () => {
      isCurrent = false;
    };
  }, [projectId, version]);
  return last;
}
