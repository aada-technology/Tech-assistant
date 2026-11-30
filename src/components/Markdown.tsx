import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Renders an answer. Numeric links like [3](https://...) are citation markers. */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            const isCitation = typeof children === "string" && /^\d+$/.test(children);
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className={isCitation ? "cite" : undefined}
                title={isCitation ? href : undefined}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
