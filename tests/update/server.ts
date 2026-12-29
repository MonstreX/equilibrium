import { createHash } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** Stands in for GitHub: the newest release with its files. Nothing here asks the real one. */
export class ReleaseServer {
  /** The paths that were asked for. */
  readonly asked: string[] = [];
  /** Other answers than the usual ones, by the path. */
  readonly answers = new Map<string, (response: ServerResponse) => void>();
  version = "0.2.0";
  /** What the release has beside its description, by the name of the file. */
  files: { for: string; name: string; content: Buffer }[] = [];
  notes: Record<string, unknown> | null = {
    date: "2027-01-15",
    title: { en: "A calmer window", ru: "Окно спокойнее" },
    sections: [
      { kind: "new", points: [{ en: "One <b>new</b> thing", ru: "Одна новая вещь" }] },
      { kind: "fixed", points: [{ en: "One repaired thing", ru: "Одна починенная вещь" }] },
    ],
  };
  private readonly server: Server = createServer((request, response) => {
    const path = request.url ?? "";
    this.asked.push(path);
    const other = this.answers.get(path);
    if (other) return other(response);
    const content = this.contentOf(path);
    response.writeHead(content === null ? 404 : 200).end(content);
  });

  async start(): Promise<void> {
    await new Promise<void>((done) => this.server.listen(0, "127.0.0.1", done));
  }

  stop(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise((done) => this.server.close(() => done()));
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  get source(): string {
    return `${this.url}/latest`;
  }

  /** What the file of the release says; tests change it to a wrong one. */
  published(): Record<string, unknown> {
    const files = this.files.map(({ content, ...file }) => ({
      ...file,
      size: content.length,
      unpacked: content.length * 3,
      sha256: createHash("sha256").update(content).digest("hex"),
    }));
    return { version: this.version, ...this.notes, files };
  }

  private contentOf(path: string): string | Buffer | null {
    if (path === "/latest") {
      const names = [...(this.notes ? ["whats-new.json"] : []), ...this.files.map(({ name }) => name)];
      return JSON.stringify({
        tag_name: `v${this.version}`,
        html_url: `${this.url}/page`,
        assets: names.map((name) => ({ name, browser_download_url: `${this.url}/files/${name}` })),
      });
    }
    if (path === "/files/whats-new.json") return JSON.stringify(this.published());
    return this.files.find(({ name }) => path === `/files/${name}`)?.content ?? null;
  }
}
