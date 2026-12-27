import React from 'react';
import { browser } from '../browser';
import { isActive, type ChatItem } from '../chats';
import { ConsoleButton } from '../nfc/components/ui/ConsoleButton';
import { ConsoleConfirmDialog } from '../nfc/components/ui/ConsoleConfirmDialog';
import { ConsoleIcon } from '../nfc/components/ui/ConsoleIcon';
import { useIslet } from '../store';
import { t } from '../text';

/** 关闭运行中的会话时先问一下，设置里可以改成固定的选择。Orca 和终端里的会话不受影响。 */
export function CloseQuestion({ item }: { item: ChatItem }) {
  const { state, run } = useIslet();
  const [open, setOpen] = React.useState(false);
  const [ending, setEnding] = React.useState(false);
  const { onClose } = state.config;
  const active = isActive(item.state);
  const end = React.useCallback(async () => {
    setEnding(true);
    const done = await run({ op: 'endChat', chat: item.chat }, t('没有结束，请再试一次'));
    setEnding(false);
    if (done) { setOpen(false); browser.closeTab(false); }
  }, [run, item.chat]);
  React.useEffect(() => {
    if (!active) return;
    browser.askBeforeClosing(() => {
      if (onClose === 'keep') browser.closeTab(true);
      else if (onClose === 'end') void end();
      else setOpen(true);
    });
    return () => browser.askBeforeClosing(null);
  }, [active, onClose, end]);
  return <ConsoleConfirmDialog open={open} onOpenChange={setOpen} danger={false} className="islet-dialog" icon={<ConsoleIcon name="terminal" size={20} />}
    title={t('这个会话还没有结束')}
    description={<p>{t(item.state === 'waiting' ? '“{title}”在等你确认一条命令。放到后台后，可以从会话列表重新打开。' : '“{title}”正在执行命令。放到后台后，可以从会话列表重新打开。', { title: item.title })}</p>}
    secondaryAction={<ConsoleButton loading={ending} onClick={end}>{t('结束会话')}</ConsoleButton>}
    confirmText={t('放到后台')} onConfirm={() => { setOpen(false); browser.closeTab(true); }} />;
}
