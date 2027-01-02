import { APP_NAME } from "../../name";
/** What the core and the process with the window say. */
export const core = {
  common: {
    details: (reason: string) => `Details: ${reason}`,
    notChat: "This is not a chat.",
    notFile: "This is not a file.",
    notTerminal: "This is not a terminal.",
    appCloses: "The app is closing.",
    folderNotFound: (path: string) => `Folder not found: ${path}`,
    otherEnv: "The account belongs to another environment.",
    otherAgent: "This account belongs to another agent.",
    projectNotFound: "Project not found.",
    groupNotFound: "Group not found.",
    projectInactive: "The project is inactive.",
    tabNotFound: "Tab not found.",
    accountNotFound: "Account not found.",
  },
  accounts: {
    main: "Main",
    login: (name: string) => `Login: ${name}`,
    apiKey: "API key",
    noAnswer: "No answer.",
    limitsFailed: (name: string, reason: string) => `Could not get the limits of “${name}”. ${reason}`.trim(),
    folderBusy: (folder: string, reason: string) =>
      `The conversation folder is in use: ${folder}. Close the agent that works under this account and try again. Nothing has been changed. (${reason})`,
    folderMadeAgain: (folder: string, backup: string) =>
      `While the conversations were being merged, another agent created the folder ${folder} again. Close that agent and switch the account once more: the app will finish the merge. All earlier conversations are kept here: ${backup}`,
    folderLinked: (folder: string, target: string) =>
      `The conversation folder ${folder} is a link to another place: ${target}. The account was not switched.`,
    rulesCopied: (own: string, common: string) =>
      `The shared rules were copied to ${own}. Later changes of ${common} will not get there.`,
    connecting: "This account is already being connected. Please wait.",
    switching: "The account of the project is already being switched. Please wait.",
    switchingTo: "A project is being switched to this account. Please wait.",
    usedIn: (projects: string) => `The account is used in projects: ${projects}.`,
    closeTabsFirst: (tabs: string) => `First close the tabs that use this account: ${tabs}.`,
    notSwitched: (tab: string, account: string) =>
      `The chat “${tab}” goes on as before: it could not be switched to “${account}”. Choose the account again.`,
    notPrepared: (reason: string) => `The accounts could not be prepared. ${reason}`,
  },
  app: {
    agentWaits: "The agent waits for your answer.",
    agentDone: "The agent has finished.",
    agentFailed: "The agent has stopped with an error.",
    failed: `${APP_NAME} crashed and has been started again. Terminals and agents kept working all the time.`,
    windowAgain: "The window crashed and has been opened again. Terminals and agents kept working.",
    lastRunFailed:
      "The last run ended with a crash or together with the computer. Projects and tabs are restored; agent sessions continue when you open their tabs.",
    coreSilent: `The ${APP_NAME} background process is not responding.`,
    coreStays: `The ${APP_NAME} background process does not end.`,
    coreHangs:
      "Terminals and agents run in it. If you force it to end, they are interrupted; tabs and conversations are restored at the next start.",
    waitMore: "Keep waiting",
    endByForce: "Force to end",
    closedWithError: `${APP_NAME} closed with an error, the latest changes may not have been saved`,
    coreFails: `The ${APP_NAME} background process keeps crashing.`,
    coreNeeded: (reason: string) => `Terminals and agents do not work without it. ${reason}`.trim(),
    startAgain: "Start again",
    closeApp: "Close the app",
    loginSilent:
      "Your login shell did not tell its variables. Programs that its files set up, such as agents installed with nvm, may not be found. Check the files the shell reads at login, then restart the app.",
    windowFails: "The app window keeps crashing.",
    windowFailsMore: "Terminals and agents keep working. They end if you close the app.",
    openWindowAgain: "Open the window again",
    doesNotStart: `${APP_NAME} does not start`,
    notFromWindow: "The call does not come from the app window.",
  },
  background: {
    notRunning: `The ${APP_NAME} background process is not running.`,
    lost: `The ${APP_NAME} background process has stopped and is being started again.`,
    lastFailed: (reason: string) =>
      `The previous ${APP_NAME} background process ended with an error, the latest changes may not have been saved. ${reason}`,
    notEnded: (pid: number | undefined, reason: string) =>
      `Could not end the ${APP_NAME} background process, the number of the process is ${pid}. ${reason}`,
    newer: `A newer version of ${APP_NAME} has worked here, and this one could spoil its data. Update the app on this computer.`,
    another: `Another ${APP_NAME} background process already works with this folder.`,
    notStarted: (reason: string, log: string) =>
      `The ${APP_NAME} background process did not start: ${reason}. Details: ${log}`,
    notInTime: (log: string) => `The ${APP_NAME} background process did not start in time. Details: ${log}`,
    exitCode: (code: number | null) => `code ${code}`,
    error: (reason: string) => `Error in the ${APP_NAME} background process: ${reason}`,
    processUnknown: (pid: number, reason: string) => `Could not check process ${pid}. ${reason}`.trim(),
    processStays: (pid: number) => `Process ${pid} did not end.`,
    unknownCall: (method: string) => `Unknown call: ${method}`,
    wrongCall: (method: string, reason: string) => `Wrong data for the call ${method}: ${reason}`,
  },
  state: {
    damaged: (place: string) => `Damaged file: ${place}`,
    inUse: (file: string, reason: string) =>
      `Another program is using the file; changes will be saved once it lets go of it: ${file} (${reason})`,
    previous: "The state file cannot be read, its previous copy is used.",
    empty: "The state of the app cannot be read, the list of projects is empty.",
    notSaved: (reason: string) => `Changes are not being saved to disk. ${reason}`,
    copyNotSaved: (reason: string) => `The backup copy of the state is not being saved. ${reason}`,
  },
  agents: {
    chatWith: (agent: string) => `${agent} chat`,
    notFound: (name: string) => `${name} not found. Install it and try again.`,
    ended: (name: string) => `${name} has ended.`,
    codexNotRunning: "Codex is not running.",
    notStopped: "Codex could not stop the command.",
    silent: (name: string, method: string) => `${name} did not answer: ${method}`,
    failed: (name: string) => `${name} answered with an error.`,
    otherProtocol: (name: string) => `${name} speaks another version of the Agent Client Protocol.`,
    cannotContinue: (name: string) => `${name} cannot go on with saved conversations, so a new one begins.`,
    cannotKeep: (name: string) => `${name} can neither show nor continue its saved conversations.`,
    cannotShow: (name: string) => `${name} goes on with this conversation, but it cannot show what was said before.`,
    beginsNew: "The agent does not have this conversation any more, so a new one begins.",
    noMode: (mode: string) => `This agent has no permissions “${mode}”.`,
    modeRefused: (name: string, mode: string) =>
      `${name} has not taken the permissions “${mode}”. Messages that were waiting have not been sent: check the permissions and send them again.`,
    reasonLost: "The agent has ended before it got this reason.",
    beginsAnew: (tab: string, name: string) =>
      `“${tab}”: the app does not know which conversation this terminal had, so ${name} begins a new one. The earlier ones are in its own list.`,
    cannotDo: (name: string) => `${name} cannot do this with its conversations.`,
    stoppedBecause: (name: string, reason: string) => `${name} has stopped: ${reason}`,
    noImages: (name: string) => `${name} takes no pictures, so the message was not sent.`,
    noAccounts: (name: string) => `The app knows no accounts of ${name}.`,
    action: "Action",
    untitled: "Untitled",
    nothingSaid: "Nothing has been said in this conversation yet. Send a message first, then ask aside.",
    noSideAnswer: "The agent gave no answer.",
    removed: "This agent was removed from the settings (Agents → Other agents).",
    unknown: (id: string) => `This version of the app does not know the agent “${id}”.`,
    notWaiting: "The agent is no longer waiting for this answer.",
    chatClosed: "The chat is closed.",
    stillAnswers:
      "The agent is still answering or works in the background. Wait for the end or stop it, then choose another conversation.",
    oldNotEnded: (reason: string) => `The agent of the previous conversation did not end. ${reason}`,
    historyDue: (agent: string) =>
      `${agent} has not got what was said in this chat before. Send it a message first, then move the chat to a terminal.`,
    noConversation: "There is no conversation with an agent in this tab.",
    conversationUnknown: "Could not find out which conversation the agent has open. Try again in a few seconds.",
    otherRuns: (own: string, here: string) =>
      `The tab was opened for ${own}, but ${here} is running in it now. End ${here}: its conversation can be opened in a chat from the list of past conversations.`,
    otherFolder: (folder: string) =>
      `The agent works in the folder ${folder}, but a chat opens only in the project folder.`,
    openElsewhere: (tab: string) => `This conversation is already open in the tab “${tab}”.`,
    /** Another program works with the conversation. */
    heldBy: {
      service: (agent: string) =>
        `${agent} still keeps this conversation open, most likely in another terminal. Close it there, wait about a minute and try again.`,
      tab: "This app itself still has the conversation open, most likely in another tab. End the agent there and try again.",
      program: (name: string) => `This conversation is open in another program: ${name}. Close it there and try again.`,
      unknown: "This conversation is open in another program or terminal. Close it there and try again.",
    },
    folderGone: (folder: string) => `the folder ${folder} no longer exists`,
    folderAway: (folder: string) => `the folder ${folder} is not available now`,
    notContinued: (tab: string, reason: string, command: string) =>
      `The conversation of the tab “${tab}” was not continued: ${reason}. Command to continue it: ${command}`,
    stayedWith: (tab: string, account: string, folder: string, command: string) =>
      `The conversation of the tab “${tab}” stayed with the account “${account}” and was not continued. To return to it, choose this account and run in the folder ${folder}: ${command}`,
  },
  /** The file a conversation is handed over in; an agent reads it. */
  handoff: {
    title: (conversation: string) => `Handoff: ${conversation}`,
    about: (agent: string) =>
      `This is the record of a conversation of the user with ${agent} in this project. Go on with the work from where it ends. The project may have changed since then, so look at the present state of the files first. Then say in short what is done and what is left.`,
    before: (agents: string) =>
      `This was said in the same chat before, with ${agents}; you were not there. It is only for your information: answer what the user says above it. The project may have changed since then, so look at the present state of the files first.`,
    meanwhile:
      "This was said in the chat since your last answer, with another agent. It is only for your information: answer what the user says above it. The files of the project may have changed meanwhile.",
    written: (agent: string) =>
      `${agent} has written this for you from its memory of a conversation with the user. Go on with the work from here. The project may have changed since then and some of this may be wrong, so look at the present state of the files first.`,
    folder: (path: string) => `The conversation was held in another project, in the folder ${path}.`,
    focus: "What matters next",
    noFolder: (path: string) =>
      `The agent cannot write: the folder of the conversation is not there any more (${path}). Let the app write the file.`,
    silent: "The agent has written nothing. Try again, or let the app write the file.",
    unfinished:
      "The agent has stopped before the end of HANDOFF.md. Look at the end of the file before you send the message.",
    summary: "Summary of the last compaction",
    tasks: "Tasks",
    talk: "Conversation",
    since: "Conversation after the summary",
    user: "User",
    agent: "Agent",
    failed: "failed",
    leftOut: "_Older messages are left out here._",
    missing: "_A part of this conversation could not be read and is missing here. Ask the user if you need it._",
    request: (file: string) => `Read ${file} in the project folder and go on with this work.`,
    nothing: "Nothing has been said in this conversation, so there is nothing to hand over.",
    tooMany: "There are too many HANDOFF files in the project folder. Delete the old ones.",
  },
  conversation: {
    partly: (problem: string) =>
      `The newest messages of this conversation may be missing, because it could not be read under one of the accounts: ${problem}`,
    unreadable: (reason: string) => `Its file could not be read. Details: ${reason}`,
    partLost: (agent: string, reason: string) => `The part of this chat with ${agent} cannot be shown. ${reason}`,
    gone: "This conversation is not there any more.",
    otherCopy: (place: string) =>
      `There are several copies of this conversation, and in this folder the agent would go on with another one. The chosen copy lies in “${place}” of Claude Code: add the folder it belongs to as a project and open it there.`,
    notArchived: (problem: string) =>
      `The conversation could not be put back into the archive and is in the list now: ${problem}`,
    isOpen: (tab: string) => `This conversation is open in “${tab}”. Close this tab first.`,
    image: "[image]",
    imageAt: (path: string) => `[image: ${path}]`,
    onlyStart: "… only the beginning is shown",
    stopped: "Stopped.",
    interrupted: "The answer was interrupted.",
    compact: "Shorten the conversation to free up context",
    compacted: "The conversation was compacted to free up context.",
    commentLost: (reason: string) => `The comment did not reach the agent: ${reason}`,
    unknownAsk: (method: string) =>
      `Codex asked something the app does not know (${method}). The request was declined.`,
    hidden: "Answer hidden",
  },
  rights: {
    everywhere: "always, in all projects",
    projectForAll: "always in this project, for everybody who works on it",
    project: "always in this project",
    conversation: "in this conversation",
    folders: (folders: string, kept: string) => `folders ${folders} — ${kept}`,
    allEdits: (kept: string) => `all file edits — ${kept}`,
    outside: (path: string) => `Path outside of the allowed folders: ${path}`,
    network: "Network access",
    stdin: "Input to a running command",
    more: "More rights",
    commandsLike: (start: string) => `commands that begin with “${start}”, in all projects`,
    host: (host: string) => `access to ${host} for any command until the end of the conversation`,
    thisCommand: "this command until the end of the conversation",
    editsIn: (folder: string) => `edits of any files in the folder ${folder} until the end of the conversation`,
    theseEdits: "edits of these files until the end of the conversation",
    theseRights: "these rights until the end of the conversation",
    thisTool: "this tool until the end of the conversation",
    openPage: (url: string) => `to open the page ${url}`,
    confirm: "to confirm that it is you",
    fillForm: "to fill in a form",
    serverAsks: (server: string, wish: string, words: string) =>
      `The server “${server}” asks ${wish}, which this chat does not support. Answer in the terminal. ${words}`.trim(),
  },
  disk: {
    textsDamaged: "The index of the messages was damaged and has been deleted. Search again to build it anew.",
    notMade: (path: string, reason: string) => `Could not create the folder ${path}. ${reason}`.trim(),
    notRemoved: (path: string, reason: string) => `Could not delete the folder ${path}. ${reason}`.trim(),
    notLinked: (path: string, reason: string) => `Could not create the link ${path}. ${reason}`.trim(),
    notLinkedIn: (path: string, reason: string) => `Could not create the links in ${path}. ${reason}`.trim(),
    distroSilent: (distro: string) => `The WSL system “${distro}” did not answer. Try again.`,
    distroFailed: (distro: string) => `Could not start the WSL system “${distro}”.`,
    folderNotOpened: (path: string, reason = "") => `Could not open the folder ${path}. ${reason}`.trim(),
    projectGone: (path: string) => `Project folder not found: ${path}`,
    fileNotOpened: (path: string) => `Could not open the file: ${path}`,
    fileNotFound: (path: string) => `File not found: ${path}`,
    networkRefused: (path: string) => `Network path not opened: ${path}`,
    tooLong: "The text is longer than 1 MB, such a file cannot be saved here.",
    notWritten: (path: string, reason: string) => `Could not write the file ${path}. ${reason}`,
    linkRefused: (link: string) => `Link not opened: ${link}`,
  },
  git: {
    missing: "git was not found. Install it to see the branch and the changes.",
    failed: "The git command failed.",
    notMade: (path: string, reason: string) => `The folder ${path} is not a git repository. ${reason}`,
    noBranch: (branch: string) => `No such branch: ${branch}`,
    noRepository: (path: string) => `The folder ${path} is not a git repository.`,
    badName: (name: string) => `“${name}” cannot be the name of a branch.`,
    notOnBranch: "The project is at a single commit and not on a branch. Go to a branch or begin a new one.",
    noCommits: (branch: string) => `The branch ${branch} has no commits yet.`,
    noRemote: "The repository knows no server. Add one in a terminal: “git remote add origin <address>”.",
    noUpstream: (branch: string) =>
      `The branch ${branch} does not follow any branch of a server yet. It does after its first Push.`,
    cannotForward: (upstream: string, message: string) =>
      `This branch and ${upstream} both have commits the other one does not have, so Pull has changed no file. Bring ${upstream} into this branch with “Merge…” in the menu “⋯”, or ask the agent.\n\n${message}`,
    pushRefused: (message: string) =>
      `The server has commits that are missing here. Pull first, then Push again.\n\n${message}`,
    noBase: "The server has no other branch a pull request could go into.",
    serverMoved:
      "The server has another state of this branch than the one shown here, so no pull request was made. Do a Fetch and look again.",
    pullAfterPush: (message: string) =>
      `The commits are on the server, but there is no pull request yet.\n\n${message}`,
    pullFailed: (message: string) => `There is no pull request yet.\n\n${message}`,
    ghMissing: "The program gh was not found, so the page of GitHub opens with these words.",
    ghLogin:
      "The program gh is not logged in, so the page of GitHub opens with these words. Log in once in a terminal: “gh auth login”.",
    ghFailed: (message: string) =>
      `The program gh cannot be used, so the page of GitHub opens with these words: ${message}`,
    cannotUndo: "The first commit and a merge cannot be undone here.",
    noStash: "Nothing is laid aside.",
    stashKept: (message: string) =>
      `Not everything could be put back. It is still laid aside, so nothing is lost.\n\n${message}`,
    onServer: "The last commit is on a server already, so it is not changed any more. Make a new one.",
    moved: "The branch has changed since its commits were shown. Look at them again.",
    stopped: "Stopped.",
    locked: (message: string) =>
      `Another program works with this repository right now. Try again in a moment.\n\n${message}`,
    loginNeeded: (message: string) =>
      `The server wants a login, and git has none. Log in once in a terminal of this project, for example with “git fetch”.\n\n${message}`,
    commit: (hash: string) => `Commit ${hash}`,
    changes: "Changes",
  },
  shell: {
    commandNotFound: "Command not found.",
    commandGone: "The command was removed from the project.",
    notFound: (shell: string) => `Shell not found: ${shell}`,
    unknown: (shell: string) => `Unknown shell: ${shell}`,
    noGitBash: "Git Bash not found.",
    noPwsh: "PowerShell 7 not found.",
    noCmdInNetwork: "cmd does not work in a folder of WSL or of the network. Use PowerShell.",
    noEditor: (setting: string) => `No editor found. Name one in the settings: ${setting}.`,
    busy: "The shell is busy, the command was not run.",
    silent: "The shell did not answer.",
    commandFolderGone: (folder: string) => `Folder of the command not found: ${folder}`,
    fileOutOfReach: (distro: string, path: string) => `This file cannot be reached from “${distro}”: ${path}`,
    folderOutOfReach: (distro: string, path: string) =>
      `The project folder cannot be reached from “${distro}”: ${path}`,
    accountInside:
      "The account of the tab applies to this shell since its start. After switching the account, end the shell (exit) and start it again.",
    terminalOver: "The terminal has ended.",
    onlyTerminals: "Only terminals can be split.",
    paneNotTab: "This is a pane, not a tab.",
    tabOfOther: "The tab belongs to another project.",
  },
  themes: {
    own: (name: string) => `${name} (custom)`,
    fromFile: "Theme from a file",
    notTheme: "This is not a theme file.",
    notJson: "This is not a theme file: it holds no JSON data.",
    noColors: "The theme file has no “colors” section.",
    wrongColors: (names: string) => `The theme file has no color like #1a2b3c for: ${names}.`,
    wrongAnsi: (count: number) => `The “ansi” list of the theme file must hold ${count} colors like #1a2b3c.`,
  },
};
