import { openFile } from "../files/store";
import type { LinkBase } from "./links";

/** Opens a file that a text or an action tells of. */
export async function openLinked({ projectId, around }: LinkBase, path: string, line?: number): Promise<void> {
  if (!projectId) return;
  const opening = () => openFile(projectId, path, line);
  await (around ? around(opening) : opening());
}
