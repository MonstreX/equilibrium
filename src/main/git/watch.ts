import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { isHost } from "@shared/env";
import { ownProjects } from "@shared/machines";
import type { Project } from "@shared/types";
import { hostPath } from "../env/paths";
import type { Store } from "../store";
import { gitFolder } from "./call";

const PERIOD_MS = 2000;
/** A folder may become a repository later, so a refusal is asked about again. */
const RETRY_MS = 30_000;

interface Watched {
  folder: string | null;
  askedAt: number;
  seen?: string;
}

/**
 * Notices commits and changes of the branch that were made elsewhere. Windows does not report changes in WSL folders,
 * so two small files are looked at from time to time: the current branch and the index.
 */
export class GitWatcher {
  private readonly watched = new Map<string, Watched>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly store: Store,
    private readonly onChange: (projectId: string) => void,
  ) {}

  start(): void {
    this.stop();
    const timer = setTimeout(async () => {
      await Promise.all(this.projects().map((project) => this.look(project)));
      // It may have been stopped, or started anew, while the files were read.
      if (this.timer === timer) this.start();
    }, PERIOD_MS);
    this.timer = timer;
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Reading a file in a WSL system keeps the system running, so only the project in use is looked at there. */
  private projects(): Project[] {
    const { projects, activeProjectId } = this.store.state;
    return ownProjects(projects).filter(
      ({ id, env, inactive }) => !inactive && (isHost(env) || id === activeProjectId),
    );
  }

  async look(project: Project): Promise<void> {
    const watched = await this.find(project);
    if (!watched.folder) return;
    const folder = hostPath(project.env, watched.folder);
    const [head, index] = await Promise.all([
      readFile(join(folder, "HEAD"), "utf8").catch(() => ""),
      stat(join(folder, "index")).then(
        ({ mtimeMs }) => mtimeMs,
        () => 0,
      ),
    ]);
    const now = `${head}${index}`;
    if (watched.seen !== undefined && watched.seen !== now) this.onChange(project.id);
    watched.seen = now;
  }

  private async find({ id, env, path }: Project): Promise<Watched> {
    let watched = this.watched.get(id);
    if (!watched || (!watched.folder && Date.now() - watched.askedAt > RETRY_MS)) {
      const folder = await gitFolder(env, path);
      const appeared = watched !== undefined && folder !== null;
      watched = { folder, askedAt: Date.now() };
      this.watched.set(id, watched);
      if (appeared) this.onChange(id);
    }
    return watched;
  }
}
