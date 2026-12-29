/**
 * Loaded into the app under test before its own code: the window is drawn as usual, but beyond all monitors, without
 * the focus and without a button in the taskbar, so that tests do not get in the way of the person at the computer.
 */
const { app, BrowserWindow, dialog } = require("electron");

// A message of the system would stand on top of everything; tests that are about one put their own function here.
dialog.showErrorBox = (title, content) => console.error(`${title}: ${content}`);
dialog.showMessageBox = async (...args) => {
  console.error("A message of the app:", args.at(-1));
  return { response: 0, checkboxChecked: false };
};

const FAR_AWAY = -20_000;

// Otherwise Windows reports the window as covered, and the page is no longer drawn.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

// The sounds of the app are for the person who works with it.
app.commandLine.appendSwitch("mute-audio");

function showOutOfSight() {
  this.setSkipTaskbar(true);
  this.setPosition(FAR_AWAY, 0);
  this.showInactive();
}

BrowserWindow.prototype.show = showOutOfSight;
BrowserWindow.prototype.maximize = showOutOfSight;
// The keys of the tests go to the page itself and do not need the focus of Windows.
BrowserWindow.prototype.focus = () => undefined;
