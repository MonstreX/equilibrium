import { t } from "@shared/texts";
import { Loader } from "../components/Loader";

/** Moves while there is no end of the answer yet. */
export function Working({ busy }: { busy: "starting" | "working" }) {
  const label = t().chat[busy];
  return (
    <span className="working" role="status" title={label}>
      <Loader />
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

/** The sign at the last line of what stands before it. It takes no height. */
export function WorkingHere() {
  return (
    <div className="working-here">
      <Working busy="working" />
    </div>
  );
}
