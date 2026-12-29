import { t } from "@shared/texts";
import { FileButton } from "../components/FileButton";
import { onLinux } from "../host";
import { bridge, changeSettings, showError, useSettings } from "../state";

/** As the core has it: a script would need a shell, and a place in the network may be anybody's. */
const WINDOWS = /^[a-z]:\\.+\.exe$/i;
/** Here a program is told by its rights, which the window cannot see. */
const LINUX = /^\/./;

/** The program that opens a file outside of the app. */
export function EditorChoice({ id }: { id: string }) {
  const { editor } = useSettings();
  const take = (file: File) => {
    const path = bridge.pathOf(file);
    if ((onLinux() ? LINUX : WINDOWS).test(path)) changeSettings({ editor: path });
    else showError(new Error(onLinux() ? t().settings.onLinux.notProgram : t().settings.notProgram));
  };
  return (
    <div className="setting__program">
      <span className="setting__path" title={editor}>
        {editor ? editor.split(onLinux() ? "/" : "\\").at(-1) : t().settings.automatic}
      </span>
      <FileButton
        id={id}
        text={t().settings.chooseProgram}
        label={t().settings.programFile}
        accept={onLinux() ? "" : ".exe"}
        onFile={take}
      />
    </div>
  );
}
