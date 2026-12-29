import type { ToneId } from "@shared/alerts";

/** What a note consists of: how high above it a tone is, how loud, and in how many seconds it falls to a third. */
type Tone = [ratio: number, level: number, fall: number];

interface Voice {
  tones: Tone[];
  /** The tones slide up to their height from this share of it. */
  from?: number;
  notes: [at: number, hertz: number][];
}

const [G4, C5, E5, G5, B5, C6, E6] = [392, 523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5];

const VOICES: Record<ToneId, Voice> = {
  chime: {
    tones: [
      [1, 1, 0.4],
      [2.76, 0.25, 0.18],
      [5.4, 0.08, 0.08],
    ],
    notes: [
      [0, E5],
      [0.16, B5],
    ],
  },
  marimba: {
    tones: [
      [1, 1, 0.16],
      [3.93, 0.2, 0.05],
      [9.2, 0.04, 0.02],
    ],
    notes: [
      [0, G4],
      [0.11, C5],
      [0.22, E5],
    ],
  },
  drops: {
    tones: [[1, 1, 0.07]],
    from: 0.55,
    notes: [
      [0, G5],
      [0.14, C6],
    ],
  },
  glass: {
    tones: [
      [1, 1, 0.35],
      [2.32, 0.3, 0.2],
      [4.25, 0.1, 0.1],
    ],
    notes: [[0, E6]],
  },
  harp: {
    tones: [
      [1, 1, 0.3],
      [2, 0.4, 0.2],
      [3, 0.2, 0.12],
      [4, 0.08, 0.08],
    ],
    notes: [
      [0, C5],
      [0.08, E5],
      [0.16, G5],
      [0.24, C6],
    ],
  },
};

/** So long a tone takes to begin: without it every note would click. */
const RISE_S = 0.006;
const SLIDE_S = 0.04;
/** After so many falls nothing is heard any more. */
const FALLS = 6;
const LOUDEST = 0.8;

/** Adds one tone of a note to the wave. `from`: see `Voice`. */
function addTone(samples: Float32Array, rate: number, start: number, hertz: number, [, level, fall]: Tone, from = 1) {
  const first = Math.round(start * rate);
  const count = Math.min(samples.length - first, Math.round(FALLS * fall * rate));
  let phase = 0;
  for (let index = 0; index < count; index++) {
    const time = index / rate;
    phase += (2 * Math.PI * hertz * (from + (1 - from) * Math.min(1, time / SLIDE_S))) / rate;
    samples[first + index] += level * Math.min(1, time / RISE_S) * Math.exp(-time / fall) * Math.sin(phase);
  }
}

/** The sound as a wave of `rate` samples a second. It is counted out; the sounds of the set are files. */
export function samplesOf(id: ToneId, rate: number): Float32Array<ArrayBuffer> {
  const { tones, notes, from } = VOICES[id];
  const seconds = Math.max(...notes.map(([at]) => at)) + FALLS * Math.max(...tones.map(([, , fall]) => fall));
  const samples = new Float32Array(Math.ceil(seconds * rate));
  for (const [at, hertz] of notes) for (const tone of tones) addTone(samples, rate, at, hertz * tone[0], tone, from);
  const peak = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  return samples.map((sample) => (sample * LOUDEST) / peak);
}
