import type { Session } from '../backend/protocol';
import { ago, folderName } from '../format';
import { openPage } from '../navigate';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { SettingsRow } from '../nfc/components/settings/SettingsRows';
import { useIslet, useNow } from '../store';
import { t } from '../text';

/** 正在某处使用的会话，没有时显示 `empty`。 */
export function SessionRows({ place, empty }: { place: Session['place']['kind']; empty: string }) {
  const { state } = useIslet();
  const now = useNow();
  const sessions = state.sessions.filter(item => item.place.kind === place);
  if (!sessions.length) return <SettingsRow label={empty}>{null}</SettingsRow>;
  return sessions.map(item => <SettingsRow key={item.session} label={state.chats.find(chat => chat.chat === item.chat)?.title ?? t('新会话')}
    description={`${folderName(item.cwd)} · ${ago(item.started, now, state.macTimezone)}`}>
    <ConsoleButton size="sm" disabled={!item.chat} onClick={() => openPage(`claude/${item.chat}`)}>{t('查看')}</ConsoleButton></SettingsRow>);
}
