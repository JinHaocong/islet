import { CopyButton, LaunchTest, Path } from '../parts';
import { useIslet } from '../store';
import { t } from '../text';
import { SettingsGroup, SettingsPanel, SettingsRow, SettingsStatus } from './Panels';
import { SessionRows } from './Sessions';

export function Orca() {
  const { state } = useIslet();
  return <SettingsPanel title="Orca" description={t('换成这条命令后，Orca 也用这里的网络、隐藏设置和登录。')}>
    <div className="nfc-settings-groups">
      <SettingsGroup title={t('在 Orca 里设置')}>
        <SettingsRow label="Command" description={t('在 Orca 的 Claude 设置里替换原来的命令')}><Path>{state.launcher}</Path><CopyButton primary text={state.launcher} /></SettingsRow>
        <SettingsRow label="Arguments" description={t('参数会原样传给 Claude Code')}><SettingsStatus>{t('不用改')}</SettingsStatus></SettingsRow>
        <LaunchTest />
      </SettingsGroup>
      <SettingsGroup title={t('会话')}>
        <SessionRows place="orca" empty={t('Orca 里没有正在使用的会话')} />
        <SettingsRow label={t('Orca 原有的聊天')} description={t('聊天记录是同一份，换命令后可以接着聊')}><SettingsStatus>{t('沿用')}</SettingsStatus></SettingsRow>
      </SettingsGroup>
    </div></SettingsPanel>;
}
