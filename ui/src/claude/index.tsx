import { Monitor, PanelLeft } from 'lucide-react';
import React from 'react';
import { ask, BackendError, whenBack } from '../backend/connection';
import { IsletIsland, IsletWordmark } from '../Brand';
import { chatItems, isActive, modeName, outsidePlace, type ChatItem } from '../chats';
import { ago, city, languageName, shortPath, zoneOf } from '../format';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { ConsoleIcon } from '../nfc/components/ui/ConsoleIcon';
import { go, openPage, replaceRoute } from '../navigate';
import { Notice, PortTest } from '../parts';
import { SessionBadge, SessionDot, useBlocked } from '../session';
import { proxyFailed, proxyLabel, proxyTime } from '../status';
import { useIslet, useNow } from '../store';
import { useTab } from '../tab';
import { t } from '../text';
import { CloseQuestion } from './CloseQuestion';
import { ColumnMenu, useColumns } from './Columns';
import { ReminderMenu } from './ReminderMenu';
import { showScreen } from './screen';
import './workspace.css';

function Rail({ items, current, toggle }: { items: ChatItem[]; current: string; toggle: React.ReactNode }) {
  const { state } = useIslet();
  const now = useNow();
  const folders = new Map<string, ChatItem[]>();
  for (const item of items) {
    const group = folders.get(item.folder);
    if (group) group.push(item);
    else folders.set(item.folder, [item]);
  }
  return <aside className="nfc-file-workspace-rail" id="islet-sessions">
    <header className="islet-library-head"><button type="button" className="islet-back-home" aria-label={t('返回首页')}
      title={t('返回首页')} onClick={() => void go('newtab')}><IsletWordmark /></button>{toggle}</header>
    <ConsoleButton className="islet-new-session" variant="primary" leadingIcon={<ConsoleIcon name="plus" size={17} />} onClick={() => openPage('newtab/claude')}>{t('新会话')}</ConsoleButton>
    <div className="islet-library">
      {[...folders].map(([folder, group]) => <details key={folder} open>
        <summary title={shortPath(folder, state.home)}><ConsoleIcon name="folder" size={16} /><span>{group[0].project}</span><ConsoleIcon name="chevron-down" size={13} /></summary>
        {group.map(item => <button type="button" key={item.chat} title={item.title}
          aria-current={item.chat === current ? 'true' : undefined} onClick={() => { if (item.chat !== current) void go('claude/' + item.chat); }}>
          <span>{item.title}</span>
          {item.state === 'waiting' || item.state === 'running' ? <SessionDot state={item.state} />
            : <small>{outsidePlace(item.state) || ago(item.updated, now, state.macTimezone)}</small>}
        </button>)}
      </details>)}
      <div className="islet-library-art" aria-hidden="true"><IsletIsland /></div>
    </div>
    <footer className="islet-library-foot"><ConsoleIcon name="history" size={15} />{t('聊天记录与 ~/.claude 共用')}</footer>
  </aside>;
}

function Inspector({ item, onClose }: { item: ChatItem; onClose: () => void }) {
  const { state, run, toast } = useIslet();
  const [ending, setEnding] = React.useState(false);
  const { proxy } = state.config;
  const now = useNow();
  const env = item.environment;
  const changed = env && (env.timezone !== zoneOf(state) || env.language !== state.config.language ||
    env.hostAlias !== state.config.hostAlias || env.commands?.hideDevice !== state.config.commands.hideDevice ||
    env.commands?.useLocale !== state.config.commands.useLocale ||
    Object.keys(env.hide).some(key => env.hide[key as keyof typeof env.hide] !== state.config.hide[key as keyof typeof env.hide]));
  const facts: [string, React.ReactNode][] = [
    [t('状态'), <SessionBadge state={item.state} />], [t('使用位置'), outsidePlace(item.state) || 'Islet'],
    [t('权限'), modeName(item.mode)], [t('上网'), <span title={proxyTime(state, now)}>{state.online ? `${proxy.port} · ${proxyLabel(state)}` : t('已停止')}</span>],
    [t('时区'), env ? city(env.timezone) : t('未知')], [t('语言'), env ? languageName(env.language) : t('未知')],
    [t('设备信息'), env ? t('部分隐藏') : t('未知')], [t('主机别名'), env?.hostAlias || t('未知')],
    [t('登录'), t('Islet 单独一份')], [t('命令'), t('在 Mac 上执行')],
  ];
  const end = async () => {
    setEnding(true);
    const done = await run({ op: 'endChat', chat: item.chat }, t('没有结束，请再试一次'));
    setEnding(false);
    if (done) toast.info(t('会话已结束，聊天记录还在'));
  };
  return <aside className="nfc-file-workspace-inspector" id="islet-details" aria-label={t('会话详情')}>
    <header className="islet-details-head"><h2>{t('会话详情')}</h2>
      <button type="button" className="islet-chat-icon" aria-label={t('收起会话详情')} onClick={onClose}><ConsoleIcon name="x" size={17} /></button>
    </header>
    <div className="islet-details-body">
      <div className="islet-chat-folder"><ConsoleIcon name="folder" size={21} />
        <div><strong>{item.project}</strong><code>{shortPath(item.folder, state.home)}</code></div></div>
      <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <p><ConsoleIcon name="info" size={14} />{changed ? t('设置已更改。请先结束当前会话，再重新打开以应用新设置。') : t('时区、语言和设备信息按会话启动时的设置显示。')}</p>
    </div>
    <footer className="islet-details-actions">
      <ConsoleButton size="sm" leadingIcon={<ConsoleIcon name="folder-open" size={15} />} onClick={() => run({ op: 'reveal', file: item.folder }, t('找不到这个文件夹，它可能被移走了'))}>{t('在访达中显示')}</ConsoleButton>
      {isActive(item.state) && <ConsoleButton size="sm" loading={ending} onClick={end}>{t('结束会话')}</ConsoleButton>}
    </footer>
  </aside>;
}

