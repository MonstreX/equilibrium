import type { AgentTask, ChatItem } from "./types";

type ToolItem = Extract<ChatItem, { type: "tool" }>;
type Input = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function statusOf(value: unknown): AgentTask["status"] | undefined {
  if (value === "inProgress") return "in_progress";
  return value === "pending" || value === "in_progress" || value === "completed" ? value : undefined;
}

/** Some tools give the whole list every time. */
function wholeList(rows: unknown, name: "content" | "step"): AgentTask[] {
  return (Array.isArray(rows) ? (rows as Input[]) : []).map((row, index) => ({
    id: String(index),
    text: text(row[name]),
    doing: text(row.activeForm),
    status: statusOf(row.status) ?? "pending",
  }));
}

/** Claude Code tells the number of a new task only in its answer. */
function created(tasks: AgentTask[], { input, result = "" }: ToolItem): AgentTask[] {
  const id = result.match(/^Task #(\S+) created/)?.[1];
  if (!id) return tasks;
  // A list that begins anew may count from one again.
  const others = tasks.filter((task) => task.id !== id);
  return [...others, { id, text: text(input.subject), doing: text(input.activeForm), status: "pending" }];
}

function updated(tasks: AgentTask[], { input }: ToolItem): AgentTask[] {
  // Claude Code also takes the other names from its model.
  const id = String(input.taskId ?? input.task_id ?? input.id ?? "");
  if (input.status === "deleted") return tasks.filter((task) => task.id !== id);
  const change = (task: AgentTask): AgentTask => {
    const status = statusOf(input.status) ?? task.status;
    return {
      id,
      text: text(input.subject) || task.text,
      doing: text(input.activeForm ?? input.active_form) || task.doing,
      status,
      past: (task.past && status === "completed") || undefined,
    };
  };
  return tasks.map((task) => (task.id === id ? change(task) : task));
}

type Step = (tasks: AgentTask[], item: ToolItem) => AgentTask[];
const same: Step = (tasks) => tasks;
/** Not from an agent, see `savedTasks`. */
const SAVED = "SavedTasks";

const STEPS = new Map<string, Step>(
  Object.entries({
    TaskCreate: created,
    TaskUpdate: updated,
    TaskList: same,
    TaskGet: same,
    // A subagent has a list of its own here.
    TodoWrite: (tasks, { input, parentId }) => (parentId ? tasks : wholeList(input.todos, "content")),
    CodexPlan: (_tasks, { input }) => wholeList(input.plan, "step"),
    [SAVED]: (_tasks, { input }) => input.tasks as AgentTask[],
  } satisfies Record<string, Step>),
);

/** Whether an item may change the list, also by its failure. */
export const isTaskTool = (item: ChatItem): boolean => item.type === "tool" && STEPS.has(item.name);

/** An action that only keeps the list. The panel shows what it has done, so it is no news in the conversation. */
export const isTaskStep = (item: ChatItem): item is ToolItem =>
  item.type === "tool" && item.status !== "error" && STEPS.has(item.name);

export const isDone = ({ status }: AgentTask): boolean => status === "completed";

/** With those that are not shown any more. */
export function allTasks(items: ChatItem[]): AgentTask[] {
  let tasks: AgentTask[] = [];
  for (const item of items) {
    // Another agent has a list of its own.
    if (item.type === "agent") tasks = [];
    if (item.type === "user" && !item.queued && tasks.every(isDone))
      tasks = tasks.map((task) => ({ ...task, past: true }));
    if (isTaskStep(item)) tasks = STEPS.get(item.name)?.(tasks, item) ?? tasks;
  }
  return tasks;
}

/** The list as it is now. One that is done goes away with the next message of the user. */
export const tasksOf = (items: ChatItem[]): AgentTask[] => allTasks(items).filter(({ past }) => !past);

export const SAVED_TASKS = "saved-tasks";

/** A list as one item at the end of a saved conversation: what has led to it may lie before the part that is shown. */
export function savedTasks(all: AgentTask[]): ChatItem | undefined {
  if (all.length === 0) return undefined;
  // A list that is done has been seen before the conversation was closed.
  const tasks = all.every(isDone) ? all.map((task) => ({ ...task, past: true })) : all;
  return { id: SAVED_TASKS, type: "tool", name: SAVED, input: { tasks }, status: "done" };
}
