import { t } from "@shared/texts";
import { Icon } from "../icons/Icon";
import { newsFor, openAbout, useAbout } from "./updates";

/** What a press leads to; with a newer version also that. */
function useHint(): { hint: string; hasNews: boolean } {
  const news = useAbout(newsFor);
  const version = useAbout(({ update }) => update?.release?.version ?? "");
  const words = {
    offered: () => t().about.available(version),
    ready: () => t().about.ready(version),
    updated: () => t().about.hasUpdated,
  };
  const { title } = t().about;
  return { hint: news ? `${title}. ${words[news]()}` : title, hasNews: news !== null };
}

/** Stands beside the settings; a dot tells of a newer version. */
export function AboutButton({ className }: { className: string }) {
  const { hint, hasNews } = useHint();
  return (
    <button type="button" className={`about-button ${className}`} title={hint} aria-label={hint} onClick={openAbout}>
      <Icon name="info" />
      {hasNews && <span className="about-button__news" />}
    </button>
  );
}
