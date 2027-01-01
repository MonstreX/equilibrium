/** Lets the steps of a tab come one after another: two at once would start two agents, or the end of one would take the other with it. */
export function inTurns(): <T>(tabId: string, step: () => Promise<T>) => Promise<T> {
  const steps = new Map<string, Promise<unknown>>();
  return (tabId, step) => {
    const result = (steps.get(tabId) ?? Promise.resolve()).then(step);
    const done = result.catch(() => undefined);
    steps.set(tabId, done);
    void done.then(() => {
      if (steps.get(tabId) === done) steps.delete(tabId);
    });
    return result;
  };
}
