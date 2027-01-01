# If something goes wrong

[Contents](README.md) · Back: [Settings and keys](settings.md)

## Agents

### "not installed", though the agent is there

- For a project inside WSL the agent has to be installed in that Linux system, not in Windows.
- If you have just installed it, restart the app. On a server that is not needed.
- Try the command, for example `claude --version`, in an ordinary terminal of the same system. If it does not work there either, repair the installation of the agent first.

### "not logged in"

Press **Log in** beside it. If the login is done but the window has not noticed, press **I have logged in**.

### "This conversation is open in another program"

Codex lets only one program work with a conversation. The message names the program if it can be found out. Close the conversation there and press **Start again**. After a terminal with Codex was closed, it may hold the conversation for another
minute.

### The agent does not see a new rule, skill or server

Agents read them at their start. Close the tab and open the conversation again from the list.

### The limits are missing or pale

Pale means old: press **Refresh limits** in the choice below the input field. Limits are known only for Claude Code and Codex. If you have your own status line in Claude Code on Windows, the app leaves it alone and does not show the context of an agent in
a terminal.

## Conversations

### I cannot find an old conversation

1. Look above the list: is the system ticked and searched? A WSL system that does not run has to be started with the sign beside it.
2. Is it in the archive? Tick **Archive**.
3. The project and the agent above the list may leave it out: choose **All projects** and **All agents**.
4. If you search by words and the list says that messages are still being read, wait for the end.

### "Its folder is not there any more"

The folder of the project was moved or deleted. You can still read the conversation with the magnifier and hand it over to another project.

## Terminal and browser

### A program in the terminal behaves oddly with the input field

Switch off **Input field at the bottom of the terminal** in **Settings** → **Terminal**.

### `localhost` does not open, and the server runs in WSL

Look into the output of the server first: is it running, and on which port? If so, Windows may have stopped passing `localhost` on to WSL. `wsl --shutdown` in PowerShell helps. It stops all WSL systems with everything that works in them.

### The agent says that it has no browser

- **Agents can use the built-in browser** has to be on in **Settings** → **Browser**, and the agent has to be started after that.
- Agents other than Claude Code and Codex have the browser only in chats.

## Servers

### The server cannot be connected

The window says why, and below it stand the words of `ssh` itself. Try the same address with `ssh` in an ordinary terminal: if it does not work there either, the cause is outside of the app. Options such as a jump host belong into `~/.ssh/config`; enter the name from
there as the address.

### The app tries to connect all the time

Press **Stop trying** in the menu of the project, see [Projects on a server](servers.md#when-the-server-cannot-be-reached-for-long).

### The key of the server has changed

Either the server was set up anew, or somebody stands between you and it. Ask whoever runs it. Only if you know the reason, run the command that the window shows and connect again.

### The agents have stopped after the connection ended

The server ends everything together with your login. Run `loginctl enable-linger` there once and connect again.

### The browser shows no page of the server

- **Does the program there listen at it?** means that nothing answers at this port: look into the output of the program.
- If the server does not pass connections on, its administrator has to allow it: `AllowTcpForwarding yes` in `/etc/ssh/sshd_config`.

### "The last run ended with a crash or together with the computer"

After a restart of the server this is normal. Projects, tabs and conversations are back, only what ran in terminals has ended.

## The app itself

### Windows warns about an unknown publisher

The installer and the program are not signed. Download them only from the page of the [releases](https://github.com/MonstreX/equilibrium/releases). In the blue window press "More info", then "Run anyway".

### The start takes long

From an SSD the app is there in about a second. From a hard disk the first start after you have turned the computer on may take ten seconds and more: Windows and other programs read from the same disk at that time. A small
window with the logo shows that the app is on its way. Only another disk helps more: remove the app, which keeps your projects and settings, and choose a folder on an SSD when you install it again.

### A project opens slowly for the first time

After a start of the app conversations are read, and terminals and agents are started, only when you open them. A long conversation and a WSL system that does not run yet take a few seconds. The words in the middle of
the window say what is going on. The second time it is quick.

### After an update

If the new version did not get into its place, the app says why at its next start; most often another program holds its folder, for example a terminal that is open in it. Close it and update once more.

If the computer has lost its power in the middle of an update and the folder of the app is gone, rename `Equilibrium.previous` beside it to `Equilibrium`.

### How to remove the app

Settings of Windows → Apps → Installed apps → Equilibrium. Your projects and settings stay for the next installation, unless you tick **Also delete the list of projects, the settings and unsaved changes of files**.
The folders of your projects, your agents and their conversations stay in any case. A copy that was unpacked from a zip is not in that list: delete its folder.

### After a crash

Just start the app again. It says that the last run has ended with a crash, and everything is back. If the file with your projects was damaged, the app takes the copy it keeps and tells you.

## Reporting a defect

Open the window about the app (the sign above **Updates** in the toolbar):

1. **Report a defect** opens the page for it. Say what you did, what you expected and what happened.
2. Name the version of the app, your system, and the agent with its version.
3. **Open the folder with the logs**: add the end of `app.log` and `core.log`. Read them before, they may hold paths of your projects. Send nothing else from that folder.
