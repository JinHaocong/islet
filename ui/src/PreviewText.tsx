import React from 'react';
import { t } from './text';

// 只排版本地回复中的常用结构。模型返回的 HTML、链接和图片均作为文本，不加载外部内容。
function inline(text: string) {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((part, i) => {
    if (i % 2 === 0) return part;
    return part.startsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : <strong key={i}>{part.slice(2, -2)}</strong>;
  });
}

/** 忽略转义分隔符与行内代码里的竖线。只有列数吻合的完整行才进入表格。 */
function cells(line: string) {
  const source = line.trim();
  if (!source.includes('|')) return [];
  const parts: string[] = [];
  let cell = '', quoted = false;
  for (let i = source.startsWith('|') ? 1 : 0; i < source.length; ++i) {
    const c = source[i];
    if (c === '\\' && source[i + 1] === '|') { cell += '|'; ++i; continue; }
    if (c === '`') quoted = !quoted;
    if (c === '|' && !quoted) { parts.push(cell.trim()); cell = ''; }
    else cell += c;
  }
  if (cell) parts.push(cell.trim());
  return parts;
}

function table(lines: string[], start: number) {
  const rule = cells(lines[start + 1] ?? '');
  if (rule.length < 2 || !rule.every(col => /^:?-{3,}:?$/.test(col))) return;
  const headings = cells(lines[start]);
  if (rule.length !== headings.length) return;
  const rows: string[][] = [];
  for (let i = start + 2; i < lines.length; ++i) {
    if (lines[i].endsWith('…')) break;
    const row = cells(lines[i]);
    if (row.length !== rule.length) break;
    rows.push(row);
  }
  if (!rows.length) return;
  const align = rule.map((col, i) => {
    if (col.endsWith(':')) return col.startsWith(':') ? 'center' : 'right';
    if (col.startsWith(':') || !i) return 'left';
    const entries = rows.map(row => row[i]).filter(Boolean);
    return entries.length && entries.every(s => /^[+−¥$€£-]?\s*\d/.test(s)) ? 'right' : 'left';
  });
  const line = (row: string[], i: number, Tag: 'th' | 'td') => <tr key={i}>
    {row.map((value, column) => <Tag key={column} scope={Tag === 'th' ? 'col' : undefined}
      style={{ textAlign: align[column] }} dir="auto"><span>{inline(value)}</span></Tag>)}
  </tr>;
  return {
    count: rows.length + 2,
    node: <div key={start} className="islet-answer-table" role="region" tabIndex={0} aria-label={t('回复表格')}>
      <table><thead>{line(headings, 0, 'th')}</thead><tbody>{rows.map((row, i) => line(row, i, 'td'))}</tbody></table>
    </div>,
  };
}

export function PreviewText({ text }: { text: string }) {
  const lines = text.split('\n');
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const row = lines[i];
    if (!row.trim()) { i++; continue; }
    const grid = table(lines, i);
    if (grid) { nodes.push(grid.node); i += grid.count; continue; }
    const heading = /^ {0,3}(#{1,6})\s+(.+)$/.exec(row);
    if (heading) {
      nodes.push(<h3 key={i} dir="auto" data-depth={heading[1].length}>{inline(heading[2])}</h3>);
    } else if (/^ {0,3}>/.test(row)) {
      const start = i;
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) i++;
      nodes.push(<blockquote key={start} dir="auto">{inline(lines.slice(start, i).map(s => s.replace(/^ {0,3}> ?/, '')).join('\n'))}</blockquote>);
      continue;
    } else {
      const marker = /^(\s*)([-+*]|\d+[.)])\s+(.+)$/.exec(row);
      if (marker) nodes.push(<p className="islet-answer-item" key={i} style={{ paddingLeft: Math.min(marker[1].length, 10) * 6 }}>
        <span>{marker[2].length === 1 ? '•' : marker[2]}</span><span dir="auto">{inline(marker[3])}</span></p>);
      else nodes.push(<p key={i} dir="auto">{inline(row)}</p>);
    }
    ++i;
  }
  return <div className="islet-answer-text">{nodes}</div>;
}
