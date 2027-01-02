import { fileLink } from "@shared/file-links";
import { t } from "@shared/texts";
import { memo, type ReactNode, useContext, useState } from "react";
import ReactMarkdown, { type Components, defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { openWeb } from "../browser/links";
import { CodeLine } from "../code/CodeLine";
import { useHighlight } from "../code/highlight";
import { numbered } from "../code/lines";
import { IconButton } from "../components/IconButton";
import { send, showError, useLanguage } from "../state";
import { useTheme } from "../theme";
import { Diagram } from "./Diagram";
import { isDiagram } from "./diagram-page";
import { LinkedFiles } from "./links";
import { openLinked } from "./open";
import { PictureInText } from "./PictureViews";

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      icon={copied ? "check" : "copy"}
      label={copied ? t().chat.copied : t().chat.copy}
      className="copy-button"
      onClick={() => {
        send("clipboardWrite", text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    />
  );
}

interface CodeProps {
  code: string;
  language?: string;
  /** The text still grows, colours would only flicker. */
  growing?: boolean;
  /** A button beside that for copying. */
  more?: ReactNode;
}

export function Code({ code, language, growing, more }: CodeProps) {
  const theme = useTheme();
  const lines = useHighlight(code, growing ? undefined : language, theme.syntax);
  return (
    <div className="code">
      <div className="code__bar">
        <span>{language}</span>
        <span className="code__buttons">
          {more}
          <CopyButton text={code} />
        </span>
      </div>
      <pre className="code__text">
        {lines
          ? numbered(lines).map(({ key, line }) => (
              <span key={key}>
                <CodeLine text="" tokens={line} />
                {"\n"}
              </span>
            ))
          : code}
      </pre>
    </div>
  );
}

interface Props {
  text: string;
  growing?: boolean;
}

function plain(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(plain).join("");
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
}

/** A file opens in a tab, a page of the web in a browser. */
function Link({ href = "", children }: { href?: string; children?: ReactNode }) {
  const base = useContext(LinkedFiles);
  const file = base && fileLink(href, base.folder);
  // There is no project it could open in.
  if (file && !base.projectId) return <span title={href}>{children}</span>;
  const open = () => {
    if (file) openLinked(base, file.path, file.line).catch(showError);
    else if (!href.startsWith("#")) openWeb(href, base?.projectId, base?.around);
  };
  return (
    <a
      className="link"
      href={file ? "#file" : href}
      title={href}
      onClick={(event) => {
        event.preventDefault();
        // A picture inside of the link has an action of its own, and so has what that opens. The link itself may be in a dialog, too.
        const inner = event.target instanceof Element ? event.target.closest("button, dialog") : null;
        if (!inner || inner.contains(event.currentTarget)) open();
      }}
    >
      {children}
    </a>
  );
}

/** Names of files such as `C:\a.md` and `a.md:12` look like unknown addresses and would be emptied. */
const keepFiles = (url: string) => (fileLink(url, "") ? url : defaultUrlTransform(url));

function components(growing: boolean): Components {
  return {
    a: ({ href, children }) => <Link href={href}>{children}</Link>,
    // While the answer grows, neither the name of the picture nor its file may be whole.
    img: ({ src, alt }) => (growing ? <span>[{alt || t().chat.image}]</span> : <PictureInText src={src} name={alt} />),
    pre: ({ children }) => children,
    code: ({ className, children }) => {
      const code = plain(children);
      const language = className?.match(/language-(\S+)/)?.[1];
      if (!language && !code.includes("\n")) return <code className="inline-code">{code}</code>;
      const text = code.replace(/\n$/, "");
      const block = (more?: ReactNode) => <Code {...{ code: text, language, growing, more }} />;
      if (growing || !isDiagram(language)) return block();
      return <Diagram key={text} code={text} plain={block} copy={<CopyButton text={text} />} />;
    },
    table: ({ children }) => (
      <div className="markdown__table">
        <table>{children}</table>
      </div>
    ),
  };
}

const GROWING = components(true);
const FINISHED = components(false);

/** Text of the agent. HTML in it is shown as text and never becomes a part of the page. */
export const Markdown = memo(function Markdown({ text, growing = false }: Props) {
  useLanguage();
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={keepFiles} components={growing ? GROWING : FINISHED}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
