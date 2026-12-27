import React from 'react';
import type { Config } from '../backend/protocol';
import { ago } from '../format';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { ConsoleIcon } from '../nfc/components/ui/ConsoleIcon';
import { ConsoleSheet } from '../nfc/components/ui/ConsoleSheet';
import { replaceRoute } from '../navigate';
import { CheckList, Notice, Toggle } from '../parts';
import { useIslet, useNow } from '../store';
import { t } from '../text';
import { SettingsGroup, SettingsPanel, SettingsRow, SettingsStatus } from './Panels';

const Hidden = () => <SettingsStatus tone="success">{t('始终隐藏')}</SettingsStatus>;

/** `open` 表示直接打开检查结果，`recheck` 表示同时重新检查，例如从右上角的环境浮层进来。 */
export function Isolation({ open, recheck }: { open: boolean; recheck: boolean }) {
  const { state, change, checking, check, isolation } = useIslet();
  const [sheet, setSheet] = React.useState(open);
  const now = useNow();
  React.useEffect(() => {
    if (recheck) void check();
    // 地址改回这一页，刷新时不会又打开，下次从浮层进来时也能重新打开。
    if (open) replaceRoute('settings/isolation');
  }, [open, recheck, check]);
  const { config, checkedAt, macTimezone } = state;
  const failed = isolation === 'failed';
  const incomplete = isolation === 'error';
  const hide = (key: keyof Config['hide'], label: string) =>
    <Toggle label={label} checked={config.hide[key]} onChange={next => change({ hide: { [key]: next } })} />;
  return <SettingsPanel title={t('隔离与隐私')} description={t('能单独一份的单独保存，能隐藏的隐藏。读不到时显示为空，不编造假信息。')}
    action={<div className="islet-actions"><SettingsStatus tone={failed ? 'danger' : incomplete ? 'warning' : checking ? 'neutral' : 'success'}>
      {incomplete ? t('检查未完成') : failed ? t('检查未通过') : checking ? t('正在检查') : t('检查通过 · {time}', { time: ago(checkedAt, now, macTimezone) })}</SettingsStatus>
      <ConsoleButton size="sm" onClick={() => setSheet(true)}>{t('查看检查')}</ConsoleButton></div>}>
    <div className="nfc-settings-groups">
      {incomplete && <Notice icon="shield-check" title={t('检查没有完成，请再试一次')} action={!sheet && <ConsoleButton size="sm" onClick={check}>{t('重新检查')}</ConsoleButton>} />}
      {failed && <Notice icon="shield-check" title={t('限制没有生效，Claude 不会启动')} action={<ConsoleButton size="sm" onClick={check}>{t('重新检查')}</ConsoleButton>}>{t('网页不受影响。')}</Notice>}
      <SettingsGroup title={t('对 Claude 隐藏')}>
        <SettingsRow label={t('主机名、型号、芯片')} description={t('Claude Code 会读取这些系统信息')}><Hidden /></SettingsRow>
        <SettingsRow label={t('序列号、硬件编号、网卡')}><Hidden /></SettingsRow>
        <SettingsRow label={t('Mac 的环境变量')} description={t('只传运行必需的几项，命令仍能用到全部')}><Hidden /></SettingsRow>
        <SettingsRow label={t('系统版本')} description={t('每次对话都会发送，隐藏后只剩 Darwin')}>{hide('osVersion', t('隐藏系统版本'))}</SettingsRow>
        <SettingsRow label={t('Git 用户名')} description={t('每次对话都会发送。隐藏后，提交代码仍用原来的名字')}>{hide('gitUser', t('隐藏 Git 用户名'))}</SettingsRow>
        <SettingsRow label={t('不发送使用统计和错误报告')} description={t('里面有内存大小、终端、包管理器等。部分远程功能可能不可用')}>{hide('telemetry', t('不发送使用统计和错误报告'))}</SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('对网页隐藏')}>
        <SettingsRow label={t('显卡型号')} description={t('只给通用名称，个别 3D 网页可能受影响')}>{hide('gpu', t('隐藏显卡型号'))}</SettingsRow>
        <SettingsRow label={t('本机局域网 IP')}><Hidden /></SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('Claude 执行的命令')}>
        <SettingsRow label={t('对命令也隐藏设备信息')} description={t('默认关闭。开启后，Xcode 等工具可能出错')}>
          <Toggle label={t('对命令也隐藏设备信息')} checked={config.commands.hideDevice} onChange={hideDevice => change({ commands: { hideDevice } })} /></SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('隐藏不了')}>
        <SettingsRow label={t('登录的账号')} description={t('同一个账号登录，Anthropic 知道是同一个人')}>{null}</SettingsRow>
        <SettingsRow label={t('Mac 电脑、Apple 芯片架构')} description={t('请求里会写明 MacOS 和 arm64')}>{null}</SettingsRow>
        <SettingsRow label={t('用户名')} description={t('项目路径里就有')}>{null}</SettingsRow>
        <SettingsRow label={t('命令的输出')} description={t('Claude 能看到输出，里面可能有真实时区、主机名和 IP')}>{null}</SettingsRow>
      </SettingsGroup>
    </div>
    <div className="nfc-settings-panel-footer"><span className="nfc-settings-footer-message"><ConsoleIcon name="info" size={15} />{t('网页可立即读取新设置，刷新页面可查看变化。Claude 会话需重新打开。')}</span></div>
    <ConsoleSheet open={sheet} onClose={() => setSheet(false)} title={t('隔离检查')} description={t('每次启动 Claude 前都会自动检查')}
      footer={<div className="islet-actions"><ConsoleButton onClick={() => setSheet(false)}>{t('关闭')}</ConsoleButton>
        <ConsoleButton variant="primary" loading={checking} onClick={check}>{t('重新检查')}</ConsoleButton></div>}>
      {incomplete && <Notice icon="shield-check" title={t('检查没有完成，请再试一次')} />}
      {failed && <Notice icon="shield-check" title={t('限制没有生效，Claude 不会启动')}>{t('常见原因是 macOS 大版本更新。请先更新 Islet，再重新检查。')}</Notice>}
      <CheckList />
    </ConsoleSheet>
  </SettingsPanel>;
}
