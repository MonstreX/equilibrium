import { t } from "@shared/texts";
import type { FileTab } from "@shared/types";
import type { Drafts } from "../files/drafts";
import { writeContent } from "../files/write";
import type { Store } from "../store";
import type { CoreHandlers } from "./dispatch";

/** Changes of files in their tabs. The window names only the tab, so nothing but the file shown there is written. */
export class EditDesk {
  constructor(
    private readonly store: Store,
    private readonly drafts: Drafts,
  ) {}

  handlers() {
    return {
      saveFile: (tabId, text, version) => {
        const { projectId, path } = this.tab(tabId);
        const project = this.store.project(projectId);
        return writeContent(project.env, project.path, path, text, version);
      },
      fileDraft: (tabId, draft) => {
        const tab = this.tab(tabId);
        if (draft) this.drafts.save(tabId, draft);
        else this.drafts.remove(tabId);
        if (Boolean(tab.unsaved) === Boolean(draft)) return;
        this.store.update(() => {
          if (draft) tab.unsaved = true;
          else delete tab.unsaved;
        });
      },
      readDraft: (tabId) => this.drafts.read(this.tab(tabId).id),
    } satisfies Partial<CoreHandlers>;
  }

  /** The user has closed the tab. */
  closed(tabId: string): void {
    this.drafts.remove(tabId);
  }

  private tab(tabId: string): FileTab {
    const tab = this.store.tab(tabId);
    if (tab.kind !== "file") throw new Error(t().common.notFile);
    return tab;
  }
}
