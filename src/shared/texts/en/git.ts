/** The panel of git: branches, and what goes to a server and comes from it. */
export const git = {
  gitPanel: {
    findBranch: "Find a branch",
    here: "On this computer",
    onServer: (name: string) => `On the server (${name})`,
    noneFound: "No such branch",
    newBranch: "New branch…",
    newTitle: "New branch",
    newName: "Name of the branch",
    newFrom: (branch: string | null) =>
      `It begins at the last commit of ${branch ? `“${branch}”` : "the project"}. Changes without a commit stay in the files.`,
    create: "Create",
    names: { fetch: "Fetch", pull: "Pull", push: "Push" },
    works: {
      switch: "Switching the branch",
      fetch: "Fetch is running",
      pull: "Pull is running",
      push: "Push is running",
    },
    isBusy: "Git is still at work in this project.",
    fetchHint: "Asks the server what is new there. The files stay as they are.",
    noUpstreamYet: "The server does not have this branch yet.",
    fetched: "The server has answered",
    pullTitle: "Pull now?",
    pulled: (count: number) => `Commits that have come: ${count}`,
    nothingPulled: "Nothing new on the server",
    pushTitle: (place: string) => `Push to ${place}`,
    isNew: "The server does not have this branch yet. It begins there with this Push.",
    isBehind: (count: number) =>
      `The server has commits that are missing here: ${count}. It will refuse the Push. Do a Pull first.`,
    nothingToPush: "The server has all commits of this branch.",
    commitsToPush: (count: number) => `Commits that go to the server: ${count}`,
    andMore: (count: number) => `Older ones that go as well: ${count}`,
    pushed: (place: string) => `Sent to ${place}`,
  },
};
