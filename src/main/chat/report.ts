import type { ChatReport, LimitWindow, ReportLimit } from "@shared/types";
import type { AgentEvents } from "./agent";

type Questions = Record<string, () => Promise<unknown>>;

/** What the agent has answered; a part is missing if it failed. */
type Told<T extends Questions> = { [Part in keyof T]?: Awaited<ReturnType<T[Part]>> };

/** Asks for all parts at once. One that fails tells its reason and does not take the others with it. */
export async function askParts<T extends Questions>(questions: T): Promise<{ told: Told<T>; problems: string[] }> {
  const told: Told<T> = {};
  const problems = new Set<string>();
  const ask = async (part: keyof T) => {
    try {
      told[part] = (await questions[part]()) as Told<T>[keyof T];
    } catch (error) {
      problems.add((error as Error).message);
    }
  };
  await Promise.all(Object.keys(questions).map(ask));
  return { told, problems: [...problems] };
}

/** The bars of the app show the same fresh numbers as the panel. */
export function tellLimits(events: Pick<AgentEvents, "limits">, { limits }: Pick<ChatReport, "limits">): void {
  const common = (wanted: ReportLimit["kind"]): LimitWindow | undefined => {
    const limit = limits.find(({ kind, model }) => kind === wanted && !model);
    if (!limit) return undefined;
    const { usedPercent, resetsAt, minutes } = limit;
    return { usedPercent, resetsAt, ...(minutes ? { minutes } : {}) };
  };
  const [fiveHour, weekly] = [common("fiveHours"), common("week")];
  if (fiveHour || weekly) events.limits({ fiveHour, weekly });
}
