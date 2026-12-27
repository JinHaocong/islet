import { Check, Expand, FileCode2, Folder, ShieldCheck, TextCursor } from 'lucide-react';
import React from 'react';
import { folderName } from '../format';
import { t } from '../text';
import { useBackdrop } from '../useBackdrop';
import type { Picture } from './Images';
import './expanded-editor.css';

interface Props {
  editor: React.RefObject<HTMLTextAreaElement>;
  enabled: boolean;
  locked: boolean;
  folder: string;
  permission: string;
  text: string;
  files: string[];
  pictures: Picture[];
}

/** 焦点回到原选区。展开时宽度和行高会变化，保留可见的滚动位置，必要时才滚到光标。 */
function restore(input: HTMLTextAreaElement, start: number, end: number, direction: HTMLTextAreaElement['selectionDirection'], scroll: number) {
  input.focus({ preventScroll: true });
  input.setSelectionRange(start, end, direction);
  input.scrollTop = scroll;
  if (input.scrollHeight <= input.clientHeight) return;
  if (end === input.value.length && (start === end || direction !== 'backward')) { input.scrollTop = input.scrollHeight; return; }
  const mirror = document.createElement('div');
  const style = getComputedStyle(input);
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', top: '0', width: `${input.clientWidth}px`,
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word', font: style.font, lineHeight: style.lineHeight,
  });
  mirror.textContent = input.value.slice(0, direction === 'backward' ? start : end) + '\u200b';
  document.body.append(mirror);
  const bottom = mirror.offsetHeight;
  mirror.remove();
  const top = bottom - parseFloat(style.lineHeight);
  if (top < input.scrollTop) input.scrollTop = top;
  else if (bottom > input.scrollTop + input.clientHeight) input.scrollTop = bottom - input.clientHeight;
}

function Summary({ files, pictures }: Pick<Props, 'files' | 'pictures'>) {
  if (!files.length && !pictures.length) return null;
  const names = files.map(folderName);
  return <section className="islet-editor-files" aria-label={t('已保留的文件和图片')}>
    {files.map((path, i) => <span key={path} data-kind="file" title={path}><FileCode2 size={15} />
      <bdi>{names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : path}</bdi></span>)}
    {pictures.map((picture, i) => <span key={i} data-kind="image" title={picture.name}>
      <img src={picture.url} alt="" /><bdi>{picture.name}</bdi></span>)}
  </section>;
}

function Count({ text }: { text: string }) {
  const count = React.useMemo(() => {
    let lines = 1, chars = 0;
    for (const char of text) { if (char === '\n') lines++; else chars++; }
    return { lines, chars };
  }, [text]);
  return <span className="islet-editor-count">{t('{lines} 行 · {chars} 字', count)}</span>;
}

/** 收起状态的 dialog 用 display:contents，不移动 textarea，以免 Chromium 清空撤销记录。 */
export function useExpandedEditor({ editor, enabled, locked, text, files, pictures, folder, permission }: Props) {
  const home = React.useRef<HTMLDivElement>(null);
  const panel = React.useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [long, setLong] = React.useState(false);
  const id = React.useId();
  const move = React.useRef<Animation>();
  const from = React.useRef<DOMRect>();
  const previous = React.useRef<{ start: number; end: number; dir: HTMLTextAreaElement['selectionDirection']; scroll: number }>();
  const switchTo = (wide: boolean) => {
    const input = editor.current;
    if (!input || wide === expanded || (wide && (locked || !enabled || document.querySelector('dialog[open]')))) return;
    previous.current = { start: input.selectionStart, end: input.selectionEnd, dir: input.selectionDirection, scroll: input.scrollTop };
    from.current = (wide ? input.form : panel.current)?.getBoundingClientRect();
    move.current?.cancel();
    if (wide) home.current!.style.height = `${home.current!.offsetHeight}px`;
    else panel.current?.close();
    setExpanded(wide);
  };
  const dismiss = () => switchTo(false);
  const backdrop = useBackdrop(dismiss);
  React.useLayoutEffect(() => {
    const input = editor.current, slot = home.current;
    if (!enabled || !input || !slot) {
      // 其他窗口登出时会移除编辑区。复位弹窗，网页入口仍可用，原文保留在新建页。
      if (expanded) setExpanded(false);
      return;
    }
    const dialog = panel.current;
    if (expanded) dialog!.showModal();
    else slot.style.height = '';
    const selection = previous.current;
    if (selection) restore(input, selection.start, selection.end, selection.dir, selection.scroll);
    else input.focus({ preventScroll: true });
    previous.current = undefined;
    const target = expanded ? dialog : input.form;
    const start = from.current;
    from.current = undefined;
    if (start && target && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const end = target.getBoundingClientRect();
      const dx = start.left - end.left, dy = start.top - end.top;
      // 仅改变外框尺寸，正文保持字号。收回时不推动下方会话列表。
      const first = expanded
        ? { transform: `translate(${dx + (start.width - end.width) / 2}px,${dy + (start.height - end.height) / 2}px)`, width: `${start.width}px`, height: `${start.height}px`, opacity: .75 }
        : { transform: `translate(${dx / 2}px,${dy / 2}px)`, opacity: .64 };
      move.current = target.animate([first, { transform: 'none', opacity: 1 }], {
        duration: expanded ? 310 : 210, easing: 'cubic-bezier(.22,.78,.18,1)',
      });
    }
    return () => { move.current?.cancel(); };
  }, [editor, enabled, expanded]);
  React.useLayoutEffect(() => {
    const input = editor.current;
    if (!enabled || expanded || !input) return;
    const measure = () => setLong(input.scrollHeight >= 5 * parseFloat(getComputedStyle(input).lineHeight) - 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(input);
    return () => observer.disconnect();
  }, [editor, enabled, expanded]);
  const key = (event: React.KeyboardEvent<HTMLFormElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && expanded) {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) dismiss();
    } else if (event.shiftKey && (event.metaKey || event.ctrlKey) && !event.altKey && event.code === 'KeyE') {
      if (!expanded && (locked || document.querySelector('dialog[open]'))) return;
      event.preventDefault();
      if (!event.repeat) switchTo(!expanded);
    }
  };
  const button = long && <button type="button" disabled={locked || expanded} className="islet-expand" aria-haspopup="dialog"
    title={t('展开编辑') + ' (⌘ ⇧ E)'} aria-label={t('展开编辑')} aria-keyshortcuts="Meta+Shift+E" onClick={() => switchTo(true)}>
    <Expand size={15} /><span>{t('展开编辑')}</span>
  </button>;
  const field = (child: React.ReactElement) => <div className="islet-editor-home" ref={home}>
    <dialog ref={panel} className="islet-expanded-editor" role={expanded ? 'dialog' : 'presentation'}
      aria-labelledby={expanded ? id : undefined} {...backdrop} onCancel={event => { event.preventDefault(); dismiss(); }}>
      {expanded && <header><TextCursor size={18} /><h2 id={id}>{t('编辑提问')}</h2>
        <span title={folder}><Folder size={15} /><bdi>{folder ? folderName(folder) : t('选择文件夹')}</bdi></span>
        <span><ShieldCheck size={15} />{permission}</span></header>}
      <div className="islet-editor-body">{child}</div>
      {expanded && <Summary files={files} pictures={pictures} />}
      {expanded && <footer><Count text={text} /><span><kbd>Esc</kbd>{t('收回输入框')}</span>
        <button type="button" className="islet-editor-done" onClick={dismiss}><Check size={16} />{t('完成')}</button></footer>}
    </dialog>
  </div>;
  return { expanded, button, field, key };
}
