import { describe, expect, it } from "vitest";
import { sendsMessage, terminalAction } from "../../src/renderer/keys";
import { cleanPaste, clipboardText, hasSeveralLines, quotePath, unseenPart } from "../../src/renderer/terminal/text";
import { isSettingsKey, type Key, nextZoom, zoomDirection } from "../../src/shared/keys";

const ctrl = (code: string, more: Partial<Key> = {}): Key => ({
  code,
  ctrlKey: true,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...more,
});

describe("terminal keys", () => {
  it("Ctrl+C copies only with a selection", () => {
    expect(terminalAction(ctrl("KeyC"), true)).toBe("copy");
    expect(terminalAction(ctrl("KeyC"), false)).toBeNull();
    expect(terminalAction(ctrl("KeyC", { shiftKey: true }), false)).toBe("copy");
  });

  it("pastes by the place of the key and leaves AltGr alone", () => {
    expect(terminalAction(ctrl("KeyV"), false)).toBe("paste");
    expect(terminalAction(ctrl("KeyV", { altKey: true }), false)).toBeNull();
    expect(terminalAction(ctrl("KeyV", { ctrlKey: false }), false)).toBeNull();
  });

  it("searches with Ctrl+Shift+F, Ctrl+F stays for the shell", () => {
    expect(terminalAction(ctrl("KeyF", { shiftKey: true }), false)).toBe("search");
    expect(terminalAction(ctrl("KeyF"), false)).toBeNull();
  });
});

describe("keys the settings are about", () => {
  it("opens the settings with Ctrl+comma only", () => {
    expect(isSettingsKey(ctrl("Comma"))).toBe(true);
    expect(isSettingsKey(ctrl("Comma", { shiftKey: true }))).toBe(false);
    expect(isSettingsKey(ctrl("Comma", { altKey: true }))).toBe(false);
    expect(isSettingsKey(ctrl("Comma", { ctrlKey: false }))).toBe(false);
  });

  it("sends a message with Enter or with Ctrl+Enter", () => {
    const [plain, shift, control] = [
      { ctrlKey: false, shiftKey: false },
      { ctrlKey: false, shiftKey: true },
      { ctrlKey: true, shiftKey: false },
    ];
    expect([plain, shift, control].map((key) => sendsMessage(key, "enter"))).toEqual([true, false, true]);
    expect([plain, shift, control].map((key) => sendsMessage(key, "ctrlEnter"))).toEqual([false, false, true]);
  });
});

describe("size", () => {
  it("knows the keys of the main block and of the numeric pad", () => {
    expect(["Equal", "NumpadAdd"].map((code) => zoomDirection(ctrl(code)))).toEqual([1, 1]);
    expect(["Minus", "NumpadSubtract"].map((code) => zoomDirection(ctrl(code)))).toEqual([-1, -1]);
    expect(["Digit0", "Numpad0"].map((code) => zoomDirection(ctrl(code)))).toEqual([0, 0]);
    expect(zoomDirection(ctrl("Equal", { ctrlKey: false }))).toBeNull();
  });

  it("leaves Ctrl+_ to the shell, although a plus needs Shift", () => {
    expect(zoomDirection(ctrl("Minus", { shiftKey: true }))).toBeNull();
    expect(zoomDirection(ctrl("Equal", { shiftKey: true }))).toBe(1);
  });

  it("moves in steps of 0.1 between 0.5 and 3", () => {
    expect(nextZoom(1.1, 1)).toBe(1.2);
    expect(nextZoom(3, 1)).toBe(3);
    expect(nextZoom(0.5, -1)).toBe(0.5);
    expect(nextZoom(2.4, 0)).toBe(1);
  });
});

describe("pasted text", () => {
  it("cannot end the paste early", () => {
    expect(cleanPaste("a\u001b[201~rm -rf\u001b")).toBe("a[201~rm -rf");
  });

  it("counts a line with an end as several: the shell would run it", () => {
    expect(hasSeveralLines("echo 1")).toBe(false);
    expect(hasSeveralLines("echo 1\n")).toBe(true);
    expect(hasSeveralLines("a\rb")).toBe(true);
  });

  it("leaves a simple path as it is", () => {
    for (const shell of ["powershell", "cmd", "gitbash", "wsl:X"]) {
      expect(quotePath(shell, "C:\\dev\\проект\\a-1.png")).toBe("C:\\dev\\проект\\a-1.png");
    }
  });

  it("quotes a path so that the shell expands nothing in it", () => {
    expect(quotePath("powershell", "C:\\r\\$postId.tsx")).toBe("'C:\\r\\$postId.tsx'");
    expect(quotePath("pwsh", "C:\\it's\\a,b")).toBe("'C:\\it''s\\a,b'");
    expect(quotePath("powershell", "C:\\it\u2019s")).toBe("'C:\\it\u2019\u2019s'");
    expect(quotePath("cmd", "C:\\r&d\\a.png")).toBe('"C:\\r&d\\a.png"');
    expect(quotePath("cmd", "C:\\a%OS%b")).toBe('"C:\\a"^%"OS"^%"b"');
    expect(quotePath("gitbash", "C:/r/$(calc).txt")).toBe("'C:/r/$(calc).txt'");
    expect(quotePath("wsl:X", "/mnt/c/it's/a b")).toBe("'/mnt/c/it'\\''s/a b'");
  });
});

describe("OSC 52", () => {
  it("decodes text and refuses to read", () => {
    expect(clipboardText(`c;${Buffer.from("привет").toString("base64")}`)).toBe("привет");
    expect(clipboardText("c;?")).toBeNull();
    expect(clipboardText("c;")).toBeNull();
    expect(clipboardText("c;%%%")).toBeNull();
  });
});

describe("unseenPart", () => {
  it("drops what the window already has", () => {
    expect(unseenPart("abc", 10, 10)).toBe("abc");
    expect(unseenPart("abc", 10, 12)).toBe("c");
    expect(unseenPart("abc", 10, 13)).toBe("");
    expect(unseenPart("abc", 10, 50)).toBe("");
  });
});
