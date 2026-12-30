import { describe, expect, it } from "vitest";
import { leadingText, MarkScanner, Output, TitleScanner, typedText } from "../../src/main/terminal/output";

const mark = (letter: string) => `\u001b]133;${letter}\u0007`;

describe("Output", () => {
  it("counts positions over the whole output", () => {
    const output = new Output();
    expect(output.append("abc")).toBe(0);
    expect(output.append("de")).toBe(3);
    expect(output.end).toBe(5);
    expect(output.read()).toBe("abcde");
  });

  it("keeps the end of a long output from the start of a line", () => {
    const output = new Output(10);
    output.append("111111111\n22222\n33333\n");
    expect(output.read()).toBe("33333\n");
    expect(output.end).toBe(22);
  });

  it("keeps the modes switched on in the removed part", () => {
    const output = new Output(10);
    output.append("\u001b[?1049h\u001b[?1000;2004h\u001b[?25l\u001b[?1000l1\nlast line\n");
    expect(output.read()).toBe("\u001b[?1049h\u001b[?2004h\u001b[?25l\u001b[?1000llast line\n");
  });

  it("replays the modes in the order of the last change", () => {
    const output = new Output(10);
    output.append("\u001b[?1002l\u001b[?1003l\u001b[?1002h1\nlast line\n");
    expect(output.read()).toBe("\u001b[?1003l\u001b[?1002hlast line\n");
  });

  it("does not cut before one and a half of the limit", () => {
    const output = new Output(10);
    output.append("x".repeat(15));
    expect(output.read()).toHaveLength(15);
    output.append("x");
    expect(output.read()).toHaveLength(10);
  });
});

describe("TitleScanner", () => {
  const title = (text: string) => `\u001b]0;${text}\u001b\\`;

  it("knows when cmd has taken the command out of the title", () => {
    const scanner = new TitleScanner();
    scanner.scan(title("cmd.exe") + title("cmd.exe - a.bat"));
    expect(scanner.finished).toBe(false);
    expect(scanner.running).toBe(true);
    scanner.scan(title("cmd.exe"));
    expect(scanner.finished).toBe(true);
    expect(scanner.running).toBe(false);
    scanner.scan(title("cmd.exe - node"));
    expect(scanner.finished).toBe(false);
    // The program has a title of its own.
    scanner.scan(title("server") + title("cmd.exe"));
    expect(scanner.finished).toBe(true);
  });

  it("does not take the title a batch file gives itself for its end", () => {
    const scanner = new TitleScanner();
    scanner.scan(title("cmd.exe - a.bat") + title("My build"));
    expect(scanner.finished).toBe(false);
  });

  it("reads a title split at any place", () => {
    const text = `x${title("cmd.exe - a.bat")}y${title("cmd.exe")}z`;
    for (let cut = 0; cut <= text.length; cut++) {
      const scanner = new TitleScanner();
      scanner.scan(text.slice(0, cut));
      scanner.scan(text.slice(cut));
      expect(scanner.finished, `cut at ${cut}`).toBe(true);
    }
  });
});

