import { ArrowLeft, TextCursor } from 'lucide-react';
import React from 'react';
import { ask } from '../backend/connection';
import { browser } from '../browser';
import { replaceRoute } from '../navigate';
import { useIslet } from '../store';
import { t } from '../text';

/** 地址只带会话和消息编号。当前编辑中的文字仅由 NewTab 持有。 */
export function useReusePrompt(claude: boolean, setText: (text: string) => void, setFolder: (folder: string) => void) {
  const { state, toast } = useIslet();
  const [source, setSource] = React.useState(() => {
    const query = new URLSearchParams(location.search);
    if (!claude || !query.has('reuse') || history.state?.isletRequest) return null;
    return { chat: query.get('reuse') ?? '', turn: query.get('turn') ?? '' };
  });
  const [status, setStatus] = React.useState<'reading' | 'failed' | 'ready'>('reading');
  React.useEffect(() => {
    if (!source || status !== 'reading') return;
    const controller = new AbortController();
    void ask({ op: 'reusePrompt', ...source }, controller.signal).then(reply => {
      if (controller.signal.aborted) return;
      setFolder(reply.folder); setText(reply.prompt); setStatus('ready');
    }, () => { if (!controller.signal.aborted) setStatus('failed'); });
    return () => controller.abort();
  }, [source, status, setFolder, setText]);

  const title = state.chats.find(item => item.chat === source?.chat)?.title;
  const back = async () => {
    if (!await browser.showPage('newtab/return-draft', false)) toast.info(t('原标签页已关闭或已离开编辑页'));
  };
  const banner = source && <aside className="islet-reuse" role="status">
    <TextCursor size={15} />
    {status === 'ready' ? <><span>{title ? t('已取回「{title}」的提问', { title }) : t('已取回提问')}</span>
      <small>{t('未发送')}</small><button type="button" onClick={back}><ArrowLeft size={14} />{t('返回原稿')}</button></>
      : status === 'reading' ? <span>{t('正在读取本地记录…')}</span>
      : <><span>{t('无法取回这条提问，请重新速览')}</span><button type="button" onClick={() => setStatus('reading')}>{t('重试')}</button>
        <button type="button" onClick={() => { setSource(null); replaceRoute('newtab/claude'); }}>{t('从空白开始')}</button></>}
  </aside>;
  return { active: !!source, locked: !!source && status !== 'ready', banner };
}
