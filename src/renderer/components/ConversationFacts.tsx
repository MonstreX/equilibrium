import { accountFor, accountsOf, isOpenIn } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import type { SavedSession } from "@shared/api";
import { perLanguage, t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";

const day = perLanguage((language) => new Intl.DateTimeFormat(language, { dateStyle: "medium" }));
const sizeIn = (unit: "kilobyte" | "megabyte") =>
  perLanguage((language) => new Intl.NumberFormat(language, { style: "unit", unit, maximumFractionDigits: 1 }));
const kilobytes = sizeIn("kilobyte");
const megabytes = sizeIn("megabyte");
export const sizeText = (size: number) =>
  size < 1_000_000 ? kilobytes().format(size / 1000) : megabytes().format(size / 1_000_000);

interface Props {
  app: AppState;
  project: Project | undefined;
  one: SavedSession;
}

/** The account of the tab it is open in, or all that have it. Some agents share conversations only by projects. */
export function accountsText({ app, project, one }: Props): string {
  const tab = app.tabs.find((tab) => isOpenIn(tab, one.sessionId));
  const own = tab?.kind === "chat" || tab?.kind === "terminal" ? accountFor(app, tab, one.provider) : undefined;
  if (own) return own.name;
  const isShared = aboutAgent(one.provider).shares === "everything" || project !== undefined;
  return accountsOf(app, one, one.provider)
    .filter(({ dir }) => isShared || dir === null)
    .map(({ name }) => name)
    .join(", ");
}

/** What is known of a conversation without reading it. */
export function ConversationFacts(props: Props) {
  const { project, one } = props;
  const { folder, model, branch, createdAt, size } = one;
  const words = t().past.facts;
  const facts = [
    [words.project, project?.name],
    [words.folder, folder],
    [words.agent, [aboutAgent(one.provider).name, model].filter(Boolean).join(" · ")],
    [words.accounts, accountsText(props)],
    [words.branch, branch],
    [words.begun, createdAt && day().format(createdAt)],
    [words.size, size && sizeText(size)],
  ];
  return (
    <dl className="facts">
      {facts.map(
        ([name, value]) =>
          value && (
            <div key={name} className="facts__fact">
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}
