# Terminals

[Contents](README.md) · Back: [Accounts and limits](accounts.md) · Next: [Files and Git](files-and-git.md)

## Opening one

`+` → **Terminal** opens the usual shell in the folder of the project. The arrow beside it has the others: PowerShell, cmd, Git Bash and your WSL systems; on Linux the shells you have. Folders are translated
between Windows and WSL by themselves. In projects inside WSL there is no cmd, because it cannot work in such folders.

## Copying and pasting

- What you select with the mouse is copied at once. This can be switched off in **Settings** → **General**.
- `Ctrl` + `C` copies if something is selected, otherwise it interrupts the command.
- `Ctrl` + `V` pastes. A picture is saved to a file, and its path is typed. So you can show a screenshot to an agent in a terminal, too.
- `Shift` + mouse selects also when a program uses the mouse.
- Before several lines go into a shell without the input field, the app asks, because the shell would run them at once.

All keys work in every keyboard layout.

## The input field

In PowerShell and bash you write the command in a field at the bottom, as in an ordinary editor: with the mouse, with selection, in several lines (`Shift` + `Enter`).

| Key | What it does |
|---|---|
| `Tab` | Completes |
| `↑` `↓` | Earlier commands |
| `Ctrl` + `R` | Search in the history |
| `Ctrl` + `L` | Clears the screen |
| `Ctrl` + `D` | Leaves the shell, if the field is empty |

While a program or an agent runs, the field is hidden and the keys go to the program. If you prefer to type into the shell itself, switch off **Input field at the bottom of the terminal** in
**Settings** → **Terminal**.

After every command stand its exit code and its time; **Copy output** takes only what this command has printed.

## Panes

One tab can hold several terminals side by side.

| Key | What it does |
|---|---|
| `Ctrl` + `Shift` + `D` | Splits to the right |
| `Ctrl` + `Shift` + `E` | Splits down |
| `Ctrl` + `Alt` + arrows | Goes to another pane |
| `Ctrl` + `Shift` + `W` | Closes the pane |

A useful pair: the server at the left, the shell for your own commands at the right.

`Ctrl` + `Shift` + `F` searches in the output. Links and paths of files in the output can be clicked.

## Commands of a project

What you start every day need not be typed. In the menu of the project choose **Project commands…** and give a name, a shell and the command line, for example "Server", `npm run dev`. A command can have its own
folder.

It is in the `+` menu then, under **Commands of the project**, and works in a tab of its own with **Run**, **Stop** and **Restart**. Stopping ends all of its processes, inside WSL too. After a restart of the app the tab is there, but the
command waits for **Run**.

An address such as `localhost:3000` in the output opens in the [built-in browser](browser.md) with one click.

## Agents in a terminal

Choose **Terminal** in the window of a new session, and the agent runs with its own interface, under the account you have chosen. You can also type `claude` or `codex` in any terminal: it runs under the usual account of the project, and
the app shows its state and limits as well.

After a restart of the app these sessions go on by themselves. If you would rather decide each time, switch off **Continue agents in terminals after a restart** in **Settings** → **Agents and accounts**: the command is typed in then and waits for
`Enter`.
