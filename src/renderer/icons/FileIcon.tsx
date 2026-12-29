import type { ReactNode } from "react";
import { useSettings } from "../state";
import { useTheme } from "../theme";
import { type Folder, iconOf } from "./icons";

interface Props {
  /** Name or path of the file or the folder. */
  name: string;
  folder?: Folder;
  /** Stands there if the user wants no icons. */
  without?: ReactNode;
}

/** The icon tells nothing that the name does not say, so it is not read out. */
export function FileIcon({ name, folder, without }: Props) {
  const { fileIcons } = useSettings();
  const { dark } = useTheme();
  if (fileIcons === "none") return without;
  const address = iconOf(fileIcons, dark, name.split(/[\\/]/).filter(Boolean).at(-1) ?? name, folder);
  return (
    <img
      className={`file-icon file-icon--${fileIcons}`}
      src={address}
      alt=""
      draggable={false}
      width={16}
      height={16}
    />
  );
}
