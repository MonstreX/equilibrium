/**
 * For questions that come faster than their answers, such as those of a moving pointer: one is on its way at most, and
 * after it only the newest counts.
 */
export function newestOnly<T>(ask: (value: T) => Promise<void>): (value: T) => Promise<void> {
  let busy = false;
  let next: { value: T } | undefined;
  return async (value) => {
    next = { value };
    if (busy) return;
    busy = true;
    while (next) {
      const { value: newest } = next;
      next = undefined;
      // One that fails is no reason to leave out the next.
      await ask(newest).catch(() => undefined);
    }
    busy = false;
  };
}