/** 重开浏览器时会一次恢复很多标签页，看到哪个才打开哪个。 */
function useSeen() {
  const [seen, setSeen] = React.useState(document.visibilityState === 'visible');
  React.useEffect(() => {
    if (seen) return;
    const look = () => { if (document.visibilityState === 'visible') setSeen(true); };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [seen]);
  return seen;
}

type Phase = { kind: 'interrupted' } | { kind: 'opening' } | { kind: 'live' } | { kind: 'lost' } | { kind: 'ended'; code: number } | { kind: 'failed'; reason: string };
/** 由 Islet 结束会话时的退出码。 */
const ENDED_BY_US = 143;

function PhaseNotice({ phase, reopen, disabled }: { phase: Phase; reopen: () => void; disabled: boolean }) {
  if (phase.kind === 'opening' || phase.kind === 'live') return null;
  const again = <ConsoleButton size="sm" variant="primary" disabled={disabled} onClick={reopen}>{t('重新打开')}</ConsoleButton>;
  if (phase.kind === 'interrupted') return <Notice icon="info" title={t('后台连接中断，正在重新连接…')} />;
  if (phase.kind === 'lost') return <Notice icon="info" title={t('后台服务中断过，这个会话已停止')} action={again}>{t('后台已自动恢复，聊天记录都在。')}</Notice>;
  if (phase.kind === 'ended') {
    return phase.code === 0 || phase.code === ENDED_BY_US ? <Notice icon="history" title={t('会话已结束')} action={again}>{t('聊天记录还在，可以接着聊。')}</Notice>
      : <Notice icon="info" title={t('Claude 已退出')} action={again}>{t('原因见下方，聊天记录还在。')}</Notice>;
  }
  const problems: Record<string, [string, string]> = {
    folder: [t('找不到项目文件夹'), t('它可能被移走或改名了。放回原处后再打开。')],
    chat: [t('找不到这个聊天'), t('它可能已经被删除。可以新建一个会话。')],
    handoff: [t('未能确认接回结果'), t('请核对原端和最近会话，再尝试重新打开。')],
    environment: [t('读不到终端的环境'), t('请确认新开的终端能正常使用，再重新打开。')],
  };
  const [title, text] = problems[phase.reason] ?? [t('会话没有打开'), t('请再试一次。')];
  return <Notice icon="info" title={title} action={phase.reason === 'chat' ? undefined : again}>{text}</Notice>;
}

/**
 * 一个会话。`chat` 是地址里的聊天编号，在对话里用 `/clear` 换了聊天时，页面跟着换，画面不重开。
 */
export function ClaudePage({ chat }: { chat: string }) {
  const { state, toast, isolation, disconnected } = useIslet();
  const [current, setCurrent] = React.useState(chat);
  const [phase, setPhase] = React.useState<Phase>({ kind: 'opening' });
  const [attempt, setAttempt] = React.useState(0);
  const panels = useColumns();
  const { rail, detail, screen: activeScreen, setGrid } = panels;
  const [mist, setMist] = React.useState(false);
  const railToggle = React.useRef<HTMLButtonElement>(null);
  const detailToggle = React.useRef<HTMLButtonElement>(null);
  const [handoff, setHandoff] = React.useState<'idle' | 'requesting' | 'accepted' | 'failed'>('idle');
  const transferring = React.useRef<{ chat: string; fromOrca: boolean }>();
  const taking = handoff === 'requesting' || handoff === 'accepted';
  const place = React.useRef<HTMLDivElement>(null);
  const blocked = useBlocked();
  const seen = useSeen();

  const items = chatItems(state);
  const item: ChatItem = items.find(one => one.chat === current)
    ?? { chat: current, title: t('新会话'), folder: '', project: '', state: phase.kind === 'live' ? 'done' : 'idle', updated: 0, mode: null, session: null };
  const outside = outsidePlace(item.state);
  useTab(item.title, item.state === 'waiting' || item.state === 'running' ? item.state : 'terminal');

  const session = React.useRef<string | null>(null);
  if (item.session) session.current = item.session;
  const moved = state.sessions.find(one => one.session === session.current)?.chat;
  React.useEffect(() => {
    if (moved && moved !== current) { setCurrent(moved); replaceRoute('claude/' + moved); }
  }, [moved, current]);

  // 打开之后不再受端口、登录变化影响；被别处接走时才断开。
  const canLaunch = !disconnected && !proxyFailed(state) && !blocked && isolation === 'passed';
  const ready = seen && !disconnected && !outside && handoff !== 'requesting' && handoff !== 'failed' &&
    (item.session !== null || canLaunch || handoff === 'accepted');
  const [started, setStarted] = React.useState(false);
  React.useEffect(() => { if (outside) setStarted(false); else if (ready) setStarted(true); }, [outside, ready]);
  const latest = React.useRef(current);
  latest.current = current;
  React.useEffect(() => {
    if (!started) return;
    let screen: ReturnType<typeof showScreen> | undefined, stopped = false;
    setPhase({ kind: 'opening' });
    setMist(false);
    setGrid(undefined);
    const waiting = window.setTimeout(() => setMist(true), 180);
    const reveal = () => { clearTimeout(waiting); if (!stopped) setMist(false); };
    const controller = new AbortController();
    const takingOver = transferring.current?.chat === latest.current;
    // 只附着到已运行的终端。若在快照和附着之间退出，不通过 openChat 自动重启。
    const open = takingOver || item.session ? Promise.resolve() : ask({ op: 'openChat', chat: latest.current }, controller.signal);
    const failedHandoff = () => {
      if (!takingOver || !transferring.current) return;
      transferring.current = undefined;
      setHandoff('failed');
      toast.error(t('未能确认接回结果'));
    };
    open.then(() => {
      if (stopped || !place.current) return;
      screen = showScreen(place.current, latest.current, {
        onGrid: setGrid, onFirstOutput: reveal,
        onLive: () => {
          reveal(); setPhase({ kind: 'live' }); screen?.focus();
          if (takingOver && transferring.current) {
            toast.success(transferring.current.fromOrca ? t('已接回，Orca 那边已断开') : t('已接回，终端里的已退出'));
            transferring.current = undefined;
            setHandoff('idle');
          }
        },
        onEnded: code => { reveal(); failedHandoff(); setPhase({ kind: 'ended', code }); },
        onLost: () => {
          reveal(); failedHandoff(); setPhase({ kind: 'interrupted' });
          void whenBack(controller.signal).then(() => { if (!stopped) setPhase({ kind: 'lost' }); });
        },
      });
      activeScreen.current = screen;
    }, error => { reveal(); if (!stopped) setPhase({ kind: 'failed', reason: error instanceof BackendError ? error.reason : '' }); });
    return () => { stopped = true; controller.abort(); clearTimeout(waiting); activeScreen.current = undefined; screen?.stop(); };
  }, [started, attempt, activeScreen, setGrid]);

  const take = async () => {
    if (!canLaunch || !outside || !item.session || transferring.current) return;
    const request = transferring.current = { chat: current, fromOrca: item.state === 'orca' };
    setHandoff('requesting');
    try {
      await ask({ op: 'take', chat: current, session: item.session }, AbortSignal.timeout(60_000));
      if (request === transferring.current) setHandoff('accepted');
    } catch (error) {
      if (request !== transferring.current) return;
      transferring.current = undefined;
      setHandoff('failed');
      const reason = error instanceof BackendError ? error.reason : 'handoff';
      setPhase({ kind: 'failed', reason: ['folder', 'chat', 'environment'].includes(reason) ? reason : 'handoff' });
      const messages: Record<string, string> = {
        folder: t('找不到项目文件夹'), chat: t('找不到这个聊天'), environment: t('读不到终端的环境'),
        check: t('启动检查未通过，请核对隔离设置和程序版本'), 'sign-in': t('先登录 Claude'),
        'still-in-use': t('会话状态已改变，请核对后再接回'), offline: t('无法连接，请核对原端会话和代理状态'),
      };
      toast.error(messages[reason] ?? t('未能确认接回结果'));
    }
  };
  const reopen = () => {
    if (disconnected || (!canLaunch && !item.session)) return;
    setHandoff('idle'); setAttempt(n => n + 1);
  };
  const halted = (!started || phase.kind === 'ended' || phase.kind === 'lost' || phase.kind === 'failed') && !outside && blocked;
  const toggleRail = <button type="button" ref={railToggle} className="islet-chat-icon" aria-label={rail ? t('收起会话列表') : t('显示会话列表')}
    aria-expanded={rail} aria-controls={rail ? 'islet-sessions' : undefined} onClick={() => {
      panels.toggle(0);
      // 开关在侧栏和标题栏之间移动，保证键盘焦点跟着开关走。
      requestAnimationFrame(() => railToggle.current?.focus({ preventScroll: true }));
    }}><PanelLeft size={17} strokeWidth={1.75} aria-hidden /></button>;
  return <section className="nfc-file-workspace islet-claude" aria-label={t('Claude 会话')}>
    <div className="islet-chat-layout" ref={panels.layout} style={panels.style} data-drag={panels.dragging}>
      {rail && <Rail items={items} current={current} toggle={toggleRail} />}
      <section className="nfc-file-workspace-center" id="islet-console">
        {phase.kind === 'live' && !outside && panels.handle(0)}
        {phase.kind === 'live' && !outside && panels.handle(1)}
        <header className="nfc-file-workspace-toolbar">
          {!rail && toggleRail}
          {item.project && <span className="islet-chat-project"><span title={item.project}>{item.project}</span><ConsoleIcon name="chevron-right" size={14} /></span>}
          <h2 title={item.title}>{item.title}</h2>
          <SessionBadge state={item.state} />
          <span className="islet-chat-separator" aria-hidden="true" />
          {!outside && <ReminderMenu key={current} chat={current} />}
          <button type="button" className="islet-chat-icon" ref={detailToggle} aria-label={t('会话详情')} aria-expanded={detail}
            aria-controls={detail ? 'islet-details' : undefined} onClick={() => panels.toggle(1)}><ConsoleIcon name="panel-right" size={17} /></button>
        </header>
        {disconnected && phase.kind !== 'interrupted' && <Notice icon="info" title={t('后台连接中断，正在重新连接…')} />}
        {!disconnected && state.online && state.proxyUsable === false && <Notice icon="wifi-off" title={t('代理测试失败')} action={<PortTest />} />}
        {!disconnected && !state.online && <Notice icon="wifi-off" title={t('端口 {port} 断开，Claude 暂时连不上', { port: state.config.proxy.port })} action={<PortTest />}>{t('正在执行的命令继续。端口恢复后可以接着用。')}</Notice>}
        {outside && <Notice icon={item.state === 'terminal' ? 'terminal' : 'link'} title={item.state === 'orca' ? t('这个会话正在 Orca 里使用') : t('这个会话正在终端里使用')}
          action={<ConsoleButton size="sm" variant="primary" loading={taking} disabled={!canLaunch || !item.session} onClick={take}>{t('在这里接着用')}</ConsoleButton>}>
          {blocked ? t('请先确认登录和隔离状态，原端会话不受影响。') : item.state === 'orca' ? t('同一时间只能在一处使用，接回后 Orca 那边会断开。') : t('同一时间只能在一处使用，接回后终端里的会退出。')}</Notice>}
        {!outside && <PhaseNotice phase={phase} reopen={reopen} disabled={disconnected || (!canLaunch && !item.session)} />}
        {halted ? <div className="islet-terminal">{blocked}</div>
          : outside ? <div className="islet-terminal" aria-label={t('终端')}><p className="dim">{t('接回后显示完整内容。')}</p></div>
            : <div className="islet-terminal is-live" aria-label={t('终端')} aria-description={t('终端内容由 Claude Code 显示')} data-phase={phase.kind}>
              <div ref={place} />
              <section className="islet-mist" aria-label={t('正在恢复终端')} aria-hidden={!mist} data-visible={mist || undefined}>
                {[42, 24, 72, 60, 38, 82, 58, 70].map((width, i) => <i key={i} style={{ width: width + '%' }} />)}
              </section>
            </div>}
        <footer className="islet-chat-foot">
          <span><ConsoleIcon name="shield-check" size={14} />{modeName(item.mode)}</span>
          <span><Monitor size={14} strokeWidth={1.75} aria-hidden />{t('命令在 Mac 上执行')}</span>
          {phase.kind === 'live' && !outside ? <ColumnMenu panels={panels} /> : <span>{t('终端内容由 Claude Code 显示')}</span>}
        </footer>
      </section>
      {detail && <Inspector item={item} onClose={() => { panels.toggle(1); detailToggle.current?.focus(); }} />}
    </div>
    <CloseQuestion item={item} />
  </section>;
}
