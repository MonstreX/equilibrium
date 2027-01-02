import { useSettings } from "../state";
import { Snake } from "./Snake";

const BALLS = [0, 1, 2, 3, 4];

/** Something works: the sign the user has chosen for all places. It fills the place, and the words for it are up to that. */
export function Loader() {
  const { chatLoader } = useSettings();
  if (chatLoader === "squares") return <Snake />;
  return (
    <span className={`loader loader--${chatLoader}`} aria-hidden="true">
      {chatLoader === "balls" && BALLS.map((ball) => <span key={ball} className="loader__ball" />)}
    </span>
  );
}
