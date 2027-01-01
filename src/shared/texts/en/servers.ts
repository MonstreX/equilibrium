import { APP_NAME } from "../../name";

const NEEDS = "It needs Linux on x64 or arm64 with glibc 2.28 or later, such as Debian 10 or Ubuntu 20.04.";

/** Projects on a server over SSH (ADR-0015). In the code a server is a machine. */
export const servers = {
  /** What the app says while it works with them. */
  machines: {
    notConnected: (name: string) => `${name} is not connected.`,
    connectionLost: "The connection has ended.",
    unnamed: "Server",
    notThere: "This is not possible on a server yet.",
    notHere: "The programs of this computer do not reach the files of a server.",
    noFiles: "What runs on a server does not reach the files of this computer. Copy the file to the server first.",
    notBetween: "A conversation can be handed over only to a project on the same computer.",
    wrongComputer: "This belongs to a server and cannot be done on this computer.",
    askAgain: "The connection has ended. The password is needed again: connect once more.",
    coreFails: `The ${APP_NAME} background process on the server keeps ending.`,
    core: (name: string) => ({
      coreSilent: `The ${APP_NAME} background process on ${name} is not responding.`,
      coreStays: `The ${APP_NAME} background process on ${name} does not end.`,
    }),
    same: (name: string) =>
      `This is the same server as “${name}”. Work with that one, or change its address instead of adding it twice.`,
    endsWithLogin:
      "This server ends everything you have started as soon as the connection ends, also the agents. To let them go on, run this command there once and connect again: loginctl enable-linger",
    notStopped: (names: string) => `Could not reach these servers, the agents there may still be working: ${names}`,
    notInstalled: (reason: string) => `${APP_NAME} could not be set up on the server. ${reason}`.trim(),
    noLinux: (said: string) =>
      `The login has worked, but the server does not answer like one with Linux. ${NEEDS} ${said}`.trim(),
    notUnderstood: "The server has sent something this app does not understand.",
    noise: "The files of the login shell on the server print too much.",
    unsupported: (system: string) => `This system is not supported: ${system}. ${NEEDS}`,
    noNode: (url: string, reason: string) => `Could not download Node.js for the server. ${reason} (${url})`,
    wrongNode: (url: string) => `The downloaded Node.js has another checksum than expected and is not used: ${url}`,
    noSsh: "The program ssh was not found on this computer.",
    noSshWindows: "The program ssh was not found. Turn on “OpenSSH Client” in the optional features of Windows.",
    noArchive: (file: string) => `The part of the app for servers is missing: ${file}`,
    /** Each stands above the words of `ssh` itself. */
    reasons: {
      unknownName: (host: string) => `There is no server with the name “${host}”. Check the address.`,
      closed: (host: string) => `${host} is there, but accepts no SSH connection at this port. Check the port.`,
      silent: (host: string) => `${host} does not answer. Check the address, the network and whether the server is on.`,
      refused: (host: string) =>
        `${host} has refused the login. Check the user name, and whether your key or password is right for this server.`,
      onlyKeys: (host: string) =>
        `${host} takes only keys and has not accepted yours. Your public key has to stand in ~/.ssh/authorized_keys there.`,
      tooMany: (host: string) =>
        `${host} has been offered too many keys and has ended the login. Choose “Key file” and the right key.`,
      changedKey: (host: string, kept: string) =>
        `The key of ${host} is another one than before. Either the server was set up anew, or somebody has placed themselves in between. If you know that it was set up anew, run this command and connect again: ssh-keygen -R "${kept}"`,
      unknownKey: (host: string) => `${host} is not known yet. Connect once more and confirm its fingerprint.`,
      openKey: "The key file can be read by others, so ssh does not use it. Only you may have access to it.",
      wrongKey: "The key file cannot be read by ssh. It has to be a private key in the format of OpenSSH.",
      settings: "ssh does not understand your file ~/.ssh/config.",
      noRoom: "There is no room left on the server.",
      noRight: "The user has no right to write into the home folder on the server.",
      noExec: "The home folder on the server lies on a disk from which programs cannot be started (noexec).",
    },
    loginPortTaken: (port: number) =>
      `The login through the browser needs port ${port} of this computer, and another program uses it, perhaps another login. End that one and try again, or log in with a code.`,
    loginNotPassed: (name: string) =>
      `${name} passes no connections on, so the login through the browser does not work there. Log in with a code.`,
    loginNoPort: (name: string) =>
      `No free port was found on this computer for the connections of ${name}, so the login through the browser does not work now. Disconnect the server in the settings and connect it again, or log in with a code.`,
    noKeyFile: (file: string) => `There is no key file ${file}.`,
    puttyKey: (file: string) =>
      `${file} is a key of PuTTY, which ssh cannot read. Open it in PuTTYgen, choose “Conversions”, “Export OpenSSH key”, and name the new file here.`,
  },
  /** What stands in the window. */
  servers: {
    list: "Servers",
    add: "Add a server…",
    title: "Add a server",
    edit: "Change the server",
    folder: "Add a folder of this server…",
    address: "Address",
    addressHint: "A name from ~/.ssh/config, user@host, or the whole command: ssh -p 2222 -i key user@host",
    wrong: "This is no address. Examples: me@example.com, me@example.com:2222, ssh -p 2222 me@example.com",
    otherOption: (option: string) =>
      `The option ${option} is not taken over from a command. Write it for this server into ~/.ssh/config and enter the name from there.`,
    login: "Login",
    logins: { auto: "Automatic, as ssh does", key: "Key file", password: "Password" },
    keyFile: "Key file",
    chooseKey: "Choose…",
    name: "Name in the app",
    connect: "Connect",
    disconnect: "Disconnect",
    again: "Try again",
    change: "Change…",
    install:
      "The app sets itself up on the server: in the folder .equilibrium of your home folder there, without administrator rights. The agents and their logins are those that are on the server.",
    trust: "Trust it and connect",
    asks: (name: string) => `Connection to ${name}`,
    connecting: (name: string) => `Connecting to ${name}`,
    steps: {
      login: "Log in to the server",
      load: "Download Node.js to this computer, also for other servers",
      copy: "Copy the app to the server",
      start: "Unpack and start it there",
    },
    amount: (done: number, all?: number) => (all === undefined ? `${done} MB` : `${done} of ${all} MB`),
    answer: "Password or phrase",
    notStored: "The app does not store it.",
    removeTitle: (name: string) => `Remove the server “${name}”?`,
    removeText: (count: number) =>
      `Its projects leave the list: ${count}. On the server nothing is deleted, and running work goes on. Add the server again to get them back.`,
    endThere: "End everything there and remove",
    busy: "Agents or programs are at work in it. This version takes its place as soon as they have finished. If you end them now, tabs and conversations stay.",
    endNow: "End them now",
    gone: "The server of the project is not connected.",
    connection: "Connection to the server",
    parted: (name: string) =>
      `The connection to ${name} is broken and is being restored. Agents and programs there go on working.`,
    connectNow: "Try now",
    stopTrying: "Stop trying",
    connectServer: "Connect the server",
    disconnectServer: "Disconnect the server",
    removeLater:
      "The server is not connected. The project leaves the list now, and its terminals and agents on the server are ended at the next connection. Files and conversations stay on the server.",
    inactiveLater:
      "The server is not connected. The project becomes inactive now, and what runs in it on the server is ended at the next connection. The tabs and the conversations stay.",
    goesOn: "Go on until they have finished",
    stops: "End with the app",
    none: "No servers yet.",
    stages: {
      off: "Not connected",
      connecting: "Connecting…",
      installing: "Setting up the server…",
      online: "Connected",
      busy: `Another version of ${APP_NAME} still works there`,
      waiting: "No connection, trying again…",
      taken: "Another window works with this server",
      failed: "Could not connect",
    },
  },
};
