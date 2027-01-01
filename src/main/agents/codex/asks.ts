import { t } from "@shared/texts";
import type { ChatItem, ChatQuestion, PermissionAnswer } from "@shared/types";
import type { Params } from "../rpc";
import { COMMAND, EDIT } from "./reader";

type AskItem = Extract<ChatItem, { type: "permission" | "question" }>;
type PermissionItem = Extract<ChatItem, { type: "permission" }>;

/** A question of Codex: what the user sees and how the answer sounds in its protocol. */
export interface CodexAsk {
  item: AskItem;
  reply(answer: PermissionAnswer): unknown;
}

type Kind = "allow" | "always" | "deny";

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

function permission(
  id: string,
  { tool, input, reason, always }: Pick<PermissionItem, "tool" | "input" | "reason" | "always">,
  replies: Record<Kind, unknown>,
): CodexAsk {
  const item: PermissionItem = { id, type: "permission", tool, input };
  if (reason) item.reason = reason;
  if (always) item.always = always;
  return { item, reply: ({ kind }) => replies[kind === "answers" ? "deny" : kind] };
}

const decisions = (always: unknown = "accept"): Record<Kind, unknown> => ({
  allow: { decision: "accept" },
  always: { decision: always },
  deny: { decision: "decline" },
});

const RULE = "acceptWithExecpolicyAmendment";

/** What is asked about: a command, the text for a program that runs already, or the network for a command. */
function commandOf(params: Params): Pick<PermissionItem, "tool" | "input"> {
  const { kind, command, cwd, networkApprovalContext: network, additionalPermissions: permissions } = params;
  const input = { command: text(command), cwd, ...(permissions ? { permissions } : {}) };
  // The window shows the first text of an unknown action in the title.
  if (network) return { tool: t().rights.network, input: { ...(network as Params), ...input } };
  return { tool: kind === "writeStdin" ? t().rights.stdin : COMMAND, input };
}

/** The lasting permission Codex offers, if any: a rule for all projects or one for this conversation. */
function lastingFor({ networkApprovalContext: network, ...params }: Params): { always?: string; decision?: unknown } {
  const { proposedExecpolicyAmendment: rule, availableDecisions } = params;
  const offered = Array.isArray(availableDecisions) ? (availableDecisions as (string | Params)[]) : undefined;
  const mayRule = offered?.some((decision) => typeof decision === "object" && RULE in decision) ?? true;
  if (!network && mayRule && Array.isArray(rule) && rule.length > 0) {
    const always = t().rights.commandsLike(rule.join(" "));
    return { always, decision: { [RULE]: { execpolicy_amendment: rule } } };
  }
  if (!offered?.includes("acceptForSession")) return {};
  // The answer is about the address, so other commands may go there too.
  const always = network ? t().rights.host(String((network as Params).host)) : t().rights.thisCommand;
  return { always, decision: "acceptForSession" };
}

function askCommand(id: string, params: Params): CodexAsk {
  const { always, decision } = lastingFor(params);
  return permission(id, { ...commandOf(params), reason: text(params.reason), always }, decisions(decision));
}

function askEdit(id: string, params: Params, input: Record<string, unknown> | undefined): CodexAsk {
  const { reason, grantRoot } = params;
  const about = { tool: EDIT, input: { ...(input ?? {}), ...(grantRoot ? { folder: grantRoot } : {}) } };
  const always = grantRoot ? t().rights.editsIn(String(grantRoot)) : t().rights.theseEdits;
  return permission(id, { ...about, reason: text(reason), always }, decisions("acceptForSession"));
}

function askRights(id: string, { permissions, reason, cwd }: Params): CodexAsk {
  const about = { tool: t().rights.more, input: { permissions, cwd }, reason: text(reason) };
  return permission(
    id,
    { ...about, always: t().rights.theseRights },
    {
      allow: { permissions, scope: "turn" },
      always: { permissions, scope: "session" },
      deny: { permissions: {}, scope: "turn" },
    },
  );
}

interface Question {
  id: string;
  header: string;
  question: string;
  isSecret?: boolean;
  options: { label: string; description: string }[] | null;
}

