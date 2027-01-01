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
    const path = this.shortOf(request.url ?? "");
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
    return `${this.url}/releases`;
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

  /** `/latest` for the description of the newest release and `/files/<name>` for what it has, from the addresses at GitHub. */
  private shortOf(path: string): string {
    if (path === "/releases/latest/download/whats-new.json") return "/latest";
    return path.replace(`/releases/download/v${this.version}/`, "/files/");
  }

  private contentOf(path: string): string | Buffer | null {
    if (path === "/latest") return this.notes && JSON.stringify(this.published());
    return this.files.find(({ name }) => path === `/files/${name}`)?.content ?? null;
  }
}
