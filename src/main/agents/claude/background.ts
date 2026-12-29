import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { BackgroundWork } from "@shared/types";

type System = Extract<SDKMessage, { type: "system" }>;
type Of<T extends System["subtype"]> = Extract<System, { subtype: T }>;
type Listed = Of<"background_tasks_changed">["tasks"][number];

interface Task extends BackgroundWork {
  /** One start of the task: when it goes on later, it has the same number, but another run. */
  run?: string;
  /** Nobody waits for it: neither the answer nor the subagent that has started it. */
  apart: boolean;
  /** The subagent that has started it. */
  parent?: string;
}

const KINDS: Record<string, BackgroundWork["kind"]> = { local_agent: "agent", local_bash: "command" };
const OVER = ["completed", "failed", "killed"];

/** Follows what Claude Code does beside its answer: all subagents, and the commands the answer does not wait for. */
export class ClaudeBackground {
  private readonly tasks = new Map<string, Task>();
  /** What Claude Code itself does not count as work. */
  private readonly hidden = new Set<string>();
  private told = "[]";

  /** All that goes on now, or nothing if the message has not changed it. */
  read(message: SDKMessage): BackgroundWork[] | undefined {
    if (message.type === "result") this.endTurn();
    else if (message.type === "system") this.follow(message);
    else return undefined;
    const list = this.list();
    const text = JSON.stringify(list);
    if (text === this.told) return undefined;
    this.told = text;
    return list;
  }

  private list(): BackgroundWork[] {
    const shown = [...this.tasks.values()].filter(({ kind, apart }) => apart || kind === "agent");
    return shown.map(({ run: _run, apart: _apart, parent: _parent, ...work }) => work);
  }

  private follow(message: System): void {
    switch (message.subtype) {
      case "task_started":
        this.start(message);
        return;
      case "task_progress":
        this.progress(message);
        return;
      case "task_updated":
        this.update(message);
        return;
      case "task_notification":
        if (this.known(message)) this.end(message.task_id);
        return;
      case "background_tasks_changed":
        this.replace(message.tasks.filter(({ ambient, task_id }) => !ambient && !this.hidden.has(task_id)));
        return;
      default:
    }
  }

  /** The task a message is about. Words about an earlier run may come late. */
  private known({ task_id, run_id }: { task_id: string; run_id?: string }): Task | undefined {
    const task = this.tasks.get(task_id);
    return task?.run && run_id && run_id < task.run ? undefined : task;
  }

  private start(message: Of<"task_started">): void {
    const { task_id: id, run_id: run, description, task_type = "", workflow_name, is_backgrounded } = message;
    if (message.ambient || message.skip_transcript) {
      this.hidden.add(id);
      return;
    }
    this.hidden.delete(id);
    this.tasks.set(id, {
      ...{ id, run, kind: KINDS[task_type] ?? "other", since: Date.now() },
      text: [workflow_name, description].filter(Boolean).join(": "),
      // Only for agents and commands it is told at all.
      apart: is_backgrounded !== false,
      parent: message.parent_task_id,
    });
  }

  private progress(message: Of<"task_progress">): void {
    const task = this.known(message);
    if (!task) return;
    const { usage, last_tool_name: tool, summary: note } = message;
    Object.assign(task, { tokens: usage.total_tokens || undefined, tool, note });
  }

  private update(message: Of<"task_updated">): void {
    const task = this.known(message);
    if (!task) return;
    const { status, description, is_backgrounded } = message.patch;
    if (status && OVER.includes(status)) this.end(task.id);
    if (description) task.text = description;
    if (is_backgrounded !== undefined) task.apart = is_backgrounded;
  }

  /** Claude Code tells all that is in the background now, so nothing stays here because of a lost word. */
  private replace(listed: Listed[]): void {
    const ids = new Set(listed.map(({ task_id }) => task_id));
    for (const [id, { apart }] of this.tasks) if (apart && !ids.has(id)) this.end(id);
    for (const { task_id: id, run_id: run, task_type, description: text } of listed) {
      const task = this.tasks.get(id);
      if (task) task.apart = true;
      else this.tasks.set(id, { id, run, kind: KINDS[task_type] ?? "other", text, since: Date.now(), apart: true });
    }
  }

  /** What the answer has waited for has ended with it. */
  private endTurn(): void {
    const waited = [...this.tasks.values()].filter((task) => !this.goesOn(task));
    for (const { id } of waited) this.tasks.delete(id);
  }

  /** A subagent that nobody waits for goes on, and so does what it waits for itself. */
  private goesOn({ apart, parent }: Task): boolean {
    const starter = this.tasks.get(parent ?? "");
    return apart || (starter !== undefined && this.goesOn(starter));
  }

  /** What a subagent has waited for ends with it. */
  private end(id: string): void {
    this.tasks.delete(id);
    for (const task of [...this.tasks.values()]) if (task.parent === id && !task.apart) this.end(task.id);
  }
}
