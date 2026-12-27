import React from 'react';
import { ask, BackendError } from '../backend/connection';
import type { BrowserVersions, Versions } from '../backend/protocol';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { ConsoleConfirmDialog } from '../nfc/components/ui/ConsoleConfirmDialog';
import { ConsoleSheet } from '../nfc/components/ui/ConsoleSheet';
import { CopyButton, Path } from '../parts';
import { useIslet } from '../store';
import { t } from '../text';
import { SettingsGroup, SettingsPanel, SettingsRow, SettingsStatus } from './Panels';

const installProblems = (): Record<string, string> => ({
  download: t('没有下载成功，请检查端口后再试'), checksum: t('下载的文件不完整，请再试一次'),
  signature: t('签名不对，不是官方程序，没有启用'), check: t('新版本没有通过隔离检查，没有启用'),
  'not-installed': t('找不到上一版，当前版本未改变'),
});
const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/** 安装和退回共用后台的签名校验，当前会话不切换程序。 */
function ClaudeVersion() {
  const { toast } = useIslet();
  const [versions, setVersions] = React.useState<Versions | null>(null);
  const [latest, setLatest] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const read = () => {
    setFailed(false);
    void ask({ op: 'claudeVersions' }, AbortSignal.timeout(10_000)).then(reply => setVersions(reply.versions), () => setFailed(true));
  };
  React.useEffect(read, []);
  if (!versions) return <SettingsRow label="Claude Code">
    {failed ? <ConsoleButton size="sm" onClick={read}>{t('重试检查 Claude Code')}</ConsoleButton> : <SettingsStatus>{t('正在检查')}</SettingsStatus>}
  </SettingsRow>;
  const { current, previous, broken } = versions;
  const available = latest && (!current || newer(latest, current)) ? latest : null;
  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    await action().catch((error: unknown) => {
      if (!(error instanceof BackendError)) throw error;
      toast.error(installProblems()[error.reason] ?? t('没有完成，请再试一次'));
    }).finally(() => setBusy(false));
  };
  const activate = async (version?: string) => {
    const { versions: next } = await ask(version ? { op: 'installClaude', version } : { op: 'rollBackClaude' });
    setVersions(next); setConfirm(false);
    if (next.broken || !next.current) return toast.error(t('Claude Code 未通过安装核验，请重试'));
    if (next.current) toast.success(t('Claude Code {version} 已启用，重新打开会话后生效', { version: next.current }));
  };
  const look = async () => {
    const { version } = await ask({ op: 'latestClaude' });
    setLatest(version);
    if (!current) return activate(version);
    if (!newer(version, current)) toast.success(t('已经是最新版本'));
  };
  return <>
    <SettingsRow label="Claude Code" description={t('固定版本，不自动更新。新版本通过隔离检查后才启用')}>
      <SettingsStatus tone={broken || !current ? 'warning' : 'neutral'}>{broken ? t('安装损坏') : current ?? t('未安装')}</SettingsStatus>
      <ConsoleButton size="sm" loading={busy} onClick={() => attempt(broken && current ? () => activate(current) : available ? () => activate(available) : look)}>
        {broken ? t('重新安装') : !current ? t('安装') : available ? t('更新到 {version}', { version: available }) : t('检查新版本')}</ConsoleButton></SettingsRow>
    {previous && previous !== current && <SettingsRow label={t('上一版 Claude Code')}>
      <SettingsStatus>{previous}</SettingsStatus>
      <ConsoleButton size="sm" disabled={busy} onClick={() => setConfirm(true)}>{t('切换版本')}</ConsoleButton>
      <ConsoleConfirmDialog open={confirm} onOpenChange={setConfirm} busy={busy} danger={false} className="islet-dialog"
        title={t('切换到 Claude Code {version}？', { version: previous })} description={<p>{t('重新打开会话后使用这个版本，聊天记录保留。')}</p>}
        confirmText={t('切换版本')} onConfirm={() => attempt(() => activate())} />
    </SettingsRow>}
  </>;
}

function Step({ text, command }: { text: string; command?: string }) {
  return <li><div><strong>{text}</strong>{command && <Path>{command}</Path>}</div>
    {command && <CopyButton text={command} label={t('复制命令')} />}</li>;
}

