import type { TabState } from "./types";

/** The app's own sounds, see `renderer/status/tones.ts`. */
export const SOUNDS = ["chime", "marimba", "drops", "glass", "harp"] as const;
/** Sounds of a free set that come with the app, see `renderer/sounds`. */
export const RECORDED = [
  "bell",
  "blocks",
  "calm",
  "chord",
  "cloud",
  "crystal",
  "deep",
  "doorbell",
  "flute",
  "glisten",
  "koto",
  "polite",
  "sonar",
  "tap",
  "whistle",
  "woodblock",
] as const;
export type ToneId = (typeof SOUNDS)[number];
export type SoundId = ToneId | (typeof RECORDED)[number];
/** `windows`: the notification of Windows makes its own sound. */
export type SoundChoice = "none" | "windows" | SoundId;

export type AlertKind = "asks" | "failed" | "done";

/**
 * What an agent has to say with the new state of its tab, if anything. `acted` comes from the core: a command, or the
 * start of an agent, is no work of an agent.
 */
export function alertKind({ state, acted }: { state: TabState; acted: boolean }): AlertKind | undefined {
  if (!acted || state === "working") return undefined;
  if (state === "attention") return "asks";
  return state === "error" ? "failed" : "done";
}

/** A failure needs the user as a question does. */
export const soundFor = (kind: AlertKind): "soundAsk" | "soundDone" => (kind === "done" ? "soundDone" : "soundAsk");

/** So long the window waits for more: agents that end together make one sound, and one that goes on at once makes none. */
export const GATHER_MS = 300;
