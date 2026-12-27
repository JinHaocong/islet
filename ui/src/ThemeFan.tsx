import { Moon, Sun, X } from 'lucide-react';
import React from 'react';
import { useIslet } from './store';
import { t } from './text';
import { themeChoices } from './themeChoices';
import './theme-fan.css';

/** 单击切换明暗，长按、右键和方向键展开选项。长按松手不会再切一次主题。 */
export function ThemeFan() {
  const { state: { config }, change } = useIslet();
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const hold = React.useRef<number>();
  const longPress = React.useRef(false);
  const id = React.useId();
  const release = () => {
    clearTimeout(hold.current);
    hold.current = undefined;
    trigger.current?.removeAttribute('data-holding');
  };
  const cancelHold = () => {
    // 移出后又在按键内松开，浏览器仍可能派发一次 click。
    if (hold.current !== undefined) longPress.current = true;
    release();
  };
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function expand() {
    cancelHold();
    setOpen(true);
  }
  React.useLayoutEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  React.useEffect(() => {
    const cancel = () => { cancelHold(); setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && hold.current !== undefined) cancelHold();
    };
    document.addEventListener('keydown', escape);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      release();
      document.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, []);
  const keys = (event: React.KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return;
    if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    const step = ['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : 0;
    if (!step) return;
    event.preventDefault(); event.stopPropagation();
    if (!open) return expand();
    const options = [...root.current!.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]')];
    const active = options.indexOf(document.activeElement as HTMLButtonElement);
    options[(active + step + options.length) % options.length]?.focus({ preventScroll: true });
  };
  return <div className="islet-theme-fan" data-open={open} ref={root} onKeyDown={keys}>
    <button className="islet-appearance" type="button" ref={trigger} aria-expanded={open} aria-controls={id} aria-haspopup="menu"
      aria-label={open ? t('收起主题') : t('切换深浅色')} title={open ? t('收起主题') : t('切换深浅色，长按或右击选择主题')}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        release(); longPress.current = false;
        if (!open) {
          event.currentTarget.dataset.holding = 'true';
          hold.current = window.setTimeout(expand, 330);
        }
      }} onPointerUp={release} onPointerLeave={cancelHold} onPointerCancel={cancelHold}
      onContextMenu={event => { event.preventDefault(); expand(); }}
      onClick={event => {
        if (longPress.current && event.detail) { longPress.current = false; return; }
        if (open) return close();
        void change({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' });
      }}>
      <Moon size={18} aria-hidden />{open && <X size={19} aria-hidden />}<Sun size={18} aria-hidden />
    </button>
    <div id={id} className="islet-theme-choices" role="menu" aria-label={t('主题')} aria-hidden={!open}>
      {themeChoices.map(({ theme, label, icon: Icon }) => <button type="button" key={theme} role="menuitemradio" tabIndex={-1}
        aria-checked={config.theme === theme} onClick={() => { close(); if (theme !== config.theme) void change({ theme }); }}>
        <span><Icon size={20} strokeWidth={1.75} aria-hidden /></span>{t(label)}
      </button>)}
    </div>
  </div>;
}
