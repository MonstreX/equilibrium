# Projects on a server

[Contents](README.md) · Back: [Browser](browser.md) · Next: [Good habits](good-habits.md)

A folder of a server with Linux can be a project like any other: terminals, chats, accounts, conversations, files, git and the browser. The agents, their logins and conversations are those you have on that server. The app reaches it over SSH.

![A server, a chat with an agent there and the files of the project](images/server.png)

## What you need

- A server with Linux on x64 or arm64, such as Debian 10, Ubuntu 20.04 or a later one. You need no administrator rights there.
- A login over SSH that works, for example `ssh me@example.com` in a terminal.
- The agent, for example Claude Code, has to be installed on the server. The app does not install agents.

## Adding a server

1. Press `+` above the list of projects and choose **Add a server…**
2. Type the **Address**. All of these are understood:

   | You type | When |
   |---|---|
   | `myserver` | The name stands in your file `~/.ssh/config`. Jump hosts and other special settings belong there, too |
   | `me@example.com`, `me@example.com:2222` | User, server and port |
   | `ssh -p 2222 -i ~/.ssh/key me@example.com` | You have the whole command already |

3. Choose the **Login**. **Automatic, as ssh does** is right for most: it takes your keys, and asks for a password if the server wants one. **Key file** uses exactly this key.
4. Press **Connect**. At the first time the window shows the fingerprint of the server. If it is the right one, press **Trust it and connect**.
5. Choose a folder and press **Add this folder**.

At the first connection the app sets itself up on the server, and the window shows all steps: the login, the download, the copying and the start. It downloads Node.js, about 60 MB, and copies it to the server; the download is kept for your other servers. With a slow internet connection this can take some minutes; after that connecting takes seconds. After an update of the app usually only the app itself is copied, which is quick. Node.js is downloaded again if the app needs a newer one or a server has another kind of processor.

On the server it needs only the folder `.equilibrium` in your home folder. Passwords and phrases of keys are never stored.

> [!TIP]
> Log in by a key. Then the app comes back by itself after every cut. With a password you have to type it again.

Further folders of the same server are added from the same menu, under **Servers**.

## Logging in to an agent

An agent that has no login on the server says **not logged in**, and **Log in** beside it opens its own login. The address it shows is opened in the browser of this computer.

Codex shows a code for that page. ChatGPT accepts it only if the login with a code for devices is allowed in its security settings. Allow it first and press **Log in** again: a code from before is refused.

Some accounts refuse the code all the same. Then press **Log in through the browser** beside the login: Codex starts its usual login, and you open the long address it shows. The app passes the answer of the page on to the server; for this it uses port 1455 of this computer until the login is done. **Log in with a code** leads back.

## What is different

- The browser of such a project stands on the server: `localhost:3000` is the port of the server, and nothing has to be forwarded by hand. Local addresses in terminals and chats always open inside of the app.
- What needs a program of this computer is not offered: opening a file in your editor, showing it in the file manager.
- What runs on the server does not see the files of this computer. Pictures can be pasted into a chat, other files have to be copied to the server first.
- Programs on the server cannot write into your clipboard. Select the text in the terminal instead; in a program that uses the mouse itself, such as `vim`, hold `Shift`.
- A conversation is handed over only to projects on the same server.
- Settings and themes are the same everywhere. Accounts and limits belong to the server.

## When the connection breaks

The agents and terminals go on: they run on the server. A line above the tabs says that the connection is being restored. You can look at everything meanwhile, but not send anything. What you type stays in its field.

As soon as the connection is back, everything that has happened meanwhile is there. After a sleep of your computer it is the same.

## When the server cannot be reached for long

The app tries again and again. **Stop trying** above the tabs, in their place or in the menu of the project ends that. The server then stays alone, also after a restart of the app, until you press **Connect**. In **Settings** → **Servers** the button **Disconnect** does the same.

The app connects by itself only servers with active projects. So you can also make all projects of a server inactive.

Everything in the menu of the project works without a connection, too: name and icon, commands, **Make inactive** and **Remove from the list…** You see the change at once, and the server takes it over at the next connection. What runs in a project you have removed or made inactive ends then. Until then it goes on.

You need a server only now and then? **Disconnect the server** in the menu of its project leaves it alone, and **Connect the server** brings it back. This holds for all projects of the server. Agents there go on working.

## When you close the app

**Settings** → **Servers** → **Agents on servers when the app is closed**:

- **Go on until they have finished**: you can give an agent a long task, close the notebook and read the answer tomorrow. Without work the app on the server ends by itself after a day.
- **End with the app**: as with projects of this computer.

> [!IMPORTANT]
> Some servers end everything you have started as soon as you log out. The app tells you so, and what helps: run `loginctl enable-linger` there once and connect again.

## An update of the app

The new version replaces the one on the server at the next connection. If an agent or a program still works there, it waits for the end of the work. **End them now** does not wait. Conversations and tabs stay, programs in terminals end.

## The same server from two computers

A server works with one window at a time. The last one gets it, and the other one says **Another window works with this server**. **Try again** takes it back.

## Removing a server

**Settings** → **Servers**, then the bin beside its name. The projects leave the list, and nothing is deleted on the server. While it is connected you can choose **End everything there and remove**.

To take the app off the server altogether, run this there afterwards:

```sh
rm -r ~/.equilibrium
```

Your projects, agents and conversations are not in that folder.
