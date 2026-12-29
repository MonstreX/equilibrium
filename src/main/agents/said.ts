import type { ProviderId } from "@shared/agents";
import type { Said } from "../chat/text-lines";
import { saidToClaude } from "./claude/said";
import { saidToCodex } from "./codex/said";

/** What was said, out of the lines of their files. Only this goes into the thread with the index: no SDK, no processes.
 * The conversations of the other agents are not in files the app can read. */
const SAID: Partial<Record<ProviderId, Said>> = { claude: saidToClaude, codex: saidToCodex };

export const saidTo = (id: ProviderId): Said => SAID[id] ?? (() => undefined);
