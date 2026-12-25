import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { TableBox } from "./TableBox.tsx";

const components: Components = {
  // Links are plain text, so no answer can send the reader to an outside address.
  a: ({ children }) => <span>{children}</span>,
  table: ({ children }) => (
    <TableBox>
      <table>{children}</table>
    </TableBox>
  ),
};

export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      disallowedElements={["img"]}
      skipHtml
      components={components}
    >
      {children}
    </ReactMarkdown>
  );
}