/** 只提供经过校验的版本号和本地命令，运行中的应用不能替换自己。 */
function Steps({ rollback, version }: { rollback: boolean; version?: string }) {
  const { state } = useIslet();
  const installed = state.launcher.match(/^(\/[^\r\n]+\.app)\/Contents\/Helpers\/islet-claude$/)?.[1];
  const target = installed ? `'${installed.replaceAll("'", "'\\''")}'` : '/Applications/Islet.app';
  return <ol className="islet-checks islet-update-steps">
    <Step text={t('在 Islet 项目目录操作，先按 docs/update.md 备份浏览器资料。')} />
    {!installed && <Step text={t('以下安装路径为示例，请换成实际的 Islet.app 路径。')} />}
    {!rollback && <>
      <Step text={t('下载独立源码，合并补丁并编译。检查失败时保留原版。')} command={version && `scripts/update.sh build ${version}`} />
      <Step text={t('核对候选应用的签名和文件。')} command={version && `scripts/update.sh check out/update/${version}/Islet.app`} />
    </>}
    <Step text={t('先复制命令，保存工作，结束相关会话并退出 Islet。按文档停止对应的后台服务。')} />
    {rollback ? <Step text={t('与保留的上一版交换，再打开 Islet 核对设置和聊天。')} command={`scripts/rollback.sh ${target}`} />
      : <Step text={t('替换应用后重新打开，上一版留在原安装目录。')} command={version && `scripts/update.sh install out/update/${version}/Islet.app ${target}`} />}
  </ol>;
}

export function Update() {
  const { state } = useIslet();
  const [info, setInfo] = React.useState<BrowserVersions | null>(null);
  const [sheet, setSheet] = React.useState<'update' | 'rollback' | null>(null);
  const [busy, setBusy] = React.useState(false), [failed, setFailed] = React.useState(false);
  const load = React.useCallback(async (check: boolean) => {
    setBusy(true); setFailed(false);
    try { setInfo(await ask({ op: 'browserVersions', check })); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }, []);
  React.useEffect(() => { void load(false); }, [load]);
  const rollback = sheet === 'rollback';
  const behind = failed || busy ? null : info?.behind;
  const version = behind && info?.latest && /^\d+(\.\d+){3}$/.test(info.latest) ? info.latest : undefined;
  const label = behind ? t('落后 {count} 个版本', { count: behind }) : behind === 0 ? t('已经是最新版本') : info?.current;
  return <SettingsPanel title={t('更新')} description={t('浏览器内核要自己合并和编译。长期不更新会有安全风险。')}>
    <div className="nfc-settings-groups"><SettingsGroup title={t('当前版本')}>
      <SettingsRow label="Islet"><SettingsStatus>{state.version}</SettingsStatus></SettingsRow>
      <SettingsRow label={t('浏览器内核')} description={behind ? t('有新版本，需要重新编译') : t('通过指定端口检查 Mac 稳定版')}>
        {label && <SettingsStatus tone={behind ? 'warning' : 'neutral'}>{label}</SettingsStatus>}
        <ConsoleButton size="sm" disabled={busy} onClick={() => setSheet('update')}>{t('查看步骤')}</ConsoleButton>
      </SettingsRow>
      <ClaudeVersion />
    </SettingsGroup>
    <SettingsGroup title={t('更新出问题时')}>
      <SettingsRow label={t('退回上一版')} description={t('保留上一版应用，设置和聊天记录不受影响')}>
        <ConsoleButton size="sm" onClick={() => setSheet('rollback')}>{t('退回步骤')}</ConsoleButton>
      </SettingsRow>
    </SettingsGroup></div>
    <ConsoleSheet open={sheet !== null} onClose={() => setSheet(null)} title={rollback ? t('退回上一版') : t('浏览器内核')}
      description={rollback ? t('只替换应用，不撤销资料格式变更。') : t('检查后显示可用版本和对应命令。')}>
      {!rollback && <div className="islet-update-check">
        <span>{info?.current}{version && ` → ${version}`}</span>
        <ConsoleButton size="sm" loading={busy} onClick={() => load(true)}>{t('检查新版本')}</ConsoleButton>
        <span role="status">{failed ? t('未能检查版本，请确认端口后重试') : behind != null ? label : null}</span>
      </div>}
      <Steps rollback={rollback} version={version} />
    </ConsoleSheet>
  </SettingsPanel>;
}
