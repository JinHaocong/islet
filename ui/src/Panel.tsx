import { Clock, EyeOff, Globe, RefreshCw, Settings, Terminal, Wifi, WifiOff, type LucideIcon } from 'lucide-react';
import React from 'react';
import { ask } from './backend/connection';
import { browser, type Command } from './browser';
import { chatItems, isActive } from './chats';
import { ago, city, languageName, timeIn, zoneOf } from './format';
import { openPage } from './navigate';
import { ConsoleButton } from './nfc/components/ui/ConsoleButton';
import { ConsoleConfirmDialog } from './nfc/components/ui/ConsoleConfirmDialog';
import { ConsoleIcon, type ConsoleIconName } from './nfc/components/ui/ConsoleIcon';
import { accountLabel, authorized, proxyFailed, proxyLabel, proxyTime } from './status';
import { IsletProvider, useIslet, useNow } from './store';
import { t } from './text';
import './panel.css';

/** 从工具栏弹出的内容。窗口、圆角和阴影由浏览器的 `panels.cc` 负责，这里只画里面的部分。 */
export function PanelPage() {
  const shown = React.useSyncExternalStore(browser.panel.watch, browser.panel.current);
  React.useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && shown?.name !== 'quit') browser.panel.close(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [shown]);
  if (!shown) return null;
  const { name, visit } = shown;
  const menu = <Sized key={visit}><MainMenu /></Sized>;
  // 菜单不需要后台服务，后台没有启动时也能用。
  const lost = { menu, environment: <Sized key={visit}><LostEnvironment /></Sized>, quit: <LostQuestion key={visit} /> }[name];
  return <IsletProvider quiet lost={lost}>{{ menu, environment: <Sized key={visit}><Environment /></Sized>, quit: <QuitQuestion key={visit} /> }[name]}</IsletProvider>;
}

/** 告诉浏览器内容有多大，画好以后窗口才会打开。 */
function Sized({ children }: { children: React.ReactNode }) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const element = box.current!;
    const report = () => browser.panel.ready(element.offsetWidth, element.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    (element.firstElementChild as HTMLElement).focus({ preventScroll: true });
    return () => observer.disconnect();
  }, []);
  return <div ref={box} className="islet-panel">{children}</div>;
}

const LostQuestion = () => <Question description={t('Islet 的后台服务没有启动，看不到会话。运行中的会话会留在后台。')} confirmText={t('退出')} />;

const LostEnvironment = () => <div className="islet-popover nfc-v2-shell nfc-studio" role="dialog" tabIndex={-1} aria-label={t('当前环境')}>
  <header><strong>{t('Islet 的后台服务没有启动')}</strong><small>{t('请检查 ~/.islet/config.json 是否损坏，修复后会自动重新连接。')}</small></header></div>;

function Environment() {
  const { state, isolation } = useIslet();
  const now = useNow();
  const [busy, setBusy] = React.useState(false);
  const { config, online, checkedAt, macTimezone } = state;
  const zone = zoneOf(state), hidden = config.hide.osVersion && config.hide.gpu;
  const retry = async () => {
    setBusy(true);
    await ask({ op: 'testProxy' }).catch(() => undefined);
    setBusy(false);
  };
  const rows: [LucideIcon, string, string, string][] = [
    [proxyFailed(state) ? WifiOff : Wifi, t('网络'), online ? `${config.proxy.port} · ${proxyLabel(state)}` : t('端口断开，已停止上网'), 'settings/network?focus=port'],
    [Clock, t('时区'), `${city(zone)} ${timeIn(now, zone)}`, 'settings/locale?focus=timezone'],
    [Globe, t('语言'), languageName(config.language), 'settings/locale?focus=language'],
    [EyeOff, t('设备信息'), hidden ? t('已隐藏') : t('部分隐藏'), 'settings/isolation'],
    [Terminal, 'Claude', authorized(state) ? t('已登录，单独保存') : accountLabel(state), 'settings/claude'],
  ];
  const status = isolation === 'passed' ? 'pass' : isolation === 'pending' ? 'pending' : 'fail';
  const result = isolation === 'error' ? t('检查未完成') : status === 'pending' ? t('尚无检查结果') : status === 'fail' ? t('隔离检查未通过')
    : t('隔离检查通过 · {time}', { time: ago(checkedAt, now, macTimezone) });
  return <div className="islet-popover islet-environment nfc-v2-shell nfc-studio" role="dialog" tabIndex={-1} aria-label={t('当前环境')} onKeyDown={moveFocus}>
    <header>
      <div><strong>{t('当前环境')}</strong><small role="status" data-status={status}>{result}</small></div>
      <button className="islet-icon" type="button" title={t('设置')} aria-label={t('设置')} onClick={() => openPage('settings/network')}><Settings size={17} /></button>
    </header>
    {rows.map(([Icon, name, value, page]) => <button key={name} type="button" className="islet-env-row" title={page.includes('network') ? proxyTime(state, now) : value} onClick={() => openPage(page)}>
      <Icon size={16} strokeWidth={1.75} /><span>{name}</span><strong>{value}</strong><ConsoleIcon name="chevron-right" size={14} /></button>)}
    <footer><ConsoleButton size="sm" variant="primary" leadingIcon={<RefreshCw size={14} />} loading={busy}
      onClick={proxyFailed(state) ? retry : () => openPage('settings/isolation/recheck')}>{proxyFailed(state) ? t('重试连接') : t('重新检查')}</ConsoleButton></footer>
  </div>;
}

