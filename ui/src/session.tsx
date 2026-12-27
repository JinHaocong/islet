import React from 'react';
import { ask, BackendError, signIn } from './backend/connection';
import type { Versions } from './backend/protocol';
import { type ChatState } from './chats';
import { ConsoleButton } from './nfc/components/ui/ConsoleButton';
import { ConsoleIcon } from './nfc/components/ui/ConsoleIcon';
import { StatusBadge } from './nfc/components/ui/StatusBadge';
import { openPage } from './navigate';
import { accountLabel, authorized } from './status';
import { useIslet } from './store';
import { t } from './text';

export function SessionBadge({ state }: { state: ChatState }) {
  const badges: Record<ChatState, { status: string; label: string }> = {
    waiting: { status: 'blocked', label: t('等你确认') }, running: { status: 'running', label: t('运行中') },
    done: { status: 'completed', label: t('已完成') }, denied: { status: 'cancelled', label: t('等你回复') },
    orca: { status: 'frozen', label: t('Orca 使用中') }, terminal: { status: 'frozen', label: t('终端使用中') }, idle: { status: 'cancelled', label: t('可以继续') },
  };
  return <StatusBadge {...badges[state]} />;
}

/** 会话列表里的圆点，只在等你确认和运行中时显示。 */
export const SessionDot = ({ state }: { state: 'waiting' | 'running' }) =>
  <i className="islet-tab-dot" data-state={state} title={state === 'waiting' ? t('等你确认') : t('运行中')} />;

/** 先核实本地程序，再由点按直接打开空白页。安装后切回本页会重新核实。 */
export function SignInButton() {
  const { state, toast, disconnected } = useIslet();
  const [versions, setVersions] = React.useState<Versions | 'error'>();
  const [busy, setBusy] = React.useState(false);
  const [attempt, retry] = React.useState(0);
  React.useEffect(() => {
    if (disconnected) return;
    let controller: AbortController | undefined;
    const read = () => {
      controller?.abort();
      const { signal } = controller = new AbortController();
      void ask({ op: 'claudeVersions' }, AbortSignal.any([signal, AbortSignal.timeout(10_000)])).then(reply => {
        if (!signal.aborted) setVersions(reply.versions ?? 'error');
      }, () => { if (!signal.aborted) setVersions('error'); });
    };
    read();
    window.addEventListener('focus', read);
    return () => { controller?.abort(); window.removeEventListener('focus', read); };
  }, [attempt, disconnected]);
  const login = async () => {
    if (busy || disconnected) return;
    const tab = window.open('about:blank', '_blank');
    if (!tab) return toast.error(t('无法打开登录标签页，请重试'));
    setBusy(true);
    try {
      await signIn(url => { if (!tab.closed) { tab.opener = null; tab.location.href = url; } });
      toast.success(t('已登录，只用于 Islet'));
    } catch (error) {
      if (!(error instanceof BackendError)) throw error;
      retry(n => n + 1);
      toast.error(state.online ? t('登录没有完成，请再试一次') : t('端口 {port} 连不上，请检查代理软件', { port: state.config.proxy.port }));
    } finally { tab.close(); setBusy(false); }
  };
  if (disconnected) return <span role="status">{t('后台连接中断，正在重新连接…')}</span>;
  if (versions === 'error') return <ConsoleButton size="sm" onClick={() => { setVersions(undefined); retry(n => n + 1); }}>{t('重试检查 Claude Code')}</ConsoleButton>;
  if (versions && (versions.broken || !versions.current)) return <ConsoleButton variant="primary" size="sm" onClick={() => openPage('settings/update')}>
    {versions.broken ? t('修复 Claude Code') : t('安装 Claude Code')}</ConsoleButton>;
  return <ConsoleButton size="sm" variant="primary" loading={busy} disabled={!versions} onClick={login}>{versions ? t('登录') : t('正在检查')}</ConsoleButton>;
}

/** 不能使用 Claude 时，说明原因并给出下一步。可以使用时返回空。 */
export function useBlocked(): React.ReactNode {
  const { state, isolation, check, checking, toast, disconnected } = useIslet();
  if (!disconnected && (isolation === 'failed' || isolation === 'error')) {
    return <div className="islet-halt"><span className="nfc-v2-dialog-icon is-danger"><ConsoleIcon name="shield-check" size={20} /></span>
      <h1>{isolation === 'error' ? t('检查没有完成，请再试一次') : t('隔离没有生效，Claude 没有启动')}</h1><p>{t('检查通过前不能新建会话，避免直接用 Mac 的网络和设备信息。网页不受影响。')}</p>
      <div className="islet-actions"><ConsoleButton onClick={() => openPage('settings/isolation/check')}>{t('查看原因')}</ConsoleButton>
        <ConsoleButton variant="primary" loading={checking} onClick={() => { toast.info(t('正在重新检查')); void check(); }}>{t('重新检查')}</ConsoleButton></div></div>;
  }
  if (!authorized(state)) {
    return <div className="islet-halt"><h1>{state.authState === 'signedOut' ? t('先登录 Claude') : accountLabel(state)}</h1><p>{t('登录只用于 Islet。技能、说明、记忆和聊天记录沿用 Mac 上的。')}</p>
      <div className="islet-actions"><SignInButton /></div></div>;
  }
  return null;
}
