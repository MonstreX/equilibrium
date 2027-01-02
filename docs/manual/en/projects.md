# The window and projects

[Contents](README.md) · Back: [Quick start](quick-start.md) · Next: [Chats](chats.md)

![The window](images/window.png)

From left to right: the toolbar, the projects, the tabs of the open project, its files and git.

## The toolbar

| Place | What it does |
|---|---|
| Top | Shows and hides the projects |
| | Opens the **Conversations of all projects** (the clock) |
| | Shows and hides the files |
| | Shows and hides git |
| Bottom | About the app: version, logs, how to report a defect |
| | **Updates**. A dot tells that there is a newer version |
| | **Settings** |

What is open has a line at its edge. Files and git share one panel. Panels can be dragged by their header to another side, and their width by the edge.

Do you need more room? **Show only icons** above the projects makes their panel narrow. Point at it, and it opens with the names and menus until you leave it. **Keep the panel open** in the same place brings it back for good.

At the top right of the window stand two short summaries: the lines changed since the last commit, and how many agents wait, work or are
busy in the background. A click on the second one leads to the next such agent, in whatever project it is.

## The signs

You need not look into every tab. The corner of a project's picture shows the most urgent thing in it:

| Sign | Meaning | What to do |
|---|---|---|
| Pulsing yellow dot | An agent waits for your answer | Open it: nothing goes on without you |
| Light running round small squares, or the sign you have chosen | An agent works | Nothing |
| Pulsing green dot | There is an answer you have not seen | Read it when you have time |
| Still dot | The answer is ready, but something still runs in the background | Nothing, or look at the panel **In the background** |
| Pause sign | No agent works | Nothing |

A tab shows the same by the picture of its agent. A closed group shows the signs of all its projects, and a click on one leads there.

Before the path stands the sign of the agent in the active tab. Two thin bars below the picture mean: a limit of its agents is at least half used. Green is the limit of five hours, blue that of the week. More about them is in
[Accounts and limits](accounts.md#the-bars).

## Tabs

The `+` menu beside the tabs opens everything:

- **Recent**: the last three different things you opened in this project, with their account and view. One click repeats them.
- **Session with an agent…**: a new conversation or an old one.
- **Terminal**: the usual shell. The arrow beside it has the others.
- **Browser**, **Open file…** and **Commands of the project**.

Tabs are dragged into another order. A double click or `F2` renames a tab. Before a chat or a terminal is closed the app asks; how often, you decide in
**Settings** → **General** → **Ask before closing a chat or a terminal**. Closing a chat does not delete the conversation.

## The menu of a project

It opens with the three dots or with the right mouse button.

- **Name and icon…**: another name, a picture, or a colour for the letter.
- **Project commands…**: servers and other commands you start often, see [Terminals](terminals.md#commands-of-a-project).
- **Move to group**: see below.
- **Make inactive**: see below.
- **Remove from the list…**: takes the project only out of the list. Files and conversations stay on the disk.

## Groups

When the list gets long, sort it into groups: work, study, one customer each. **New group…** is in the `+` menu of the projects and in the menu of
a project. A group has a name, a sign and a colour.

- Drag a project onto a group, or choose the group in its menu.
- A click on the line of a group folds it. **Fold the other groups** leaves only this one open.
- Removing a group leaves its projects in the list.

## Projects you do not need now

**Make inactive** stops everything that works in the project and moves it down into the section **Inactive**. Its tabs, drafts and conversations stay. Point
at it to see what was open there. A click brings it back, and its tabs go on.

This is the right thing for a project that rests for a week: it uses no memory and does not distract, and nothing is lost.

## Everything comes back

After a restart you find all projects, tabs, their order, open files, folders of the terminals and texts you have not sent. Sessions of agents go on when you
open their tabs. Servers and other commands do not start by themselves: they have a **Run** button. What exactly is kept is in
[How it works](how-it-works.md#what-comes-back).
