import { type ToggleEvent, useState } from "react";

/**
 * A part that is open or closed by a setting until the user decides otherwise. `onOpen` is called only for the user: the
 * browser tells about every change, also about one that was made here.
 */
export function useFold(byDefault: boolean, onOpen?: () => void) {
  const [chosen, setChosen] = useState<boolean>();
  const open = chosen ?? byDefault;
  const onToggle = ({ currentTarget }: ToggleEvent<HTMLDetailsElement>) => {
    if (currentTarget.open === open) return;
    setChosen(currentTarget.open);
    if (currentTarget.open) onOpen?.();
  };
  return { open, onToggle };
}
