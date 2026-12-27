import { fullTime, zoneOf } from '../format';
import { ConsoleIcon } from '../nfc/components/ui/ConsoleIcon';
import { LanguageSelect, Toggle, ZoneSelect } from '../parts';
import { useIslet, useNow } from '../store';
import { t } from '../text';
import { FieldTarget } from './FieldTarget';
import { SettingsGroup, SettingsPanel, SettingsRow, SettingsStatus } from './Panels';

export function Locale({ target }: { target: string | null }) {
  const { state, change } = useIslet();
  const now = useNow();
  return <SettingsPanel title={t('语言和时区')} description={t('只影响 Islet，不改 Mac 的系统设置。')}>
    <div className="nfc-settings-groups">
      <SettingsGroup title={t('网页和 Claude')}>
        <SettingsRow label={t('时区')} description={t('现在是 {time}', { time: fullTime(now, zoneOf(state)) })}><FieldTarget active={target === 'timezone'}><ZoneSelect /></FieldTarget></SettingsRow>
        <SettingsRow label={t('语言')} description={t('网站据此决定显示哪种语言。Claude 仍按你说的语言回复')}><FieldTarget active={target === 'language'}><LanguageSelect /></FieldTarget></SettingsRow>
        <SettingsRow label={t('定位')} description={t('避免网站通过定位得到真实位置')}><SettingsStatus>{t('默认拒绝')}</SettingsStatus></SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('命令')}>
        <SettingsRow label={t('命令也用这里的时区和语言')} description={t('默认关闭。开启后，git 提交时间会显示成这个时区')}>
          <Toggle label={t('命令也用这里的时区和语言')} checked={state.config.commands.useLocale} onChange={useLocale => change({ commands: { useLocale } })} /></SettingsRow>
      </SettingsGroup>
    </div>
    <div className="nfc-settings-panel-footer"><span className="nfc-settings-footer-message"><ConsoleIcon name="info" size={15} />{t('网页可立即读取新设置，刷新页面可查看变化。Claude 会话需重新打开。')}</span></div>
  </SettingsPanel>;
}
