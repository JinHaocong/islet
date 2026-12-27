import { Check, Copy, FileCode2, FolderOpen, Info, RefreshCw, X } from 'lucide-react';
import React from 'react';
import { createPortal } from 'react-dom';
import { ask, BackendError } from '../backend/connection';
import { folderName, shortPath } from '../format';
import { useIslet } from '../store';
import { t } from '../text';

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const power = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${Number((bytes / 1024 ** power).toFixed(1))} ${['B', 'KB', 'MB', 'GB'][power]}`;
}

type Status = number | 'missing' | 'checking' | 'unavailable' | 'folder' | 'old';

/** 只查询本次选中的路径。切换目录、移除引用或重新核对时，旧结果不能盖住新状态。 */
export function useReferenceStatus(folder: string, paths: string[], tray: React.RefObject<HTMLDivElement>) {
  const { state, disconnected } = useIslet();
  const [revision, setRevision] = React.useState(0);
  const recheck = React.useCallback(() => setRevision(n => n + 1), []);
  const [result, update] = React.useState<{ folder: string; paths: string[]; entries: Map<string, number> | 'folder' | 'unavailable' }>();
  React.useEffect(() => {
    if (!paths.length || !state.fileInspection || disconnected) { update(undefined); return; }
    const controller = new AbortController();
    const refresh = () => { if (tray.current && !document.hidden) recheck(); };
    window.addEventListener('focus', refresh);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]);
    void ask({ op: 'checkProjectFiles', folder, paths }, signal).then(reply => {
      if (controller.signal.aborted) return;
      update({ folder, paths, entries: new Map(reply.files.map(f => [f.path, f.size])) });
    }, err => {
      if (!controller.signal.aborted) {
        update({ folder, paths, entries: err instanceof BackendError && err.reason === 'folder' ? 'folder' : 'unavailable' });
      }
    });
    return () => {
      controller.abort(); window.removeEventListener('focus', refresh);
    };
  }, [folder, paths, revision, recheck, state.fileInspection, disconnected, tray]);
  function status(path: string): Status {
    if (!state.fileInspection) return 'old';
    if (disconnected) return 'unavailable';
    if (result?.folder !== folder || result.paths !== paths) return 'checking';
    if (typeof result.entries === 'string') return result.entries;
    return result.entries.get(path) ?? 'missing';
  }
  return { status, recheck };
}

type Feedback = 'copied' | 'shown' | 'manual' | 'error';
interface InfoProps {
  id: string; folder: string; path: string; status: Status;
  anchor: HTMLButtonElement; close: (restore?: boolean) => void;
  move: (step: number) => void; replace: () => void; recheck: () => void;
}

/** 用 portal 避开新建页的滚动裁切，键盘焦点和锚点始终属于同一项引用。 */
export function ReferenceInfo({ id, folder, path, anchor, status, close, move, replace, recheck }: InfoProps) {
  const { state } = useIslet();
  const card = React.useRef<HTMLElement>(null);
  const relative = React.useRef<HTMLElement>(null);
  const [feedback, setFeedback] = React.useState<Feedback>();
  const [busy, setBusy] = React.useState(false);
  const timer = React.useRef<number>();
  const prefix = shortPath(folder, state.home).replace(/\/$/, '') + '/';
  const missing = status === 'missing';
  const size = typeof status === 'number' ? fileSize(status) : {
    checking: t('正在核对文件…'), old: '', missing: t('已失效'), unavailable: t('未能核对文件'), folder: t('找不到项目文件夹'),
  }[status];
  React.useLayoutEffect(() => {
    const el = card.current!;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= innerHeight || !anchor.isConnected) return close(false);
      const width = el.offsetWidth, height = el.offsetHeight;
      const x = rect.left + rect.width / 2;
      const left = Math.max(10, Math.min(innerWidth - width - 10, x - width / 2));
      const above = rect.bottom + height + 20 > innerHeight && rect.top > innerHeight - rect.bottom;
      const top = above ? rect.top - height - 10 : rect.bottom + 10;
      el.style.left = `${left}px`;
      el.style.top = `${Math.max(10, Math.min(innerHeight - height - 10, top))}px`;
      el.style.setProperty('--pin', `${Math.max(18, Math.min(width - 18, x - left))}px`);
      el.dataset.side = above ? 'above' : 'below';
    };
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!el.contains(target) && !anchor.contains(target)) close(false);
    };
    place();
    (el.querySelector<HTMLButtonElement>('.islet-ref-replace') ?? el.querySelector<HTMLButtonElement>('.islet-ref-copy'))?.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(el); resize.observe(anchor);
    const form = anchor.closest('form');
    if (form) resize.observe(form);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      clearTimeout(timer.current); resize.disconnect();
      window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside);
    };
  }, [anchor, close]);
  async function action(copy: boolean) {
    if (busy) return;
    setBusy(true); clearTimeout(timer.current);
    try {
      if (copy) await navigator.clipboard.writeText(path);
      else await ask({ op: 'revealProjectFile', folder, path });
      if (!card.current) return;
      setFeedback(copy ? 'copied' : 'shown');
      timer.current = window.setTimeout(() => setFeedback(undefined), 2000);
    } catch {
      if (!card.current) return;
      if (copy && relative.current) window.getSelection()?.selectAllChildren(relative.current);
      else {
        card.current.querySelector<HTMLButtonElement>('.islet-ref-copy')?.focus({ preventScroll: true });
        recheck();
      }
      setFeedback(copy ? 'manual' : 'error');
    } finally { if (card.current) setBusy(false); }
  }
  const key = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    if (!['Escape', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') close();
    else move(event.key === 'ArrowLeft' ? -1 : 1);
  };
  return createPortal(<section ref={card} id={id} className="islet-ref-info" role="dialog" aria-labelledby={id + '-name'} onKeyDown={key}>
    <div className="islet-ref-title"><i>{missing ? <Info size={18} /> : <FileCode2 size={18} />}</i>
      <div><strong id={id + '-name'}>{folderName(path)}</strong><small>{folderName(folder)}{size && ' · ' + size}</small></div>
      <button type="button" aria-label={t('关闭文件详情')} className="islet-ref-close" onClick={() => close()}><X size={16} /></button>
    </div>
    <code className="islet-ref-path" dir="ltr">{prefix}<wbr /><b ref={relative}>{path.split('/').map((part,i) =>
      <React.Fragment key={i}>{i > 0 && <>/<wbr /></>}{part}</React.Fragment>)}</b></code>
    {missing && <p>{t('文件可能已移动或无法访问。重新选择只会替换这一项。')}</p>}
    {status === 'folder' && <p>{t('找不到这个文件夹，请重新选择')}</p>}
    {status === 'old' && <p>{t('后台版本过旧，请先结束运行中的会话并重启 Islet。')}</p>}
    <div className="islet-ref-info-actions" aria-live="polite">
      <button type="button" className="islet-ref-copy" aria-disabled={busy} data-done={feedback === 'copied' || undefined} onClick={() => void action(true)}>
        {feedback === 'copied' ? <><Check size={15} />{t('已复制')}</> : <><Copy size={14} />{t('复制相对路径')}</>}
      </button>
      {missing ? <button type="button" className="islet-ref-replace" onClick={replace}><RefreshCw size={14} />{t('重新选择')}</button>
        : status === 'folder' || status === 'unavailable' ? <button type="button" onClick={recheck}>{t('重试')}</button>
        : status !== 'old' && <button type="button" className="islet-ref-reveal" disabled={status === 'checking'} aria-disabled={busy}
          data-done={feedback === 'shown' || undefined} onClick={() => void action(false)}>
          {feedback === 'shown' ? <><Check size={15} />{t('已定位')}</> : <><FolderOpen size={15} />{t('在访达中显示')}</>}
        </button>}
    </div>
    {feedback === 'manual' && <p role="status">{t('请按 ⌘ C 复制选中的相对路径。')}</p>}
    {feedback === 'error' && !missing && <p role="status">{t('未能在访达中显示，请重试。')}</p>}
  </section>, document.body);
}