/** 上下方向键移动，回车打开，和系统菜单一样。 */
function moveFocus(event: React.KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const items = [...event.currentTarget.querySelectorAll('button')], at = items.indexOf(document.activeElement as HTMLButtonElement);
  items.at(at < 0 ? (step > 0 ? 0 : -1) : (at + step) % items.length)?.focus();
}

function MainMenu() {
  const item = (icon: ConsoleIconName, text: string, run: () => void, key?: string) =>
    <button type="button" role="menuitem" onClick={run}><ConsoleIcon name={icon} size={16} />{text}{key && <kbd>{key}</kbd>}</button>;
  const command = (name: Command) => () => browser.panel.run(name);
  return <div className="islet-popover islet-menu nfc-studio" role="menu" tabIndex={-1} aria-label={t('主菜单')} onKeyDown={moveFocus}>
    {item('plus', t('新建标签页'), command('newTab'), '⌘T')}
    {item('terminal', t('新建 Claude 会话'), command('newClaude'), '⇧⌘C')}
    <hr />
    {item('history', t('历史记录'), command('history'), '⌘Y')}{item('arrow-down', t('下载'), command('downloads'))}
    {item('star', t('书签'), command('bookmarks'))}{item('layers', t('扩展程序'), command('extensions'))}
    <hr />
    {item('settings', t('设置'), () => openPage('settings/network'), '⌘,')}
    {item('log-out', t('退出 Islet'), command('askToQuit'), '⌘Q')}
  </div>;
}

/** 只处理在 Islet 里打开的会话，Orca 和终端里的不受影响。 */
function QuitQuestion() {
  const { state, run } = useIslet();
  const [ending, setEnding] = React.useState(false);
  const active = chatItems(state).filter(item => isActive(item.state));
  const endAll = async () => {
    setEnding(true);
    const done = await Promise.all(active.map(({ chat }) => run({ op: 'endChat', chat }, t('没有结束，请再试一次'))));
    setEnding(false);
    if (done.every(Boolean)) browser.panel.run('quit');
  };
  // 正在结束时会话会逐个减少，按钮和说明保持不变。
  const count = React.useRef(active.length);
  if (!ending) count.current = active.length;
  return count.current
    ? <Question description={t('还有 {count} 个 Claude 会话在运行。可以让它们在后台继续，下次打开时接着用。Orca 和终端里的会话不受影响。', { count: count.current })}
        secondaryAction={<ConsoleButton loading={ending} onClick={endAll}>{t('结束会话并退出')}</ConsoleButton>} confirmText={t('后台继续并退出')} busy={ending} />
    : <Question description={t('没有正在运行的会话。Orca 和终端里的会话不受影响。')} confirmText={t('退出')} />;
}

const LEAVING = 150;
function Question({ description, secondaryAction, confirmText, busy }: { description: string; secondaryAction?: React.ReactNode; confirmText: string; busy?: boolean }) {
  const [open, setOpen] = React.useState(true);
  React.useLayoutEffect(() => { browser.panel.ready(innerWidth || 1, innerHeight || 1); }, []);
  const cancel = () => { setOpen(false); window.setTimeout(browser.panel.close, LEAVING); };
  return <ConsoleConfirmDialog open={open} onOpenChange={cancel} danger={false} disabled={busy} className="islet-dialog" icon={<ConsoleIcon name="log-out" size={20} />}
    title={t('退出 Islet？')} description={<p>{description}</p>} secondaryAction={secondaryAction} confirmText={confirmText} onConfirm={() => browser.panel.run('quit')} />;
}
