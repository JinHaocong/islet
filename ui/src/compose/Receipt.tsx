import { CircleCheck, Info, WifiOff } from 'lucide-react';
import React from 'react';
import { ask, BackendError } from '../backend/connection';
import type { PermissionMode } from '../backend/protocol';
import { go } from '../navigate';
import { useIslet } from '../store';
import { t } from '../text';
import { payload, type Picture } from './Images';

interface Task { blocked: boolean; folder: string; mode: PermissionMode; prompt: string; images: Picture[]; files: () => string[]; onFileError: () => void }
type Receipt = { kind: 'ready' | 'starting' | 'checking' | 'absent' | 'unknown' } | { kind: 'uncertain'; pending?: boolean }
  | { kind: 'found'; chat: string };

/** 只在本条历史记录留下未确认的编号。刷新能核对，不把任务或截图存到磁盘。 */
function remember(requestId?: string) {
  const entry = { ...history.state };
  if (requestId) entry.isletRequest = requestId;
  else delete entry.isletRequest;
  history.replaceState(entry, '');
}

export function useStart(task: Task) {
  const { state, toast, disconnected } = useIslet();
  const request = React.useRef<string | undefined>(history.state?.isletRequest);
  const [receipt, update] = React.useState<Receipt>(() => request.current ? { kind: 'uncertain' } : { kind: 'ready' });
  const current = React.useRef(false);
  const busy = React.useRef(false);
  const [restored, setRestored] = React.useState(!!request.current);
  React.useLayoutEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);

  function reset() {
    request.current = undefined;
    setRestored(false);
    remember();
    update({ kind: 'ready' });
  }
  async function open(chat: string) {
    if (busy.current || !current.current) return;
    busy.current = true;
    update({ kind: 'found', chat });
    remember();
    try { await go('claude/' + chat); }
    catch {
      if (current.current) remember(request.current);
      toast.error(t('会话没有打开，请再试一次'));
    }
    finally { busy.current = false; }
  }
  async function start() {
    if (task.blocked || busy.current || (receipt.kind !== 'ready' && receipt.kind !== 'absent') || disconnected) return;
    if (!task.folder) return toast.info(t('先选择项目文件夹'));
    const files = task.files();
    if (!state.chatReceipts || (files.length && !state.projectReferences)) return toast.info(t('后台版本过旧，请先结束运行中的会话并重启 Islet。'));
    const requestId = crypto.randomUUID().replaceAll('-', '');
    remember(requestId);
    request.current = requestId;
    busy.current = true;
    update({ kind: 'starting' });
    try {
      const reply = await ask({ op: 'startChat', requestId, folder: task.folder, mode: task.mode,
        prompt: task.prompt.trim(), images: task.images.map(payload), ...(files.length ? { files } : {}) });
      busy.current = false;
      if (reply.type === 'chatOpened' && reply.chat) return void open(reply.chat);
      if (current.current) update({ kind: 'uncertain' });
    } catch (error) {
      busy.current = false;
      if (!current.current) return;
      const reason = error instanceof BackendError ? error.reason : 'unknown';
      if (['offline', 'timeout', 'unknown', 'pending'].includes(reason)) {
        update({ kind: 'uncertain', pending: reason === 'pending' });
        return;
      }
      reset();
      if (files.length && (reason === 'reference' || reason === 'folder')) task.onFileError();
      const problems: Record<string, string> = {
        folder: t('找不到这个文件夹，请重新选择'), environment: t('读不到终端的环境，请确认新开的终端能正常使用'),
        reference: t('项目文件不可用，请移除失效的引用或重新选择。'),
        attachment: t('无法使用这些图片，请检查格式或大小后再试。'), save: t('无法保存创建记录，请检查本机可用空间。'),
      };
      toast.error(problems[reason] ?? t('会话没有打开，请再试一次'));
    }
  }
  async function check() {
    if (busy.current || !request.current || disconnected) return;
    busy.current = true;
    update({ kind: 'checking' });
    try {
      const reply = await ask({ op: 'checkChat', requestId: request.current });
      if (!current.current) return;
      if (reply.state === 'opened' && reply.chat) update({ kind: 'found', chat: reply.chat });
      else if (reply.state === 'absent') {
        remember();
        update({ kind: 'absent' });
      } else if (reply.state === 'unknown') update({ kind: 'unknown' });
      else update({ kind: 'uncertain', pending: reply.state === 'pending' });
    } catch { if (current.current) update({ kind: 'uncertain' }); }
    finally { busy.current = false; }
  }
  return { start, open, check, reset, receipt, restored, blocked: task.blocked, locked: receipt.kind !== 'ready' };
}

function Flight() {
  return <svg width="83" height="34" viewBox="0 0 83 34" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="M6 27Q28 -2 59 17" strokeDasharray="1 4" strokeWidth="1.6" strokeLinecap="round" />
    <path className="islet-flight" fill="currentColor" stroke="none" d="M-9-3 8-6 0 6-2 1 4-3-4 0Z" />
    <g strokeWidth="1.6" strokeLinecap="round"><rect x="61" y="11" width="18" height="13" rx="2" /><path d="M70 24v4m-5 0h10" /></g>
  </svg>;
}

export function LaunchReceipt({ launch, edit }: { launch: ReturnType<typeof useStart>; edit: () => void }) {
  const { receipt, restored } = launch;
  const { disconnected } = useIslet();
  const kind = receipt.kind;
  if (kind === 'ready' && !disconnected) return null;
  const waiting = kind === 'starting' || kind === 'checking';
  const action = (text: string, fn: () => void) => <button autoFocus type="button" className="islet-action" disabled={disconnected} onClick={fn}>{text}</button>;
  let icon: React.ReactNode = <WifiOff size={19} />, buttons: React.ReactNode;
  let title = t('后台连接中断，正在重新连接…'), detail = '';
  if (waiting) {
    icon = <Flight />;
    title = kind === 'checking' ? t('正在核对这次请求') : t('正在创建会话');
    detail = kind === 'checking' ? t('只查询创建结果，不会再次发送。') : t('等待本机确认');
  } else if (receipt.kind === 'uncertain') {
    title = receipt.pending ? t('仍在创建中，请稍后核对') : t('暂时无法确认是否已创建');
    detail = disconnected ? t('后台连接中断，正在重新连接…') : t('请先核对，避免重复创建会话。');
    buttons = action(t('核对会话'), launch.check);
  } else if (receipt.kind === 'unknown') {
    title = t('没有可确认的创建记录');
    detail = t('请先查看最近会话。离开核对不会重新发送。');
    buttons = <><button type="button" onClick={edit}>{restored ? t('退出核对') : t('取回草稿')}</button>{action(t('再次核对'), launch.check)}</>;
  } else if (receipt.kind === 'found') {
    icon = <CircleCheck size={20} />;
    title = t('已找到刚才的会话');
    detail = t('未重复发送');
    buttons = action(t('打开会话'), () => launch.open(receipt.chat));
  } else if (receipt.kind === 'absent') {
    icon = <Info size={19} />;
    title = t('本机已确认没有创建会话');
    if (!restored) detail = t('原稿仍在，可以修改后重新开始。');
    buttons = <><button type="button" onClick={edit}>{t('编辑草稿')}</button>{!restored && !launch.blocked && action(t('重试'), launch.start)}</>;
  }
  return <section key={kind} className="islet-receipt" role="status" data-status={kind}>
    {icon}<span><strong>{title}</strong>{detail && <small>{detail}</small>}</span>{buttons}
  </section>;
}
