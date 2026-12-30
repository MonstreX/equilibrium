import type { EnvId } from "@shared/types";
import { useEffect, useState } from "react";
import { bridge, showError } from "./state";

/** This computer and, as soon as they are known, the systems of WSL. */
export function useEnvs(): EnvId[] {
  const [envs, setEnvs] = useState<EnvId[]>([bridge.host]);
  useEffect(() => {
    bridge.invoke("listEnvs").then(setEnvs, showError);
  }, []);
  return envs;
}
