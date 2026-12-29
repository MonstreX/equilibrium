interface Key {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  text?: string;
}

const NAMED: Record<string, Key> = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
};
const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

/** What Shift makes of the digits on the usual keyboard. */
const WITH_SHIFT = ")!@#$%^&*(";

function shifted(key: Key): Key {
  const { code, text } = key;
  if (!text || code === "Enter" || code === "Space") return key;
  const sign = code.startsWith("Digit") ? WITH_SHIFT[Number(text)] : text.toUpperCase();
  return { ...key, key: sign, text: sign };
}

function findKey(name: string): Key {
  if (Object.hasOwn(NAMED, name)) return NAMED[name];
  const letter = name.toUpperCase();
  if (/^[A-Z]$/.test(letter)) {
    return { key: name, code: `Key${letter}`, windowsVirtualKeyCode: letter.charCodeAt(0), text: name };
  }
  if (/^\d$/.test(name))
    return { key: name, code: `Digit${name}`, windowsVirtualKeyCode: name.charCodeAt(0), text: name };
  throw new Error(`Unknown key: ${name}. Known: ${Object.keys(NAMED).join(", ")}, letters and digits.`);
}

/** Reads `Enter` or `Control+a` and returns the events of pressing and releasing it. */
export function keyEvents(combination: string): Record<string, unknown>[] {
  const names = combination.split("+");
  const plain = findKey(names.pop() ?? "");
  let modifiers = 0;
  for (const name of names) {
    if (!Object.hasOwn(MODIFIERS, name))
      throw new Error(`Unknown modifier: ${name}. Known: Control, Shift, Alt, Meta.`);
    modifiers |= MODIFIERS[name];
  }
  const { text, ...key } = modifiers & MODIFIERS.Shift ? shifted(plain) : plain;
  // With Control or Alt a letter is a command and not a text.
  const typed = modifiers & 7 ? undefined : text;
  return [
    { type: typed ? "keyDown" : "rawKeyDown", modifiers, ...key, ...(typed ? { text: typed } : {}) },
    { type: "keyUp", modifiers, ...key },
  ];
}
