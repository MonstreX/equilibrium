import { DEFAULT_SETTINGS } from "@shared/defaults";
import type { Look } from "@shared/sections";
import type { Texts } from "@shared/texts";
import type { Settings } from "@shared/types";
import { type ReactNode, useEffect, useRef } from "react";
import { changeSettings, useSettings } from "../state";

export type ItemId = keyof Texts["settings"]["items"];

export interface Item {
  id: ItemId;
  /** What it changes: it can be reset if one of these is not at its default. */
  names: (keyof Settings)[];
  /** It holds many things, and the user resets or removes each of them by itself. */
  hasParts?: boolean;
  /** `field`: the id of the field the label is for. */
  draw(field: string): ReactNode;
  /** Takes the whole width, under its label. */
  wide?: boolean;
  /** Drawing it asks programs, so a search only names its page: it draws anew with every letter. */
  asks?: boolean;
  /** Only Windows has what it is about. */
  onlyWindows?: boolean;
  /** Other words it is found by. */
  words?(): string[];
  /** The heading it stands under on its page. */
  group?: keyof Texts["settings"]["groups"];
}

/** Settings under a heading of their own. */
export const grouped = (group: NonNullable<Item["group"]>, items: Item[]): Item[] =>
  items.map((item) => ({ ...item, group }));

type Named<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings];

interface CheckProps {
  id: string;
  name: Named<boolean>;
  /** The value that the tick stands for. */
  shown: boolean;
}

function Check({ id, name, shown }: CheckProps) {
  const value = useSettings()[name];
  return (
    <input
      id={id}
      type="checkbox"
      checked={value === shown}
      onChange={({ target }) => changeSettings({ [name]: target.checked === shown })}
    />
  );
}

/** A setting that is on or off. */
export const check = (name: Named<boolean> & ItemId, shown = true): Item => ({
  id: name,
  names: [name],
  draw: (field) => <Check id={field} name={name} shown={shown} />,
});

type Value = string | number | boolean;

interface Option<T> {
  value: T;
  name: string;
  lang?: string;
}

interface ChoiceProps {
  id: string;
  name: keyof Settings;
  options: Option<Value>[];
}

export function Choice({ id, name, options }: ChoiceProps) {
  const value = useSettings()[name];
  return (
    <select
      id={id}
      className="field"
      value={String(value)}
      onChange={({ target }) => changeSettings({ [name]: options[target.selectedIndex].value })}
    >
      {options.map((option) => (
        <option key={String(option.value)} value={String(option.value)} lang={option.lang}>
          {option.name}
        </option>
      ))}
    </select>
  );
}

/** A setting with a few values. */
export const choice = <K extends Named<Value> & ItemId>(name: K, options: () => Option<Settings[K]>[]): Item => ({
  id: name,
  names: [name],
  draw: (field) => <Choice id={field} name={name} options={options()} />,
  words: () => options().map((option) => option.name),
});

interface Range {
  min: number;
  max: number;
  step: number;
}

/** The id belongs to the field that the title of the setting names; a field beside it has a name of its own. */
interface Naming {
  id?: string;
  label?: string;
}

interface NumberProps extends Naming {
  name: Named<number>;
  range: Range;
}

export function NumberField({ id, label, name, range }: NumberProps) {
  const value = useSettings()[name];
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // It has been changed elsewhere, as a size by Ctrl with the wheel.
    if (field.current && field.current.valueAsNumber !== value) field.current.value = String(value);
  }, [value]);
  return (
    // Otherwise the browser would say in its own words what is wrong with the number.
    <form noValidate onSubmit={(event) => event.preventDefault()}>
      <input
        id={id}
        ref={field}
        aria-label={label}
        type="number"
        className="field setting__number"
        defaultValue={value}
        required
        {...range}
        // Half of a number, such as the 1 of 14, changes nothing yet.
        onChange={({ target }) => target.validity.valid && changeSettings({ [name]: target.valueAsNumber })}
      />
    </form>
  );
}

export const number = (name: Named<number> & ItemId, range: Range): Item => ({
  id: name,
  names: [name],
  draw: (field) => <NumberField id={field} name={name} range={range} />,
});

interface FontProps extends Naming {
  name: Look["font"];
  fonts: string[];
  /** What is there without a choice. */
  usual: string;
}

export function FontField({ id, label, name, fonts, usual }: FontProps) {
  const value = useSettings()[name];
  const unchosen = DEFAULT_SETTINGS[name];
  return (
    <>
      <input
        id={id}
        aria-label={label}
        className="field"
        list={`fonts-${name}`}
        defaultValue={value === unchosen ? "" : value}
        placeholder={usual}
        maxLength={200}
        spellCheck={false}
        onChange={({ target }) => changeSettings({ [name]: target.value.trim() || unchosen })}
      />
      <datalist id={`fonts-${name}`}>
        {fonts.map((one) => (
          <option key={one} value={one} />
        ))}
      </datalist>
    </>
  );
}
