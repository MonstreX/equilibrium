# Files

[Contents](README.md) · Back: [Terminals](terminals.md) · Next: [Git](git.md)

The button with the folder in the toolbar shows the files of the project in the panel at the right. The one with the branch shows [git](git.md) in the same place.

## The tree

- The tree leaves out what `.gitignore` names. The colour of a name shows its state in git: new, modified, deleted.
- A click opens a file in a tab: code with colours, pictures as pictures, Markdown formatted, with a switch to its source.
- **Open file…** in the `+` menu finds a file by a part of its name or path. This is the quickest way in a big project.
- Drag a file into a chat to name it to the agent, or into a terminal to type its path.

The buttons above an open file lead out of the app: **Open in editor** and **Show in Explorer**. Which program that is, is chosen in **Settings** → **Files and git** → **Program for “Open in editor”**.

## Small edits

**Edit** (the pencil) turns the view into a simple editor with the keys of VS Code; `Ctrl` + `S` saves. It is made for a word or a line, not in place of your editor.

If another program or an agent has changed the file meanwhile, the app says so before it writes, and you decide. What you have not saved is kept after a restart. Files over 1 MB and those that are not in UTF-8 can only be read.
