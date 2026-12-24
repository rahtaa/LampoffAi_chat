import React from 'react';

// Small, safe Markdown view for the AI replies (no HTML injection): headings, lists,
// code blocks, **bold**, *italic* and `code`. Enough for chat answers.

function inline(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith('`')) out.push(<code key={k} className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[0.85em] dark:bg-[#1E1E1E]">{t.slice(1, -1)}</code>);
    else if (t.startsWith('**')) out.push(<strong key={k} className="font-semibold">{t.slice(2, -2)}</strong>);
    else out.push(<em key={k}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function MiniMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let n = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i++]);
      i++;
      blocks.push(
        <pre key={n++} className="overflow-x-auto rounded-lg bg-neutral-100 p-3 font-mono text-xs leading-relaxed dark:bg-[#1E1E1E]">
          <code>{code.join('\n')}</code>
        </pre>
      );
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      blocks.push(<div key={n++} className="font-semibold text-neutral-900 dark:text-neutral-100">{inline(h[2], `h${n}`)}</div>);
      i++;
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ''));
        i++;
      }
      const cls = 'space-y-1 pl-5 ' + (ordered ? 'list-decimal' : 'list-disc');
      const lis = items.map((it, j) => <li key={j}>{inline(it, `l${n}-${j}`)}</li>);
      blocks.push(ordered ? <ol key={n++} className={cls}>{lis}</ol> : <ul key={n++} className={cls}>{lis}</ul>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*([-*•]|\d+[.)])\s+)/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={n++} className="whitespace-pre-wrap break-words">{inline(para.join('\n'), `p${n}`)}</p>);
  }
  return <div className="space-y-2.5 break-words">{blocks}</div>;
}
