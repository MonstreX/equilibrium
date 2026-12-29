/** The model the user has chosen. Earlier versions of the app offered "default", which names none. */
export const namedModel = (chosen: string | undefined): string | undefined =>
  chosen === "default" ? undefined : chosen;

/**
 * Whether the conversation has got another model than the user's choice, for example by `/model`: the choice was in
 * force `before`, and `now` it is not. A choice that has never come into force stays for the next start.
 */
export const isReplaced = (chosen: string | undefined, before: string | undefined, now: string | undefined): boolean =>
  !!now && !!namedModel(chosen) && chosen === before && now !== before;
