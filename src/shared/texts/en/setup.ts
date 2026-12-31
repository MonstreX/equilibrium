/**
 * What the installer for Windows says beside the texts of NSIS, see `scripts/setup.ts`. That script reads this file without
 * a build, so it imports nothing. The buttons of its messages speak the language of Windows: no text names one.
 */
export const setup = {
  setup: {
    language: "Language",
    chooseLanguage: (name: string) => `The language in which ${name} is installed:`,
    needs: (name: string) => `${name} needs a 64-bit Windows 10 or newer.`,
    older: (name: string) =>
      `A newer version of ${name} is installed. An older one may not understand its projects and settings.\n\nInstall the older one all the same?`,
    open: (name: string) =>
      `${name} is open. Close it, then try again.\n\nIf there is no window of it, end ${name} in the Task Manager.`,
    foreign: "There are other files in this folder. Choose an empty folder or a new one.",
    inTheWay: (name: string) =>
      `A folder beside that of ${name} does not belong to it. Move or rename it, then start again:`,
    noAccess: "This folder cannot be changed. Choose another one.",
    incomplete: "Not all files could be copied, perhaps for lack of space. Nothing has been changed.",
    held: (name: string) =>
      `Another program uses the folder of ${name}, such as a terminal or a window with files. Close it and start again. Nothing has been changed.`,
    desktop: "Shortcut on the desktop",
    remove: (name: string) => `Remove ${name}`,
    removeFrom: "It is removed from this folder:",
    whatStays: "The folders of your projects, your agents and their conversations stay as they are.",
    removeData: "Also delete the list of projects, the settings and unsaved changes of files",
    dataInUse: (name: string) =>
      `The projects and settings are in use, perhaps by another copy of ${name}. Close it, then start again. Nothing has been deleted.`,
    notAll: (name: string) =>
      `Some files are in use and could not be deleted. Remove ${name} once more later, for example after a restart of Windows.`,
  },
};
