import { RECORDED, SOUNDS, type SoundChoice } from "@shared/alerts";
import { t } from "@shared/texts";
import { IconButton } from "../components/IconButton";
import { onLinux } from "../host";
import { changeSettings, useSettings } from "../state";
import { isOwnSound, play } from "../status/sound";
import type { Item } from "./controls";

type SoundName = "soundAsk" | "soundDone";

const GROUPS: { id: "simple" | "set"; sounds: readonly SoundChoice[] }[] = [
  { id: "simple", sounds: SOUNDS },
  { id: "set", sounds: RECORDED },
];
/** In the order of the list. */
const CHOICES: SoundChoice[] = ["none", "windows", ...SOUNDS, ...RECORDED];

const nameOf = (one: SoundChoice) =>
  one === "windows" && onLinux() ? t().settings.onLinux.sound : t().settings.sounds[one];

const options = (sounds: readonly SoundChoice[]) =>
  sounds.map((one) => (
    <option key={one} value={one}>
      {nameOf(one)}
    </option>
  ));

function SoundField({ id, name }: { id: string; name: SoundName }) {
  const choice = useSettings()[name];
  const change = (place: number) => {
    changeSettings({ [name]: CHOICES[place] });
    play(CHOICES[place]);
  };
  return (
    <div className="setting__sound">
      <IconButton
        icon="play"
        label={t().settings.listen(t().settings.items[name])}
        title={t().settings.listenHint}
        disabled={!isOwnSound(choice)}
        onClick={() => play(choice)}
      />
      <select id={id} className="field" value={choice} onChange={({ target }) => change(target.selectedIndex)}>
        {options(["none", "windows"])}
        {GROUPS.map(({ id: group, sounds }) => (
          <optgroup key={group} label={t().settings.soundGroups[group]}>
            {options(sounds)}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

/** One of the sounds; the choice is heard at once. */
export const sound = (name: SoundName): Item => ({
  id: name,
  names: [name],
  draw: (field) => <SoundField id={field} name={name} />,
  words: () => CHOICES.map(nameOf),
});

function VolumeField({ id }: { id: string }) {
  const { soundVolume, soundAsk, soundDone } = useSettings();
  return (
    <input
      id={id}
      type="range"
      min={10}
      max={100}
      step={10}
      value={soundVolume}
      onChange={({ target }) => changeSettings({ soundVolume: target.valueAsNumber })}
      // Not with every step on the way.
      onPointerUp={({ currentTarget }) =>
        play(isOwnSound(soundDone) ? soundDone : soundAsk, currentTarget.valueAsNumber)
      }
    />
  );
}

export const volume: Item = {
  id: "soundVolume",
  names: ["soundVolume"],
  draw: (field) => <VolumeField id={field} />,
};
