import { ArrowUpRight, Braces, ChevronDown, ChevronLeft, ChevronRight, Search, SquareTerminal } from 'lucide-react';
import React from 'react';
import type { ChatItem } from './chats';
import { t } from './text';
import './active-chats.css';

interface Props {
  items: ChatItem[];
  waiting: number;
  current: ChatItem;
  card: React.RefObject<HTMLButtonElement>;
  folded: boolean;
  fold: () => void;
  select: (chat: string) => void;
  time: string;
  preview: () => void;
  open: () => void;
  leave: (direction: number) => void;
}

/** 只使用状态快照。切换不启动会话，点速览才读取正文。 */
export function ActiveChats({ items, waiting, current, card, folded, fold, select, time, preview, open, leave }: Props) {
  const index = items.indexOf(current);
  const count = items.length;
  const isWaiting = current.state === 'waiting';
  const id = React.useId();
  const root = React.useRef<HTMLElement>(null);
  const slide = React.useRef<HTMLSpanElement>(null);
  const direction = React.useRef(0);
  const drag = React.useRef<{ pointer: number; x: number; y: number; moved: boolean; chat: string }>();
  const skip = React.useRef(false);
  const pressed = React.useRef<string>();
  const turn = (step: number) => {
    if (!step || count === 1) return;
    direction.current = Math.sign(step);
    select(items[(index + step + count) % count].chat);
  };
  React.useLayoutEffect(() => {
    const distance = direction.current * 48;
    direction.current = 0;
    if (!distance || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const motion = slide.current?.animate([
      { transform: `translateX(${distance}px) scale(.97)`, opacity: 0 }, { transform: 'none', opacity: 1 },
    ], { duration: 260, easing: 'cubic-bezier(.2,.79,.2,1)' });
    return () => motion?.cancel();
  }, [current.chat]);

  // 触控板惯性滚动会连续发送许多事件，每次手势只走一项。纵向仍滚动页面。
  const wheel = React.useRef({ at: 0, total: 0, turned: false });
  React.useEffect(() => {
    const node = root.current;
    if (!node || folded || count < 2) return;
    const scroll = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      const now = performance.now(), state = wheel.current;
      if (now - state.at > 170) { state.total = 0; state.turned = false; }
      state.at = now;
      state.total += event.deltaX * (event.deltaMode ? 16 : 1);
      if (!state.turned && Math.abs(state.total) >= 20) { state.turned = true; turn(Math.sign(state.total)); }
    };
    node.addEventListener('wheel', scroll, { passive: false });
    return () => node.removeEventListener('wheel', scroll);
  });
  const move = (event: React.PointerEvent) => {
    const held = drag.current;
    if (!held || held.pointer !== event.pointerId) return;
    const dx = event.clientX - held.x;
    if (Math.abs(dx) > 5 || Math.abs(event.clientY - held.y) > 5) held.moved = true;
    if (count > 1 && slide.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      slide.current.style.transform = `translateX(${Math.max(-54, Math.min(dx * .5, 54))}px)`;
    }
  };
  const release = (event: React.PointerEvent) => {
    const held = drag.current;
    if (!held || held.pointer !== event.pointerId) return;
    drag.current = undefined;
    if (slide.current) slide.current.style.transform = '';
    const dx = event.clientX - held.x, dy = event.clientY - held.y;
    skip.current = held.moved || Math.hypot(dx, dy) > 5 || held.chat !== current.chat || event.type !== 'pointerup';
    if (event.type === 'pointerup' && held.chat === current.chat && Math.abs(dx) > Math.max(38, Math.abs(dy))) turn(dx < 0 ? 1 : -1);
  };
  const keys = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!folded && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault(); turn(event.key === 'ArrowLeft' ? -1 : 1); card.current?.focus({ preventScroll: true });
    } else if (event.key === 'Escape' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); leave(event.key === 'Escape' ? 0 : event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.target === card.current && (event.key === ' ' || event.key === 'Enter')) {
      event.preventDefault();
      if (!event.repeat) { if (event.key === ' ') preview(); else open(); }
    }
  };
  const action = (event: React.MouseEvent, fn: () => void) => {
    // 鼠标按下后任务可能已完成并换成下一张，不把这一次点击送给另一条会话。
    if (!event.detail || (!skip.current && pressed.current === current.chat)) fn();
    pressed.current = undefined;
  };
  return <section className="islet-active" ref={root} aria-label={t('活跃会话')} onKeyDown={keys}>
    <div className="islet-active-head">
      <button type="button" className="islet-active-fold" aria-expanded={!folded} aria-controls={id} onClick={fold}>
        {t('活跃会话')}<ChevronDown size={15} />
      </button>
      {waiting > 0 && <span className="islet-active-count">{t('{count} 个等你确认', { count: waiting })}</span>}
      {waiting < count && <span className="islet-active-count running">{t('{count} 个运行中', { count: count - waiting })}</span>}
      {!folded && count > 1 && <div className="islet-active-pages">
        {count <= 7 ? <div>{items.map((item, position) => <button key={item.chat} type="button" aria-pressed={item.chat === current.chat}
          aria-label={t('第 {n} 个任务，{title}', { n: position + 1, title: item.title })} onClick={() => turn(position - index)} title={item.title}><i /></button>)}</div>
          : <small>{index + 1} / {count}</small>}
        <button type="button" aria-label={t('上一个任务')} onClick={() => turn(-1)}><ChevronLeft size={15} /></button>
        <button type="button" aria-label={t('下一个任务')} onClick={() => turn(1)}><ChevronRight size={15} /></button>
      </div>}
    </div>
    <div id={id} className="islet-active-deck" data-state={current.state} hidden={folded}
      onPointerDownCapture={() => { pressed.current = current.chat; skip.current = false; }}>
      <button type="button" className="islet-active-card" ref={card} data-chat={current.chat} aria-keyshortcuts="ArrowLeft ArrowRight Space Enter"
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false, chat: current.chat };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
        onClick={event => action(event, open)}>
        <span className="islet-active-icon">{isWaiting ? <SquareTerminal size={24} /> : <Braces size={24} />}</span>
        <span className="islet-active-slide" aria-live="polite" ref={slide}>
          <span><b>{isWaiting ? t('等你确认') : t('运行中')}</b><bdi title={current.folder}>{current.project}</bdi><time>{time}</time></span>
          <strong title={current.title}>{current.title}</strong>
        </span>
      </button>
      <button type="button" className="islet-active-peek" aria-label={t('速览活跃会话')} aria-haspopup="dialog" onClick={e => action(e, preview)}><Search size={15} /><span>{t('速览')}</span></button>
      <button type="button" className="islet-active-open" onClick={e => action(e, open)}>{t('查看会话')}<ArrowUpRight size={15} /></button>
    </div>
  </section>;
}
