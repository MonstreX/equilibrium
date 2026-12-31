/** Folders with a login, conversations and settings of an agent, one for each account. */
export interface AgentProfile {
  /** The default folder in the home folder; the others begin with the same name. */
  folder: string;
  /** Exists after a login. Only its presence is checked, it is never read. */
  login: string;
  /** The user's common rules, and whether such a file can include another one. */
  rules: string;
  canInclude: boolean;
  /** Its folder is told to the agent also if it is the default one. */
  isAlwaysNamed: boolean;
}

/** What the core and the window have to know about an agent without starting it. See ADR-0009. */
export interface AgentDescription {
  /** In texts: "Chat with …". */
  name: string;
  /** Of the program itself. */
  longName: string;
  /** The page of its maker that tells how to install it. */
  installPage?: string;
  /** Permission modes of its chats, the usual one first. Empty if only the running agent tells them. */
  modes: readonly string[];
  /** Whether that usual mode stands for the settings of the agent, whatever they say. */
  followsSettings: boolean;
  /** The setting that had the permissions of its new chats until 30.12.2026. */
  formerMode?: string;
  /** A message can go into the answer that is under way. Otherwise it waits for its end. */
  takesDuringWork: boolean;
  /** Commands in a chat that ask beside the conversation. Without one the agent cannot be asked beside its work. */
  sideCommands: readonly string[];
  /** The page of its login gives the answer to this port of the computer it runs on. */
  loginPort?: number;
  /** Without it the app knows no accounts and no limits of the agent. */
  profile?: AgentProfile;
  /** Accounts have common conversations for one project, or for all of them at once. */
  shares: "project" | "everything";
  /** A new conversation gets its number from the app, or the agent gives it itself. */
  takesNumber: boolean;
  /** In a terminal it gets the built-in browser by an option, and not every path can stand in one. */
  browserByOption: boolean;
  /** What can be done with its saved conversations. */
  keeps: readonly ("rename" | "archive" | "remove")[];
  /** A conversation of a chat can go on in a terminal. */
  resumesInTerminal: boolean;
}
