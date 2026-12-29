import { isDone, tasksOf } from "@shared/tasks";
import { t } from "@shared/texts";
import type { AgentTask, ChatItem, ChatTab } from "@shared/types";
import { useEffect, useMemo, useRef } from "react";
import { IconButton } from "../components/IconButton";
import { Icon } from "../icons/Icon";
import { bridge, showError } from "../state";
import { FoldingPanel } from "./FoldingPanel";
import { foldTasks, useChats } from "./store";

function TaskList({ tasks, works }: { tasks: AgentTask[]; works: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  const current = tasks.find(({ status }) => status === "in_progress")?.id;
  // A long list goes on with the work.
  useEffect(() => {
    if (current) list.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <ol className={`tasks__list${works ? " tasks__list--works" : ""}`} ref={list}>
      {tasks.map(({ id, text, status }) => (
        <li
          key={id}
          className={`tasks__task tasks__task--${status}`}
          aria-current={id === current ? "step" : undefined}
        >
          <span className="tasks__sign">{status === "completed" && <Icon name="check" />}</span>
          <span>
            {text}
            <span className="visually-hidden">, {t().chat.taskStates[status]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

interface Props {
  tab: ChatTab;
  items: ChatItem[];
  /** The agent has not ended its turn. */
  works: boolean;
}

/** What the agent has set itself to do, over the message field; folded, only what it does now. */
export function TaskPanel({ tab, items, works }: Props) {
  const { id: tabId, tasksClosed } = tab;
  const tasks = useMemo(() => tasksOf(items), [items]);
  const folded = useChats((view) => view.foldedTasks[tabId] ?? false);
  if (tasks.length === 0 || tasksClosed) return null;
  const close = () => bridge.invoke("chatCloseTasks", tabId).catch(showError);
  const now = tasks.find(({ status }) => status === "in_progress");
  return (
    <FoldingPanel
      name={t().chat.tasks}
      count={t().terminal.position(tasks.filter(isDone).length, tasks.length)}
      now={now && (now.doing || now.text)}
      folded={folded}
      onFold={(value) => foldTasks(tabId, value)}
      buttons={<IconButton icon="close" label={t().chat.closeTasks} onClick={close} />}
    >
      <TaskList tasks={tasks} works={works} />
    </FoldingPanel>
  );
}
