import { afterEach, describe, expect, it } from "vitest";
import { isLocal, localPage, pageUrl, siteOf } from "../../src/shared/sites";
import { setLanguage } from "../../src/shared/texts";

afterEach(() => setLanguage("en"));

describe("pageUrl", () => {
  it.each([
    ["localhost:3000", "http://localhost:3000/"],
    ["127.0.0.1:8080/a?b=c", "http://127.0.0.1:8080/a?b=c"],
    ["192.168.0.5", "http://192.168.0.5/"],
    ["[::1]:3000", "http://[::1]:3000/"],
    ["app.localhost", "http://app.localhost/"],
    ["example.com/path", "https://example.com/path"],
    ["HTTP://Example.com", "http://example.com/"],
  ])("reads %s", (address, url) => {
    expect(pageUrl(address)).toBe(url);
  });

  it.each([
    "file:///C:/Windows/win.ini",
    "javascript:alert(1)",
    "data:text/html,x",
    "mailto:a@b.c",
    "C:\\x.html",
    "two words",
    "user@example.com",
    "",
  ])("refuses %s", (address) => {
    expect(() => pageUrl(address)).toThrow("not the address of a web page");
    setLanguage("ru");
    expect(() => pageUrl(address)).toThrow("не адрес страницы");
  });
});

describe("siteOf", () => {
  it("needs no permission only for the user's own computer", () => {
    const own = [
      "http://localhost:3000/",
      "https://a.localhost/",
      "http://127.0.0.1/",
      "http://[::1]:1/",
      "about:blank",
      "",
    ];
    expect(own.map(siteOf)).toEqual(own.map(() => null));
  });

  it("is not deceived by similar names", () => {
    expect(siteOf("http://localhost.evil.com/")).toBe("localhost.evil.com");
    expect(siteOf("http://127.0.0.1.evil.com/")).toBe("127.0.0.1.evil.com");
    expect(siteOf("http://localhost@evil.com/")).toBe("evil.com");
    expect(siteOf("https://evil.com:8443/localhost")).toBe("evil.com:8443");
    expect(siteOf("data:text/html,x")).toBe("data:");
    expect(isLocal("https://localhost.evil.com")).toBe(false);
  });
});

describe("localPage", () => {
  it("knows the links that open in the built-in browser", () => {
    expect(localPage("http://localhost:5173/a#b")).toBe("http://localhost:5173/a#b");
    expect(localPage("http://127.0.0.1:80")).toBe("http://127.0.0.1/");
    // A server that listens to every network prints this address, and no browser can open it.
    expect(localPage("http://0.0.0.0:8000/")).toBe("http://localhost:8000/");
    expect(localPage("http://[::]:8000/")).toBe("http://localhost:8000/");
  });

  it.each(["https://example.com/", "http://localhost.evil.com/", "ftp://localhost/", "file:///C:/a", "#top", ""])(
    "leaves %s to the usual browser",
    (link) => {
      expect(localPage(link)).toBeUndefined();
    },
  );
});
