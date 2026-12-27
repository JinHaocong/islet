import { AppWindowMac, ArrowUpRight, ChevronDown, ChevronRight, ChevronUp, CornerDownLeft, FileCode2, LockKeyhole, Plus, Terminal, X } from 'lucide-react';
import React from 'react';
import { ActiveChats } from './ActiveChats';
import { ask } from './backend/connection';
import type { Reply } from './backend/protocol';
import { isActive, type ChatItem } from './chats';
import { ago, fullTime, shortPath } from './format';
import { go, openPage } from './navigate';
import { PreviewAnswer } from './PreviewAnswer';
import { SessionBadge } from './session';
import { useIslet, useNow } from './store';
import { t } from './text';
import { useBackdrop } from './useBackdrop';
import './recent.css';

type Preview = Extract<Reply, { type: 'chatPreview' }>;
interface PeekProps {
  item: ChatItem;
  time: string;
  move: (direction: number) => void;
  close: () => void;
  open: () => void;
  protect: boolean;
  edit: () => void;
}

/** 只在主动速览时请求一轮原文；取消或切换时不让旧回复覆盖新会话。 */
function Peek({ item, time, move, close, open, protect, edit }: PeekProps) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [result, setResult] = React.useState<Preview | 'unavailable'>();
  const [raw, setRaw] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const chat = item.chat;
  React.useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLButtonElement>('.islet-peek-enter')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  React.useLayoutEffect(() => {
    setResult(undefined);
    const controller = new AbortController();
    // 快速连续按方向键时，只读取最后停住的那一条。
    const timer = window.setTimeout(() => {
      void ask({ op: 'peekChat', chat }, controller.signal).then(reply => {
        if (!controller.signal.aborted) setResult(reply.chat === chat ? reply : 'unavailable');
      }, () => { if (!controller.signal.aborted) setResult('unavailable'); });
    }, 65);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [chat, attempt]);
  const dismiss = () => {
    // 原生模态窗口关闭前，列表仍不可聚焦。
    dialog.current?.close();
    close();
  };
  const key = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      // 新一轮内容会替换整个 article。先移回稳定的焦点，连续按键仍交给速览。
      if ((event.target as Element).closest('article, .islet-format')) dialog.current?.querySelector<HTMLButtonElement>('.islet-peek-enter')?.focus({ preventScroll: true });
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === ' ' && !(event.target as Element).closest('.islet-snippet button, .islet-format')) {
      event.preventDefault();
      if (!event.repeat) dismiss();
    }
  };
  const backdrop = useBackdrop(dismiss);
  const ready = result && result !== 'unavailable' && result.chat === chat ? result : null;
  const reuse = ready?.question && ready.turn
    ? `newtab/claude?reuse=${encodeURIComponent(chat)}&turn=${encodeURIComponent(ready.turn)}` : null;
  const reuseHere = reuse === location.pathname.slice(1) + location.search;
  return <dialog className="islet-peek" aria-labelledby="islet-peek-title" ref={dialog}
    onCancel={event => { event.preventDefault(); dismiss(); }} onKeyDown={key}
    {...backdrop}>
    <header><span className="islet-prompt-icon"><Terminal size={18} /></span>
      <div><h2 id="islet-peek-title" title={item.title}>{item.title}</h2><small>{item.project} · {time}</small></div>
      {ready?.answer && <div className="islet-format" role="group" aria-label={t('回答显示方式')}>
        <button type="button" aria-pressed={!raw} onClick={() => setRaw(false)}>{t('排版')}</button>
        <button type="button" aria-pressed={raw} onClick={() => setRaw(true)}>{t('原文')}</button>
      </div>}
      <button type="button" aria-label={t('关闭速览')} onClick={dismiss}><X size={18} /></button></header>
    <article key={chat} aria-live="polite" aria-busy={!result}>
      {ready ? <>
        {ready.question && <p className="islet-peek-question" dir="auto">{ready.question}</p>}
        {ready.answer && (raw ? <pre className="islet-peek-raw" dir="auto" tabIndex={0}>{ready.answer}</pre>
          : <PreviewAnswer answer={ready.answer} open={open} />)}
        {!ready.answer && <p className="islet-peek-note">{ready.question ? t('这轮还没有可预览的回复') : t('还没有可预览的文字')}</p>}
      </> : result === 'unavailable' ? <p className="islet-peek-note">{t('暂时没有可读取的记录')}
        <button type="button" onClick={() => { setResult(undefined); setAttempt(n => n + 1); }}>{t('重试')}</button></p>
        : <p className="islet-peek-note loading">{t('正在读取本地记录…')}</p>}
      <div className="islet-peek-file">{ready?.file && <><FileCode2 size={15} /><code title={ready.file}>{ready.file}</code></>}
        <SessionBadge state={item.state} /></div>
      {reuse && <div className="islet-peek-privacy"><LockKeyhole size={14} />{t('新建时只带入提问，原稿和附件留在原标签页。')}</div>}
    </article>
    <footer><span><kbd>↑</kbd> <kbd>↓</kbd> {t('切换会话')}</span>
      {reuse && <button type="button" className="islet-peek-reuse" onClick={() => {
        dismiss();
        if (reuseHere) edit();
        else openPage(reuse);
      }}><Plus size={15} />{reuseHere ? t('继续编辑') : t('用这句新建')}</button>}
      <button type="button" className="islet-peek-enter" onClick={open}>{protect ? t('另开会话') : t('打开会话')}<CornerDownLeft size={14} /></button></footer>
  </dialog>;
}