describe("MarkScanner", () => {
  it("knows how the last command has ended", () => {
    const scanner = new MarkScanner();
    const codeAfter = (data: string) => {
      scanner.scan(data);
      return scanner.exitCode;
    };
    expect(codeAfter(mark("D;1;5;input"))).toBe(1);
    // A prompt of the user in it says nothing about the command.
    expect(codeAfter(`${mark("D")}${mark("D;0")}`)).toBe(1);
    expect(codeAfter(mark("C;1;input"))).toBeUndefined();
    // PowerShell after Ctrl+C.
    expect(codeAfter(mark("D;-1073741510;5;input"))).toBe(-1073741510);
    expect(codeAfter(`${mark("C;1;input")}${mark("D;0;5;input")}`)).toBe(0);
  });

  it("knows which shell takes lines, also if the user's own prompt has marks", () => {
    const scanner = new MarkScanner();
    const own = `${mark("D")}${mark("A")}mine> ${mark("B")}`;
    scanner.scan(own);
    expect(scanner.takesLines).toBe(false);
    const prompt = `${mark("A;input")}${own}${mark("B;input")}`;
    expect(scanner.scan(`${mark("D;0;1;input")}${prompt}`)).toEqual(["D", "A", "B"]);
    expect(scanner.takesLines).toBe(true);
    // Bash draws all of it again after a request, here in two pieces; that is no new prompt.
    expect(scanner.scan(`${mark("K")}${mark("A;input")}${mark("D")}`)).toEqual(["K", "A"]);
    expect(scanner.scan(`${mark("A")}mine> ${mark("B")}${mark("B;input")}`)).toEqual(["B"]);
    // Of a longer prompt it draws only the last line, in which the mark of the app may be missing.
    expect(scanner.scan(`${mark("K")}${own}${mark("B;input")}`)).toEqual(["K", "B"]);
    // A hook of the user may run before the function of the app that answers; that is no command.
    expect(scanner.scan(`${mark("C")}${mark("E;input")}${mark("K")}`)).toEqual(["E", "K"]);
    expect(scanner.takesLines).toBe(true);
    // The command may be another shell with such a prompt, also with the inherited one.
    scanner.scan(mark("C;1;input"));
    expect(scanner.scan(prompt)).toEqual(["A", "D", "A", "B", "B"]);
    expect(scanner.takesLines).toBe(false);
    scanner.scan(mark("D;0;;input"));
    expect(scanner.takesLines).toBe(true);
  });

  it("reads the state of an agent from its title, also a split one", () => {
    const title = "\u001b]0;\u2802 work\u0007\u001b]2;\u2733 rest\u0007\u001b]0;plain\u0007";
    expect(new MarkScanner().scan(title)).toEqual(["W", "R"]);
    for (let cut = 0; cut <= title.length; cut++) {
      const scanner = new MarkScanner();
      expect([...scanner.scan(title.slice(0, cut)), ...scanner.scan(title.slice(cut))]).toEqual(["W", "R"]);
    }
  });

  it("reads the conversation and the context of Codex from its title, also a split one", () => {
    const id = "01a2ad30-73d0-7670-b5d9-e04cd";
    const titles = ["Context 0% used", `${id}... | Context 0% used`, `\u280b ${id}... | Context 0% used`];
    titles.push(`[ ! ] Action Required | ${id}... | Context 7% used`, `${id}... | Context 12% used`);
    const text = titles.map((title) => `\u001b]0;${title}\u0007`).join("");
    for (let cut = 0; cut <= text.length; cut++) {
      const scanner = new MarkScanner();
      const marks = [...scanner.scan(text.slice(0, cut)), ...scanner.scan(text.slice(cut))];
      expect(marks, `cut at ${cut}`).toEqual(["R", "W", "Q", "R"]);
      expect(scanner.conversation).toEqual({ id, context: 12 });
    }
    const scanner = new MarkScanner();
    scanner.scan(text);
    // The shell is back, so nothing runs in it.
    scanner.scan(mark("D"));
    expect(scanner.conversation).toBeUndefined();
    scanner.scan("\u001b]0;01a2ad30 is not a number\u0007");
    expect(scanner.conversation).toBeUndefined();
  });

  it("does not take the title of the next program for an agent that was killed at work", () => {
    const scanner = new MarkScanner();
    expect(scanner.scan(`${mark("C")}\u001b]0;\u280b fix\u0007`)).toEqual(["C", "W"]);
    scanner.scan(`${mark("D")}${mark("A")}${mark("B")}`);
    expect(scanner.scan(`${mark("C")}\u001b]0;npm run dev\u0007`)).toEqual(["C"]);
  });

  it("reads the folder of the shell wherever the output is split", () => {
    const text = `${mark("D")}\u001b]9;9;C:\\мой проект\u001b\\${mark("A")}`;
    for (let cut = 0; cut <= text.length; cut++) {
      const scanner = new MarkScanner();
      expect([...scanner.scan(text.slice(0, cut)), ...scanner.scan(text.slice(cut))]).toEqual(["D", "A"]);
      expect(scanner.folder, `cut at ${cut}`).toBe("C:\\мой проект");
    }
  });

  it("reads the folder also from a prompt that puts it into quotes", () => {
    const scanner = new MarkScanner();
    scanner.scan(`\u001b]9;9;C:\\a\u0007${mark("A")}x\u001b]9;9;"C:\\a b"\u001b\\${mark("B")}`);
    expect(scanner.folder).toBe("C:\\a b");
  });

  it("finds the marks in their order", () => {
    expect(new MarkScanner().scan(`${mark("D;0")}${mark("A")}PS> ${mark("B")}`)).toEqual(["D", "A", "B"]);
  });

  it("finds a mark split at any place, exactly once", () => {
    const text = `out${mark("C")}put`;
    for (let cut = 0; cut <= text.length; cut++) {
      const scanner = new MarkScanner();
      expect([...scanner.scan(text.slice(0, cut)), ...scanner.scan(text.slice(cut))], `cut at ${cut}`).toEqual(["C"]);
    }
  });

  it("knows the text after the last mark wherever the output is split", () => {
    const text = `C:\\>\u001b]133;B\u001b\\echo`;
    for (let cut = 0; cut <= text.length; cut++) {
      const scanner = new MarkScanner();
      const marks = scanner.scan(text.slice(0, cut));
      const first = marks.length > 0 ? scanner.after : "";
      scanner.scan(text.slice(cut));
      expect(first + scanner.after, `cut at ${cut}`).toBe("echo");
    }
  });

  it("does not wait forever for the end of a broken mark", () => {
    const scanner = new MarkScanner();
    scanner.scan(`\u001b]133;${"x".repeat(2000)}`);
    expect(scanner.scan(mark("A"))).toEqual(["A"]);
  });

  it("ignores other sequences", () => {
    expect(new MarkScanner().scan("\u001b]0;title\u0007\u001b[31mred")).toEqual([]);
  });
});

describe("text around a prompt", () => {
  it("is what stands before the first movement of the cursor", () => {
    expect(leadingText("\u001b[32m\u001b[?25hping one\r\n")).toBe("ping one");
    expect(leadingText("\r\nnext line")).toBe("");
    expect(leadingText("\u001b[2Jcleared")).toBe("");
  });

  it("does not include keys that are no text", () => {
    expect(typedText("a\u001b[Ab\u001bOP\u007f\u001b[1;5Cc")).toBe("abc");
  });
});
