import { createRoot } from "react-dom/client";
import { App } from "./App";
import { connectUpdates } from "./about/updates";
import { connectBrowser } from "./browser/store";
import { connectLastChats } from "./chat/last-shown";
import { connectChats, saveDrafts } from "./chat/store";
import { connectEdits, keepEdits } from "./files/edits";
import { connectFiles } from "./files/store";
import { dropForgotten } from "./kept";
import { connectMachines } from "./machines";
import { bridge, connectState, send } from "./state";
import { connectBadge } from "./status/badge";
import { connectFinished } from "./status/finished";
import { connectSounds } from "./status/sound";
import { connectTurns } from "./status/turns";
import "./styles/index.css";

connectTurns();
connectFinished();
connectState();
connectSounds();
connectBadge();
connectChats();
connectLastChats();
connectFiles();
connectEdits();
bridge.on("state", dropForgotten);
connectBrowser();
connectUpdates();
connectMachines();
bridge.on("closing", () => {
  saveDrafts();
  keepEdits();
  send("readyToClose");
});

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