function askQuestions(id: string, params: Params): CodexAsk {
  const asked = (params.questions ?? []) as Question[];
  const questions = asked.map(
    ({ header, question, options, isSecret }): ChatQuestion => ({
      ...{ header, question, multiSelect: false, options: options ?? [] },
      ...(isSecret ? { secret: true } : {}),
    }),
  );
  const reply = (answer: PermissionAnswer) => {
    const given = answer.kind === "answers" ? answer.answers : {};
    const answers = asked.map(({ id: key, question }) => [key, { answers: given[question] ? [given[question]] : [] }]);
    return { answers: Object.fromEntries(answers) };
  };
  return { item: { id, type: "question", questions }, reply };
}

const REFUSED = { action: "decline", content: null, _meta: null };

/** What the chat cannot do for a server, in its own words. */
function refusedServer({ serverName, mode, message, title, description, url }: Params): string {
  const wish =
    mode === "url"
      ? t().rights.openPage(String(url))
      : mode === "openai/userVerification"
        ? t().rights.confirm
        : t().rights.fillForm;
  const words = [message, title, description].flatMap((part) => text(part) ?? []).join(". ");
  return t().rights.serverAsks(String(serverName), wish, words);
}

/** Another server wants to be sure about a tool. Forms of its own are refused: there is nothing to show them with. */
function askServer(id: string, params: Params): CodexAsk | string {
  const { serverName, message, _meta } = params;
  const meta = (_meta ?? {}) as Params;
  if (meta.codex_approval_kind !== "mcp_tool_call") return refusedServer(params);
  const accepted = (more: Params | null) => ({ action: "accept", content: {}, _meta: more });
  const session = Array.isArray(meta.persist) && meta.persist.includes("session");
  const about = {
    tool: `mcp__${serverName}__${meta.tool_name}`,
    input: (meta.tool_params ?? {}) as Record<string, unknown>,
    reason: text(message),
    always: session ? t().rights.thisTool : undefined,
  };
  return permission(id, about, { allow: accepted(null), always: accepted({ persist: "session" }), deny: REFUSED });
}

/**
 * Reads a question. The answer is the question for the user, or a text when it has to be refused at once with
 * `REFUSED`, or nothing for what this app does not know.
 */
export function readAsk(
  method: string,
  params: Params,
  requestId: string | number,
  inputOf: (itemId: string) => Record<string, unknown> | undefined,
): CodexAsk | string | undefined {
  // One action may be asked about twice, for example once more without the sandbox. Numbers of the requests begin
  // anew with every process.
  const id = `ask:${params.turnId}:${requestId}`;
  switch (method) {
    case "item/commandExecution/requestApproval":
      return askCommand(id, params);
    case "item/fileChange/requestApproval":
      return askEdit(id, params, inputOf(String(params.itemId)));
    case "item/permissions/requestApproval":
      return askRights(id, params);
    case "item/tool/requestUserInput":
      return askQuestions(id, params);
    case "mcpServer/elicitation/request":
      return askServer(id, params);
    default:
      return undefined;
  }
}

export const refusal = REFUSED;

/** Only this time: a lasting rule would outlive the mode. */
export const ALLOWED: PermissionAnswer = { kind: "allow" };

/** With all rights nobody is asked for a permission. What only the user can know is still asked. */
export const isFree = ({ item }: CodexAsk, mode: string | undefined): boolean =>
  mode === "bypassPermissions" && item.type === "permission";

/** Answers as they stay in the chat: a password is not among them. */
function shownAnswers(questions: ChatQuestion[], answers: Record<string, string>): Record<string, string> {
  const secrets = questions.filter(({ secret, question }) => secret && answers[question]);
  return { ...answers, ...Object.fromEntries(secrets.map(({ question }) => [question, t().conversation.hidden])) };
}

/** The item with the answer of the user in it. */
export function answered(item: AskItem, answer: PermissionAnswer): AskItem {
  if (item.type === "question") {
    return { ...item, answers: answer.kind === "answers" ? shownAnswers(item.questions, answer.answers) : {} };
  }
  const { kind } = answer;
  return { ...item, answer: kind === "allow" ? "allowed" : kind === "always" ? "always" : "denied" };
}
