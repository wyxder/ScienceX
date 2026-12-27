/* 轻量 Markdown 渲染器（标题/加粗/斜体/列表/表格/引用/代码/链接/图片/分隔线） */
import { type ReactNode } from 'react';

function safeUrl(raw: string, allowImage = false): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^(https?:\/\/|mailto:|tel:|#|\/)/i.test(value)) return value;
  if (allowImage && /^data:image\//i.test(value)) return value;
  return null;
}

function inline(text: string, k: (tag: string) => string): ReactNode[] {
  const out: ReactNode[] = [];
  // 依次处理：`code`、**bold**、*italic*、![image](url)、[link](url)
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(!\[[^\]]*\]\([^)]+\))|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('`')) out.push(<code key={k('code')}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('**')) out.push(<strong key={k('strong')}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('*')) out.push(<em key={k('em')}>{tok.slice(1, -1)}</em>);
    else if (tok.startsWith('![')) {
      const mm = /!\[([^\]]*)\]\(([^)]+)\)/.exec(tok)!;
      const src = safeUrl(mm[2], true);
      out.push(src
        ? <img key={k('img')} src={src} alt={mm[1]} loading="lazy" style={{ maxWidth: '100%', borderRadius: 8 }} />
        : <span key={k('img-text')}>{tok}</span>);
    } else {
      const mm = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok)!;
      const href = safeUrl(mm[2]);
      out.push(href
        ? <a key={k('link')} href={href} target="_blank" rel="noopener noreferrer">{mm[1]}</a>
        : <span key={k('link-text')}>{mm[1]}</span>);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function renderMarkdown(src: string): ReactNode[] {
  const lines = src.split('\n');
  const nodes: ReactNode[] = [];
  let i = 0;
  let para: string[] = [];
  let seq = 0;
  // 每次渲染独立递增，避免模块级计数器在长会话中不断膨胀
  const k = (tag: string) => `md-${tag}-${seq++}`;

  const flushPara = () => {
    if (para.length) {
      nodes.push(<p key={k('p')}>{inline(para.join(' '), k)}</p>);
      para = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith('```')) {
      flushPara();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) { buf.push(lines[i]); i++; }
      i++;
      nodes.push(<pre key={k('pre')}><code>{buf.join('\n')}</code></pre>);
      continue;
    }
    if (/^#{1,4}\s/.test(line)) {
      flushPara();
      const level = line.match(/^#+/)![0].length;
      const text = line.replace(/^#+\s*/, '');
      const Tag = (`h${Math.min(level + 1, 4)}`) as 'h2';
      nodes.push(<Tag key={k('h')}>{inline(text, k)}</Tag>);
      i++; continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      flushPara();
      nodes.push(<hr key={k('hr')} />);
      i++; continue;
    }
    if (/^>\s?/.test(line)) {
      flushPara();
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i++; }
      nodes.push(<blockquote key={k('quote')}>{inline(buf.join(' '), k)}</blockquote>);
      continue;
    }
    if (/^\|.*\|/.test(line) && i + 1 < lines.length && /^\|[\s:-]+\|/.test(lines[i + 1])) {
      flushPara();
      const parse = (l: string) => l.split('|').slice(1, -1).map((c) => c.trim());
      const head = parse(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|/.test(lines[i])) { rows.push(parse(lines[i])); i++; }
      nodes.push(
        <table key={k('table')}>
          <thead><tr>{head.map((h) => <th key={k('th')}>{inline(h, k)}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={k('tr')}>{r.map((c) => <td key={k('td')}>{inline(c, k)}</td>)}</tr>)}</tbody>
        </table>
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      flushPara();
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*[-*]\s+/, '')); i++; }
      nodes.push(<ul key={k('ul')}>{items.map((it) => <li key={k('li')}>{inline(it, k)}</li>)}</ul>);
      continue;
    }
    if (/^\s*\d+[.、]\s+/.test(line)) {
      flushPara();
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.、]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*\d+[.、]\s+/, '')); i++; }
      nodes.push(<ol key={k('ol')}>{items.map((it) => <li key={k('li')}>{inline(it, k)}</li>)}</ol>);
      continue;
    }
    if (line.trim() === '') { flushPara(); i++; continue; }
    para.push(line.trim());
    i++;
  }
  flushPara();
  return nodes;
}

export default function Markdown({ text, className = '' }: { text: string; className?: string }) {
  return <div className={`md ${className}`}>{renderMarkdown(text)}</div>;
}
