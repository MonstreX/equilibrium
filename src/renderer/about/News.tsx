import { currentLanguage, perLanguage, t } from "@shared/texts";
import type { NewsSection, ReleaseNotes } from "@shared/updates";
import { Icon, type IconName } from "../icons/Icon";

const day = perLanguage((language) => new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }));

/** The day of a publication as the user writes it. */
export const dayOf = ({ date }: ReleaseNotes): string => day().format(new Date(date));

const SIGNS: Record<NewsSection["kind"], IconName> = { new: "plus", better: "up", fixed: "check" };

function Section({ kind, points }: NewsSection) {
  return (
    <section className="news__section">
      <h4 className={`news__kind news__kind--${kind}`}>
        <Icon name={SIGNS[kind]} />
        {t().about.kinds[kind]}
      </h4>
      <ul className="news__points">
        {points.map((point) => (
          <li key={point.en}>{point[currentLanguage()]}</li>
        ))}
      </ul>
    </section>
  );
}

/** What is new in a version. It is data and not a page: nothing in it is taken for a tag or a link. */
export function News({ version, notes }: { version: string; notes: ReleaseNotes | null }) {
  return (
    <section className="news" aria-label={t().about.newsOf(version)}>
      <h3 className="news__title">{t().about.newsOf(version)}</h3>
      {notes?.title && <p className="news__summary">{notes.title[currentLanguage()]}</p>}
      {notes ? (
        // Two sections of a kind would be a mistake of the file; the first point tells them apart.
        notes.sections.map((section) => <Section key={`${section.kind} ${section.points[0]?.en}`} {...section} />)
      ) : (
        <p className="remark">{t().about.noNews}</p>
      )}
    </section>
  );
}
