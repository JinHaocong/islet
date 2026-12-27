import { CircleCheck, RefreshCw, WifiOff } from 'lucide-react';
import React from 'react';
import { ask } from '../backend/connection';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { ConsoleIcon } from '../nfc/components/ui/ConsoleIcon';
import { PortInput, usePortDraft } from '../parts';
import { proxyLabel, proxyTime } from '../status';
import { useIslet, useNow } from '../store';
import { t } from '../text';
import { SettingsGroup, SettingsPanel, SettingsRow, SettingsStatus } from './Panels';

type Probe = { status: 'idle' | 'stopped' | 'edited' } | { status: 'running'; start: number }
  | { status: 'success' | 'failure'; duration: number; after: number; at?: number };

function Elapsed({ start }: { start: number }) {
  const [seconds, setSeconds] = React.useState(0);
  React.useEffect(() => {
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 250);
    return () => clearInterval(timer);
  }, [start]);
  return <time aria-hidden="true">{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</time>;
}

/** 每次测试绑定到提交的协议和端口。输入改动、离开分区或主动取消时关闭这次请求。 */
function useProbe(field: ReturnType<typeof usePortDraft>) {
  const { state: { online, proxyTestedAt, proxyUsable } } = useIslet();
  const [probe, setProbe] = React.useState<Probe>({ status: 'idle' });
  const current = React.useRef<AbortController>();
  const stop = React.useCallback(() => {
    current.current?.abort();
    current.current = undefined;
  }, []);
  const cancel = React.useCallback(() => {
    stop(); setProbe({ status: 'stopped' });
  }, [stop]);
  const { draft, protocol } = field;
  const previous = React.useRef({ draft, protocol });
  React.useLayoutEffect(() => {
    if (previous.current.draft !== draft || previous.current.protocol !== protocol) {
      previous.current = { draft, protocol };
      setProbe({ status: 'edited' });
    }
    return stop;
  }, [draft, protocol, stop]);
  React.useLayoutEffect(() => {
    // 保存本次耗时到对应的后台快照；另一个标签页重测后，不再用旧结果盖住新状态。
    if (probe.status !== 'success' && probe.status !== 'failure') return;
    const usable = probe.status === 'success';
    if ((!online && usable) || (probe.at && probe.at !== proxyTestedAt)) {
      setProbe({ status: 'idle' });
    } else if (!probe.at && proxyTestedAt && proxyTestedAt > probe.after) {
      setProbe(proxyUsable === usable ? { ...probe, at: proxyTestedAt } : { status: 'idle' });
    }
  }, [probe, online, proxyTestedAt, proxyUsable]);
  const running = probe.status === 'running';
  React.useEffect(() => {
    if (!running) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.isComposing) cancel(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [running, cancel]);
  const run = async () => {
    if (!field.valid || current.current) return;
    const controller = current.current = new AbortController();
    const { signal } = controller;
    const start = performance.now();
    setProbe({ status: 'running', start });
    try {
      const saved = await field.save();
      if (signal.aborted) return;
      if (!saved) return setProbe({ status: 'edited' });
      const result = await ask({ op: 'testProxy' }, signal).then(reply => reply.usable, () => false);
      if (!signal.aborted) setProbe({ status: result ? 'success' : 'failure', duration: performance.now() - start, after: proxyTestedAt ?? 0 });
    } finally { if (current.current === controller) current.current = undefined; }
  };
  return { probe, running, cancel, run };
}

export function Network({ locate }: { locate: boolean }) {
  const { state } = useIslet();
  const now = useNow();
  const field = usePortDraft();
  const { probe, running, cancel, run } = useProbe(field);
  const port = field.draft, protocol = field.protocol.toUpperCase();
  const waiting = !field.saved;
  const message = () => {
    if (running) return t('正在检查 {protocol} · {port}', { protocol, port });
    if (probe.status === 'stopped') return t('测试已停止，可以重新开始。');
    if (probe.status === 'success' || probe.status === 'failure') {
      const result = probe.status === 'success' ? t('端口 {port} 可以使用', { port }) : t('端口 {port} 连不上，请检查代理软件', { port });
      return `${protocol} · ${result} · ${Math.round(probe.duration)} ms${probe.at ? ' · ' + proxyTime(state, now) : ''}`;
    }
    if (waiting) return field.valid ? t('按回车保存并测试') : t('请先修正端口');
    return state.online ? proxyTime(state, now) || t('端口有监听，代理未测试') : t('网页和 Claude 已停止上网');
  };
  const status = () => {
    if (probe.status === 'running') return <><RefreshCw size={14} />{t('测试中')}<Elapsed start={probe.start} /></>;
    if (probe.status === 'success') return <><CircleCheck size={15} />{t('已连接')}</>;
    if (probe.status === 'failure') return <><WifiOff size={15} />{t('连不上')}</>;
    if (probe.status === 'stopped') return t('已停止');
    if (waiting) return t('未保存');
    if (!state.online) return <SettingsStatus tone="danger">{t('连不上')}</SettingsStatus>;
    if (state.proxyUsable == null || !state.proxyTestedAt) return <SettingsStatus>{t('未测试')}</SettingsStatus>;
    return <SettingsStatus tone={state.proxyUsable ? 'success' : 'danger'}>{proxyLabel(state)}</SettingsStatus>;
  };
  return <SettingsPanel title={t('网络')} description={t('网页和 Claude 只通过这个端口上网。')}>
    <div className="nfc-settings-groups">
      <SettingsGroup title={t('上网端口')}>
        <SettingsRow label={t('地址和端口')} description={t('代理软件在这台 Mac 上的端口')}>
          <PortInput field={field} locate={locate} onEnter={run} />
        </SettingsRow>
        <SettingsRow label={t('连接状态')} description={message()}>
          <span className="islet-probe" data-state={probe.status} role="status">{status()}</span>
          <ConsoleButton className="islet-test-button" size="sm" variant={running ? 'secondary' : 'primary'} disabled={!field.valid}
            onClick={running ? cancel : run}>{running ? t('停止测试') : state.online || waiting ? t('测试连接') : t('重试')}</ConsoleButton>
        </SettingsRow>
        <SettingsRow label={t('端口断开时')} description={t('不会改用 Mac 的网络，这一项不能关闭')}>
          <ConsoleIcon name="lock" size={15} /><SettingsStatus>{t('停止上网')}</SettingsStatus></SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('不经过这个端口')}>
        <SettingsRow label={t('本机服务')} description={t('localhost 页面、Orca 和本机 MCP')}><SettingsStatus>{t('直接连接')}</SettingsStatus></SettingsRow>
        <SettingsRow label={t('Claude 执行的命令')} description={t('例如 git push、pnpm install')}><SettingsStatus>{t('使用 Mac 的网络')}</SettingsStatus></SettingsRow>
      </SettingsGroup>
    </div></SettingsPanel>;
}
