import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { DescriptionRenderMode } from '../workspace/WorkshopContext';

const ALLOWED_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export function isSafeMarkdownUrl(url: string | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_URL_PROTOCOLS.has(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="border-b border-stone-800 pb-1 text-base font-semibold text-amber-200">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="border-b border-stone-800/70 pb-0.5 text-sm font-semibold text-amber-200">
      {children}
    </h2>
  ),
  h3: ({ children }) => <h3 className="text-sm font-semibold text-stone-100">{children}</h3>,
  h4: ({ children }) => (
    <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-300">{children}</h4>
  ),
  h5: ({ children }) => <h5 className="text-xs font-semibold text-stone-300">{children}</h5>,
  h6: ({ children }) => <h6 className="text-xs font-medium text-stone-400">{children}</h6>,
  p: ({ children }) => <p className="text-stone-200">{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5 text-stone-200">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5 text-stone-200">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-amber-500/70 pl-3 text-stone-300 italic">
      {children}
    </blockquote>
  ),
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-lg border border-stone-800 bg-stone-900/90 p-3 font-mono text-xs text-stone-200">
      {children}
    </pre>
  ),
  code: ({ children }) => (
    <code className="rounded bg-stone-800/80 px-1 py-0.5 font-mono text-xs text-amber-200">
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-stone-900/80 text-stone-300">{children}</thead>,
  th: ({ children }) => (
    <th className="border border-stone-800 px-2.5 py-1.5 font-semibold">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border border-stone-800 px-2.5 py-1.5 text-stone-200">{children}</td>
  ),
  hr: () => <hr className="border-stone-800" />,
  del: ({ children }) => <del className="text-stone-400 line-through">{children}</del>,
  strong: ({ children }) => <strong className="font-semibold text-stone-100">{children}</strong>,
  em: ({ children }) => <em className="italic text-stone-200">{children}</em>,
  a: ({ href, children }) => {
    const safeHref = isSafeMarkdownUrl(href);
    if (!safeHref) {
      return <span className="text-stone-300">{children}</span>;
    }
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="text-amber-300 underline decoration-amber-500/60 underline-offset-2 hover:text-amber-200"
      >
        {children}
      </a>
    );
  },
  img: ({ src, alt }) => {
    const safeSrc = isSafeMarkdownUrl(src);
    const label = alt?.trim() || safeSrc || 'image';
    if (!safeSrc) {
      return <span className="text-stone-400">[{label}]</span>;
    }
    return (
      <a
        href={safeSrc}
        target="_blank"
        rel="noopener noreferrer"
        className="text-amber-300 underline decoration-amber-500/60 underline-offset-2 hover:text-amber-200"
      >
        [{label}]
      </a>
    );
  },
  input: ({ type, checked }) => {
    if (type !== 'checkbox') return null;
    return (
      <input
        type="checkbox"
        checked={Boolean(checked)}
        disabled
        readOnly
        className="mr-1.5 align-middle accent-amber-500"
      />
    );
  },
};

export interface MarkdownDescriptionProps {
  content: string;
  mode: DescriptionRenderMode;
  emptyText: string;
  className?: string;
}

const REMARK_PLUGINS = [remarkGfm];

function transformMarkdownUrl(url: string): string {
  return isSafeMarkdownUrl(url) ?? '';
}

export const MarkdownDescription = memo(function MarkdownDescription({
  content,
  mode,
  emptyText,
  className = '',
}: MarkdownDescriptionProps) {
  const containerClass =
    `min-w-0 rounded-lg border border-stone-800 bg-stone-950/90 px-3 py-2.5 text-sm text-stone-200 ${className}`.trim();

  if (!content.trim()) {
    return (
      <div className={containerClass}>
        <p className="italic text-stone-500">{emptyText}</p>
      </div>
    );
  }

  if (mode === 'plain') {
    return (
      <div className={containerClass}>
        <div className="whitespace-pre-wrap break-words text-stone-200">{content}</div>
      </div>
    );
  }

  return (
    <div className={containerClass}>
      <div className="space-y-2.5 leading-relaxed [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-stone-200">
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          urlTransform={transformMarkdownUrl}
          components={MARKDOWN_COMPONENTS}
        >
          {content}
        </ReactMarkdown>
      </div>
    </div>
  );
});
