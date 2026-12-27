import React from 'react';
import type { PermissionMode } from '../backend/protocol';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { ConsoleConfirmDialog } from '../nfc/components/ui/ConsoleConfirmDialog';
import { Path, Select } from '../parts';
import { SignInButton } from '../session';
import { accountLabel, authorized } from '../status';
import { useIslet } from '../store';
import { t } from '../text';
import { SettingsGroup, SettingsPanel, SettingsRow, SettingsStatus } from './Panels';

export const permissionModes = (): Record<PermissionMode, string> =>
  ({ default: t('每次询问'), acceptEdits: t('自动接受编辑'), plan: t('只做计划'), bypassPermissions: t('完全访问') });

const limits: PermissionMode[] = ['plan', 'default', 'acceptEdits', 'bypassPermissions'];
export const stricterMode = (current: PermissionMode, next: PermissionMode) =>
  limits.indexOf(current) < limits.indexOf(next) ? current : next;

/** 完全访问会跳过文件和命令审批。设置页和草稿页在写入前都要确认。 */
export function usePermissionChoice(current: PermissionMode, apply: (value: PermissionMode) => void, defaults = false) {
  const [confirming, setConfirming] = React.useState(false);
  const choose = (next: PermissionMode) => {
    if (next === 'bypassPermissions' && next !== current) setConfirming(true);
    else apply(next);
  };
  const dialog = <ConsoleConfirmDialog open={confirming} onOpenChange={setConfirming}
    className="islet-dialog" title={defaults ? t('新会话默认完全访问？') : t('允许本次会话完全访问？')}
    description={<p>{t('Claude 可以直接编辑文件和执行命令，可能不会逐次询问。')}</p>}
    confirmText={t('允许完全访问')} onConfirm={() => { apply('bypassPermissions'); setConfirming(false); }} />;
  return { choose, dialog, confirming };
}

export function Claude() {
  const { state, change, run, toast } = useIslet();
  const [leaving, setLeaving] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const { config } = state;
  const signedIn = authorized(state);
  const permission = usePermissionChoice(config.permissionMode, permissionMode => change({ permissionMode }), true);
  const signOut = async () => {
    setBusy(true);
    const done = await run({ op: 'signOut' }, t('没有退出，请再试一次'));
    setBusy(false); setLeaving(false);
    if (done) toast.info(t('已退出 Islet 里的 Claude 登录'));
  };
  return <SettingsPanel title="Claude" description={t('登录和设备标识单独保存，其余内容和 Mac 上的 Claude 共用。')}>
    <div className="nfc-settings-groups">
      <SettingsGroup title={t('单独一份')}>
        <SettingsRow label={t('登录')} description={t('保存在系统钥匙串，和 Mac 上的 Claude 分开')}>
          <SettingsStatus tone={signedIn ? 'success' : 'warning'}>{accountLabel(state)}</SettingsStatus>
          {!signedIn && <SignInButton />}
          {(signedIn || state.authState === 'expired' || state.authState === 'unverified') && <ConsoleButton size="sm" onClick={() => setLeaving(true)}>{t('退出登录')}</ConsoleButton>}</SettingsRow>
        <SettingsRow label={t('设备标识和偏好')} description={t('首次使用时重新生成')}><Path>~/.islet/claude</Path></SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('和 Mac 共用，两边改动同步可见')}>
        <SettingsRow label={t('项目文件')}><SettingsStatus>{t('原来的文件夹')}</SettingsStatus></SettingsRow>
        <SettingsRow label={t('技能')}><Path>~/.claude/skills</Path></SettingsRow>
        <SettingsRow label={t('全局说明')}><Path>~/.claude/CLAUDE.md</Path></SettingsRow>
        <SettingsRow label={t('记忆和聊天记录')}><Path>~/.claude/projects</Path></SettingsRow>
        <SettingsRow label={t('hooks 和状态栏')} description={t('启动时读取，不写回。其中的代理和密钥设置不生效')}><Path>~/.claude/settings.json</Path></SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('会话')}>
        <SettingsRow label={t('新会话的权限')} description={t('每个会话也可以单独选')}>
          <Select label={t('新会话的权限')} value={config.permissionMode} options={permissionModes()} onChange={permission.choose} /></SettingsRow>
        <SettingsRow label={t('关闭正在运行的会话时')}>
          <Select label={t('关闭正在运行的会话时')} value={config.onClose} options={{ ask: t('每次询问'), keep: t('放到后台'), end: t('结束会话') }} onChange={onClose => change({ onClose })} /></SettingsRow>
      </SettingsGroup>
    </div>
    {permission.dialog}
    <ConsoleConfirmDialog open={leaving} onOpenChange={setLeaving} className="islet-dialog" title={t('退出 Claude 登录？')}
      description={<p>{t('Islet、终端和 Orca 里用 islet-claude 的会话都需要重新登录。Mac 上原来的 Claude 登录不受影响。')}</p>}
      confirmText={t('退出登录')} busy={busy} onConfirm={signOut} />
  </SettingsPanel>;
}
