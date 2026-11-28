import type { ReactNode } from 'react';

const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** Tiny JSON syntax highlighter (no dependency). Skipped for very large bodies by the caller. */
export function highlightJson(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index!;
    if (at > last) out.push(text.slice(last, at));
    const cls = m[1] ? (m[2] ? 'j-key' : 'j-str') : m[3] ? 'j-bool' : m[0] === 'null' ? 'j-null' : 'j-num';
    if (m[1] && m[2]) {
      out.push(<span key={i++} className="j-key">{m[1]}</span>, m[2]);
    } else {
      out.push(<span key={i++} className={cls}>{m[0]}</span>);
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
