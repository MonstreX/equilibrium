import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SHOW_SERVER } from "@shared/pictures";
import { z } from "zod";

const INSTRUCTIONS = `The chat the user reads can show more than text.
- Pictures from files: \`![what it shows](path)\` in an answer, with a path from the project on or a full one. \`show_picture\`
  does the same at once, in the middle of the work.
- \`show_page\`: a small page with scripts, for what is better seen or tried than read, such as a chart, a diagram, a sketch
  of an interface or a table to sort.
Use them where they help the user, not beside every answer.`;

const PAGE = `Shows a small HTML page in the chat. Everything has to be inside of it: styles, scripts, data, and pictures as data:
addresses. It has no network, no files and no storage, and it begins anew whenever the user comes back to it. It already has
the colours and the font of the chat; use the variables --background, --surface, --text, --muted, --accent, --border,
--danger, --success and --warning for more.`;

/** As high as the page may be in the chat; a longer one scrolls. */
export const PAGE_HEIGHT = { least: 80, most: 1000 };

/** The page only looks at something and changes nothing, so agents may use it also where they must not change anything. */
const looks = { readOnlyHint: true };

/** What is done for the tools. Each returns what the agent is told; an error says why something cannot be shown. */
export interface Show {
  /** Keeps the picture. */
  picture(path: string): Promise<string>;
  /** The window takes the page from the call itself, which is also in the saved conversation. */
  page(): string;
}

/** What an agent can show in its chat; each agent gets a server of its own. */
export function createShowServer(show: Show): McpServer {
  const server = new McpServer({ name: SHOW_SERVER, version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
  server.registerTool(
    "show_picture",
    {
      description: "Shows a picture from a file (PNG, JPEG, GIF, WebP, AVIF, BMP, SVG) in the chat.",
      inputSchema: { path: z.string().min(1).max(4096), caption: z.string().max(1000).optional() },
      annotations: looks,
    },
    async ({ path }) => text(await show.picture(path)),
  );
  server.registerTool(
    "show_page",
    {
      description: PAGE,
      inputSchema: {
        html: z.string().min(1).max(500_000),
        title: z.string().max(200).optional(),
        height: z
          .number()
          .int()
          .min(PAGE_HEIGHT.least)
          .max(PAGE_HEIGHT.most)
          .optional()
          .describe("In pixels, 400 without it"),
      },
      annotations: looks,
    },
    async () => text(show.page()),
  );
  return server;
}
