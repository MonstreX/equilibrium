import type { SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import { useId } from "react";
import { Icon } from "../icons/Icon";

const VIEWS: SessionView[] = ["chat", "terminal"];

interface Props {
  value: SessionView;
  /** Those that cannot be chosen here. */
  disabled?: (view: SessionView) => boolean;
  onChange(view: SessionView): void;
}

/** The two ways to work with an agent, each with its own mark that it is chosen. */
export function ViewChoice({ value, disabled, onChange }: Props) {
  const name = useId();
  return (
    <fieldset className="view-choice" aria-label={t().session.openAs}>
      {VIEWS.map((view) => (
        <label key={view} className="view-choice__item">
          <input
            type="radio"
            name={name}
            checked={view === value}
            disabled={disabled?.(view)}
            onChange={() => onChange(view)}
          />
          <span className={`view-choice__icon view-choice__icon--${view}`}>
            <Icon name={view} />
          </span>
          {t().session.views[view]}
        </label>
      ))}
    </fieldset>
  );
}
