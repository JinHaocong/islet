import { ArrowUpRight, Check, Copy } from 'lucide-react';
import React from 'react';
import { PreviewText } from './PreviewText';
import { t } from './text';

interface Snippet { language: string; body: string; complete: boolean }

/** 只识别独立行上的代码围栏，正文、语言和代码一律按纯文本显示。 */
function blocks(answer: string) {
  const result: (string | Snippet)[] = [];
  const lines = answer.split('\n');
  let start = 0;
  function paragraph(end: number) {
    const text = lines.slice(start, end).join('\n').replace(/^\n+|\n+$/g, '');
    if (text.trim()) result.push(text);
  }
  for (let i = 0; i < lines.length; ++i) {
    const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (!opening) continue;
    const [, fence, info] = opening;
    if (fence[0] === '`' && info.includes('`')) continue;
    paragraph(i);
    const language = info.trim().split(/\s/, 1)[0];
    const first = ++i;
    // 例如四个反引号包住的 Markdown 示例，其内部的三个反引号不能结束外层。
    for (; i < lines.length; ++i) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]);
      if (close?.[1].startsWith(fence)) break;
    }
    result.push({ language, body: lines.slice(first, i).join('\n'), complete: i < lines.length });
    start = i + 1;
  }
  paragraph(lines.length);
  return result;
}

function CodeBlock({ snippet: { language, body, complete }, open }: { snippet: Snippet; open: () => void }) {
  const code = React.useRef<HTMLElement>(null);
  const [status, setStatus] = React.useState<'ready' | 'copied' | 'manual'>('ready');
  const busy = React.useRef(false);
  const reset = React.useRef<number>();
  React.useEffect(() => () => clearTimeout(reset.current), []);
  React.useLayoutEffect(() => {
    const area = code.current!.parentElement!;
    const edges = () => {
      area.toggleAttribute('data-left', area.scrollLeft > 1);
      area.toggleAttribute('data-right', area.scrollLeft + area.clientWidth < area.scrollWidth - 1);
    };
    edges();
    const resize = new ResizeObserver(edges);
    resize.observe(area);
    area.addEventListener('scroll', edges);
    return () => { resize.disconnect(); area.removeEventListener('scroll', edges); };
  }, [body]);
  const copied = status === 'copied';
  async function copy() {
    if (busy.current) return;
    busy.current = true;
    clearTimeout(reset.current);
    try {
      await navigator.clipboard.writeText(body);
      if (!code.current) return;
      setStatus('copied');
      reset.current = window.setTimeout(() => setStatus('ready'), 2000);
    } catch {
      // 切换速览或关闭后，迟到的错误不应改变其他页面的选区。
      if (!code.current) return;
      window.getSelection()?.selectAllChildren(code.current);
      setStatus('manual');
    } finally { busy.current = false; }
  }
  return <div className="islet-snippet" data-partial={!complete || undefined}>
    <div className="islet-code-bar">
      <bdi title={language}>{language || t('代码')}</bdi>
      {!complete ? <span>{t('仅显示节选')}</span> : body.trim() &&
        <button type="button" className="islet-copy-code" onClick={copy} data-copied={copied || undefined}
          aria-live="polite" title={t('复制代码')}>
          {copied ? <Check size={15} /> : <Copy size={14} />}{copied ? t('已复制') : t('复制')}
        </button>}
    </div>
    <pre dir="ltr" tabIndex={0} aria-label={language || t('代码')}><code ref={code}>{body}</code></pre>
    {status === 'manual' && <div className="islet-code-error" role="status">{t('无法自动复制，请按 ⌘ C 复制选中的代码。')}</div>}
    {!complete && <button type="button" className="islet-code-open" onClick={open}>{t('打开会话查看完整代码')}<ArrowUpRight size={14} /></button>}
  </div>;
}

export function PreviewAnswer({ answer, open }: { answer: string; open: () => void }) {
  const parts = React.useMemo(() => blocks(answer), [answer]);
  return <div className="islet-peek-answer">{parts.map((part, index) => typeof part === 'string'
    ? <PreviewText key={index} text={part} />
    : <CodeBlock key={index} snippet={part} open={open} />)}</div>;
}
