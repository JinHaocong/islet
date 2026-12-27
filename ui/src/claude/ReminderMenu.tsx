import { Bell, BellOff, BellRing, Check, EyeOff, X } from 'lucide-react';
import React from 'react';
import { browser, type ReminderMode } from '../browser';
import { useIslet } from '../store';
import { t } from '../text';
import './reminder.css';

const choices = [
  { mode: 'action', icon: Bell, label: '需要我处理时', detail: '等待确认、需要回复或意外退出' },
  { mode: 'all', icon: BellRing, label: '完成时也提醒', detail: '需要处理或本轮完成时提醒' },
  { mode: 'mute', icon: BellOff, label: '静音', detail: '只在标签页显示状态' },
] as const;

/** 收起页面或切换会话不影响主进程监听。回到页面时同步其他窗口的选择并撤下旧提醒。 */
export function ReminderMenu({ chat }: { chat: string }) {
  const { toast } = useIslet();
  const [mode, setMode] = React.useState<ReminderMode>('action');
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const pop = React.useRef<HTMLDivElement>(null);
  const revision = React.useRef(0);
  const selected = choices.find(item => item.mode === mode)!;
  const id = React.useId();
  React.useEffect(() => {
    const refresh = () => {
      const next = ++revision.current;
      void browser.getReminder(chat).then(value => {
        if (revision.current === next) setMode(value);
      }, () => { if (revision.current === next) toast.error(t('未能读取提醒设置')); });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { ++revision.current; window.removeEventListener('focus', refresh); };
  }, [chat, toast]);

  const choose = (value: ReminderMode) => {
    if (value === mode) return;
    const next = ++revision.current;
    setMode(value);
    void browser.setReminder(chat, value).catch(() => false).then(saved => {
      if (!saved && revision.current === next) toast.error(t('提醒设置未保存到磁盘'));
    });
  };
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  React.useLayoutEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      const el = event.target as Node;
      if (!trigger.current?.contains(el) && !pop.current?.contains(el)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(); return;
    }
    const direction = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 0;
    if (!direction || !event.currentTarget.querySelector('[role=radiogroup]')?.contains(event.target as Node)) return;
    event.preventDefault();
    const index = (choices.indexOf(selected) + direction + choices.length) % choices.length;
    choose(choices[index].mode);
    pop.current?.querySelectorAll<HTMLButtonElement>('[role=radio]')[index].focus();
  };
  return <>
    <button type="button" ref={trigger} className="islet-chat-icon islet-bell" aria-label={t('本会话提醒')}
      title={`${t('本会话提醒')} · ${t(selected.label)}`} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(!open)}><selected.icon size={17} strokeWidth={1.75} aria-hidden /></button>
    {open && <div id={id} role="dialog" aria-label={t('本会话提醒')} className="islet-reminders" ref={pop} onKeyDown={move}>
      <header><strong>{t('本会话提醒')}</strong><button type="button" className="islet-chat-icon" aria-label={t('关闭提醒设置')} onClick={close}><X size={16} aria-hidden /></button></header>
      <div role="radiogroup" aria-label={t('本会话提醒')}>
        {choices.map(({ mode: value, icon: Icon, label, detail }) => <button type="button" key={value} role="radio" aria-checked={mode === value}
          tabIndex={mode === value ? 0 : -1} onClick={() => choose(value)}>
          <Icon size={17} strokeWidth={1.75} aria-hidden /><span>{t(label)}<small>{t(detail)}</small></span><Check size={16} aria-hidden />
        </button>)}
      </div>
      <p><EyeOff size={14} aria-hidden />{t('仅在后台提醒，隐藏项目名和命令。')}</p>
    </div>}
  </>;
}
