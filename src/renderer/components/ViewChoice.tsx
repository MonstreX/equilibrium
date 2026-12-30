import type { SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import { useId } from "react";

const VIEWS: SessionView[] = ["chat", "terminal"];

interface Props {
  value: SessionView;
  /** Those that cannot be chosen here. */
  disabled?: (view: SessionView) => boolean;
  onChange(view: SessionView): void;
}

/** The two ways to work with an agent. */
export function ViewChoice({ value, disabled, onChange }: Props) {
  const name = useId();
  return (
    <fieldset className="segments" aria-label={t().session.openAs}>
      {VIEWS.map((view) => (
        <label key={view} className="segments__item">
          <input
            type="radio"
            name={name}
            className="segments__field"
            checked={view === value}
            disabled={disabled?.(view)}
            onChange={() => onChange(view)}
          />
          {t().session.views[view]}
        </label>
      ))}
    </fieldset>
  );
}