/** 不用列表下标作为选中的会话。后台重排时，速览和回车都继续指向眼前这一条。 */
export function Recent({ items, web, more, protect }: { items: ChatItem[]; web: boolean; protect: boolean; more: () => void }) {
  const { state } = useIslet();
  const now = useNow();
  const [expanded, setExpanded] = React.useState(false);
  const [active, setActive] = React.useState<string>();
  const [peek, setPeek] = React.useState<ChatItem>();
  const list = React.useRef<HTMLDivElement>(null);
  const frame = React.useRef<HTMLSpanElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const order = React.useRef<string[]>([]);
  const card = React.useRef<HTMLButtonElement>(null);
  const [folded, fold] = React.useState(false);
  const [chosen, choose] = React.useState<string>();
  const waiting = items.filter(item => item.state === 'waiting');
  const tasks = [...waiting, ...items.filter(item => item.state === 'running')];
  const featured = tasks.find(item => item.chat === chosen) ?? tasks[0];
  const showTasks = !folded && !!featured;
  const recent = showTasks ? items.filter(item => !isActive(item.state)) : items;
  const limit = web ? 2 : 4;
  const visible = recent.slice(0, expanded ? undefined : limit);
  const selected = visible.find(item => item.chat === active) ?? visible[0];
  const current = peek && (items.find(item => item.chat === peek.chat) ?? peek);
  const time = (item: ChatItem) => ago(item.updated, now, state.macTimezone);
  const row = (chat: string) => Array.from(list.current?.querySelectorAll('button') ?? []).find(el => el.dataset.chat === chat);
  const focus = (item: ChatItem) => {
    setActive(item.chat);
    const isCard = showTasks && tasks.some(entry => entry.chat === item.chat);
    if (isCard) choose(item.chat);
    const button = isCard ? card.current : (row(item.chat) ?? trigger.current ?? card.current);
    button?.focus({ preventScroll: true }); button?.scrollIntoView({ block: 'nearest' });
  };
  const move = (direction: number) => {
    const choices = peek ? (showTasks ? [...tasks, ...recent] : items) : showTasks ? [featured, ...visible] : visible;
    const index = choices.findIndex(item => item.chat === (peek?.chat ?? selected?.chat));
    const next = choices[(index + direction + choices.length) % choices.length];
    if (peek) { setActive(next.chat); setPeek(next); } else focus(next);
  };
  const leaveCard = (step: number) => {
    if (step && visible.length) return focus(step > 0 ? visible[0] : visible[visible.length - 1]);
    setActive(undefined);
    document.querySelector<HTMLElement>('.islet-web-row input,.islet-compose textarea')?.focus();
  };
  const preview = (item: ChatItem) => { setActive(item.chat); setPeek(item); };
  const close = () => { setPeek(undefined); if (peek) focus(peek); };
  const open = (chat: string) => {
    setPeek(undefined);
    if (protect) openPage('claude/' + chat);
    else void go('claude/' + chat);
  };
  React.useLayoutEffect(() => {
    const last = order.current;
    const shown = visible.map(item => item.chat);
    order.current = shown;
    if (!last.length || last[0] === shown[0] || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    list.current?.querySelectorAll('button').forEach((button, index) => {
      const old = last.indexOf(shown[index]);
      if (old < 0 || old === index) return;
      button.animate([{ transform: `translateY(${(old - index) * button.offsetHeight}px)` }, { transform: 'none' }],
        { duration: 320, easing: 'cubic-bezier(.2,.8,.23,1)' });
    });
  }, [visible]);
  React.useLayoutEffect(() => {
    const target = active && row(active);
    const title = target && target.querySelector('strong');
    if (!target || !title || !frame.current) {
      frame.current?.removeAttribute('data-placed');
      return;
    }
    const position = () => {
      const box = frame.current;
      if (!box) return;
      box.style.width = `${title.offsetWidth + 16}px`;
      box.style.height = `${title.offsetHeight + 10}px`;
      box.style.transform = `translate(${target.offsetLeft + title.offsetLeft - 8}px, ${target.offsetTop + title.offsetTop - 5}px)`;
      if (!box.dataset.placed) {
        // 第一次出现时直接包住标题，只有换行时才平移。
        void box.offsetWidth;
        box.dataset.placed = 'true';
      }
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(title); resize.observe(target);
    return () => resize.disconnect();
  }, [active, items, expanded, folded]);

  // 鼠标划过只提示，不抢输入焦点。输入区有文字或输入法在组字时，空格、上下键始终留给编辑器。
  React.useEffect(() => {
    if (peek) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const el = event.target;
      if (!(el instanceof Element) || el.closest('dialog[open],.islet-theme-fan,.islet-ref-picker') || document.querySelector('dialog[open]')) return;
      const input = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
      if (input && (el.value || !el.closest('.islet-ask'))) return;
      const selectedRow = el.closest<HTMLButtonElement>('.islet-recent button');
      if (!input && !selectedRow && el !== document.body) return;
      if (event.key === 'Enter' && selectedRow && selected && selectedRow.dataset.chat !== selected.chat) {
        event.preventDefault();
        if (!event.repeat) open(selected.chat);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!selectedRow) focus(showTasks && (event.key === 'ArrowDown' || !visible.length) ? featured : event.key === 'ArrowDown' ? visible[0] : visible[visible.length - 1]);
        else move(event.key === 'ArrowDown' ? 1 : -1);
      } else if (event.key === ' ' && selected && (selectedRow || (active && list.current?.matches(':hover')))) {
        event.preventDefault(); if (!event.repeat) preview(selected);
      } else if (event.key === 'Escape' && selectedRow) {
        event.preventDefault(); setActive(undefined);
        document.querySelector<HTMLElement>('.islet-web-row input,.islet-compose textarea')?.focus();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });
  return <section className="islet-history">
    {featured && <ActiveChats items={tasks} waiting={waiting.length} current={featured} card={card} folded={folded}
      fold={() => fold(value => !value)} select={choose} time={time(featured)} preview={() => preview(featured)}
      open={() => open(featured.chat)} leave={leaveCard} />}
    {selected && <><header><h2>{web ? t('继续 Claude 会话') : t('最近的会话')}</h2>
      {protect && <span className="islet-keep-draft" title={t('另开会话，保留当前输入')}><AppWindowMac size={14} /><span>{t('另开会话，保留当前输入')}</span></span>}
      <div className="islet-recent-actions"><button type="button" ref={trigger} aria-label={t('速览')} aria-haspopup="dialog" onClick={() => preview(selected)}>
        <kbd>{t('空格')}</kbd>{t('速览')}</button>
        {recent.length > limit && (web
          ? <button type="button" onClick={more}>{t('更多会话')}<ChevronRight size={14} /></button>
          : <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? t('收起') : t('展开全部')}{expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>)}
      </div>
    </header>
    <div className="islet-recent" ref={list}>
      {visible.map(item => <button type="button" key={item.chat} data-chat={item.chat} data-selected={active === item.chat || undefined}
        aria-keyshortcuts="Space" onPointerMove={event => { if (event.pointerType === 'mouse') setActive(item.chat); }}
        onFocus={() => setActive(item.chat)} onClick={() => open(item.chat)}>
        <span className="islet-prompt-icon"><Terminal size={17} /></span>
        <strong title={item.title}>{item.title}</strong><span className="islet-project" title={shortPath(item.folder, state.home)}>{item.project}</span>
        <SessionBadge state={item.state} /><time title={fullTime(item.updated, state.macTimezone ?? 'UTC')}>{time(item)}</time>
        <ArrowUpRight size={16} />
      </button>)}
      <span ref={frame} className="islet-focus-corners" aria-hidden="true" hidden={!active || selected.chat !== active}><i /><i /><i /><i /></span>
    </div></>}
    {current && <Peek edit={more} protect={protect} item={current} time={time(current)} move={move} close={close} open={() => open(current.chat)} />}
  </section>;
}
