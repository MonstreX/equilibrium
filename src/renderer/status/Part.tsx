import type { ReactNode } from "react";

interface PartProps {
  /** What it is and what a click does. */
  hint: string;
  look?: "waits";
  onClick?(): void;
  children: ReactNode;
}

/** A piece of the bar at the top or at the bottom of the window. */
export function Part({ hint, look, onClick, children }: PartProps) {
  const className = `status-bar__part${look ? ` status-bar__part--${look}` : ""}`;
  if (!onClick) {
    return (
      <span className={className} title={hint}>
        {children}
      </span>
    );
  }
  return (
    <button type="button" className={className} title={hint} onClick={onClick}>
      {children}
    </button>
  );
}
