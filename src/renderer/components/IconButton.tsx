import type { ComponentProps } from "react";
import { Icon, type IconName } from "../icons/Icon";

interface Props extends Omit<ComponentProps<"button">, "type" | "children"> {
  icon: IconName;
  /** What the button does: the hint, and its name for screen readers. */
  label: string;
}

/** A button with a sign instead of words. */
export function IconButton({ icon, label, title = label, className = "", ...rest }: Props) {
  return (
    <button {...rest} type="button" className={`icon-button ${className}`.trim()} aria-label={label} title={title}>
      <Icon name={icon} />
    </button>
  );
}
