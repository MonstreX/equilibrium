import {
  type AlertKind,
  alertKind,
  GATHER_MS,
  SOUNDS,
  type SoundChoice,
  type SoundId,
  soundFor,
  type ToneId,
} from "@shared/alerts";
import { restingTabs } from "@shared/inactive";
import { bridge, settingsNow, showError, useView } from "../state";
import { inFront } from "./finished";
import { samplesOf } from "./tones";

/** The addresses of the files by their paths. */
const FILES = import.meta.glob<string>("../sounds/*.ogg", { eager: true, query: "?no-inline", import: "default" });

export const isOwnSound = (choice: SoundChoice): choice is SoundId => choice !== "none" && choice !== "windows";
const isTone = (id: SoundId): id is ToneId => SOUNDS.some((one) => one === id);

/** `volume` in percent. */
export function play(choice: SoundChoice, volume = settingsNow().soundVolume): void {
  if (!isOwnSound(choice)) return;
  // The ear takes half of a wave for much more than a half, hence the square.
  const gain = (volume / 100) ** 2;
  if (!isTone(choice)) {
    const audio = new Audio(FILES[`../sounds/${choice}.ogg`]);
    audio.volume = gain;
    audio.play().catch(showError);
    return;
  }
  // One for every sound: as long as it is open, Windows does not let the computer sleep.
  const context = new AudioContext();
  const samples = samplesOf(choice, context.sampleRate);
  const buffer = context.createBuffer(1, samples.length, context.sampleRate);
  buffer.copyToChannel(samples, 0);
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(new GainNode(context, { gain })).connect(context.destination);
  source.onended = () => void context.close();
  source.start();
}

/** Says with a sound what the agents have to say in the tabs that the user does not look at. */
export function connectSounds(): void {
  const waiting = new Map<string, AlertKind>();
  let isSoon = false;
  const ring = () => {
    isSoon = false;
    const { app } = useView.getState();
    const resting = app ? restingTabs(app) : new Set();
    const isThere = (tabId: string) => !resting.has(tabId) && app?.tabs.some(({ id }) => id === tabId);
    const kinds = [...waiting].filter(([tabId]) => isThere(tabId) && !inFront(app, tabId)).map(([, kind]) => kind);
    waiting.clear();
    if (kinds.length > 0) play(settingsNow()[soundFor(kinds.find((kind) => kind !== "done") ?? "done")]);
  };
  bridge.on("tabState", (change) => {
    const kind = alertKind(change);
    if (change.state === "working") waiting.delete(change.tabId);
    if (!kind) return;
    waiting.set(change.tabId, kind);
    if (isSoon) return;
    isSoon = true;
    setTimeout(ring, GATHER_MS);
  });
}
