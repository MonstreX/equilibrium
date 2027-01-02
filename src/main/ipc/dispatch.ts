import type { Api } from "@shared/api";
import { t } from "@shared/texts";
import { type Method, schemas } from "./schemas";

export type Handlers = {
  [K in Method]: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>>;
};

/** What only the process with the window can do. The core does everything else. */
export type WindowMethod =
  | "pickFolder"
  | "openLink"
  | "revealFile"
  | "appFacts"
  | "openLogs"
  | "clipboardImage"
  | "clipboardWrite"
  | "clipboardRead"
  | "webPicture"
  | "setBadge"
  | "readyToClose"
  | MachineMethod
  | UpdateMethod
  | PageMethod;
/** New versions of the app are put in place by that process: it is there before the core and after it. */
export type UpdateMethod =
  "updateState" | "checkUpdates" | "loadUpdate" | "cancelUpdate" | "postponeUpdate" | "restartToUpdate";
/** The connections to servers belong to that process, too (ADR-0015). */
export type MachineMethod =
  | "machineStates"
  | "machineQuestions"
  | "machineHosts"
  | "connectMachine"
  | "disconnectMachine"
  | "stopMachine"
  | "replaceCore"
  | "answerMachine"
  | "pickKeyFile";
/** The pages of the built-in browser are drawn by that process. */
export type PageMethod =
  | "browserLayout"
  | "browserNavigate"
  | "browserAction"
  | "browserState"
  | "browserShot"
  | (keyof Api & `browserPick${string}`);
export type WindowHandlers = Pick<Handlers, WindowMethod>;
export type CoreHandlers = Omit<Handlers, WindowMethod>;

/** What a call returns to the preload script; an exception would arrive there with Electron's own text around it. */
export type Reply = { ok: true; value: unknown } | { ok: false; error: string };

/** Runs a call from the window if the method is known and the arguments match its schema. */
export async function dispatch(handlers: Partial<Handlers>, method: unknown, args: unknown): Promise<Reply> {
  if (typeof method !== "string" || !Object.hasOwn(schemas, method)) {
    return { ok: false, error: t().background.unknownCall(String(method)) };
  }
  const name = method as Method;
  if (!handlers[name]) return { ok: false, error: t().background.unknownCall(name) };
  const parsed = schemas[name].safeParse(args);
  if (!parsed.success) return { ok: false, error: t().background.wrongCall(name, parsed.error.message) };
  try {
    const handler = handlers[name] as (...values: unknown[]) => unknown;
    return { ok: true, value: await handler(...parsed.data) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
