import { AtSign, Check, CornerDownLeft, FileCode2, Folder, Info, Search, X } from 'lucide-react';
import React from 'react';
import { createPortal } from 'react-dom';
import { ask, BackendError } from '../backend/connection';
import type { Reply } from '../backend/protocol';
import { folderName } from '../format';
import { useIslet } from '../store';
import { t } from '../text';
import { ReferenceFlight, selection, type FileSelection } from './ReferenceFlight';
import { fileSize, ReferenceInfo, useReferenceStatus } from './ReferenceInfo';
import './project-files.css';

const limit = 8;
type Results = Extract<Reply, { type: 'projectFiles' }>;

/** 重名时补最短可区分的父目录。实际选择、去重和提交始终用完整相对路径。 */
function shortName(path: string, paths: string[]) {
  const parts = path.split('/');
  for (let i = parts.length - 1; i > 0; --i) {
    const label = parts.slice(i).join('/');
    if (!paths.some(p => p !== path && (p === label || p.endsWith('/' + label)))) return label;
  }
  return path;
}

/** 浮层不是表单的一部分。回车只能确认引用，不会隐式提交任务。 */
function Picker({ folder, paths, id, trigger, close, replacing }: {
  folder: string; paths: string[]; replacing?: string; id: string; trigger: React.RefObject<HTMLButtonElement>; close: (chosen?: FileSelection, restore?: boolean) => void;
}) {
  const [query, setQuery] = React.useState(replacing ? folderName(replacing) : '');
  const [attempt, setAttempt] = React.useState(0);
  const [result, setResult] = React.useState<Results>();
  const [error, setError] = React.useState('');
  const [pending, setPending] = React.useState<string[]>([]);
  const [pointed, setActive] = React.useState(-1);
  const [composing, setComposing] = React.useState(false);
  const [resultHeight, setResultHeight] = React.useState(202);
  const picker = React.useRef<HTMLElement>(null);
  const filter = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const basket = React.useRef<HTMLDivElement>(null);
  const files = result?.files ?? [];
  const total = [...paths, ...pending];
  const full = !replacing && total.length >= limit;
  const enabled = (path: string) => !paths.includes(path) && (!full || pending.includes(path));
  const active = files[pointed] && enabled(files[pointed].path) ? pointed : files.findIndex(f => enabled(f.path));
  const focus = () => filter.current?.focus({ preventScroll: true });
  React.useLayoutEffect(() => {
    const pop = picker.current!, form = trigger.current!.closest('form')!;
    const place = () => {
      const rect = form.getBoundingClientRect();
      const below = innerHeight - rect.bottom - 19, above = rect.top - 19;
      const up = below < 214 && above > below;
      const space = Math.min(innerHeight - 20, Math.max(184, up ? above : below));
      pop.style.maxHeight = `${space}px`;
      pop.style.left = `${rect.left + 5}px`;
      pop.style.width = `${rect.width - 10}px`;
      pop.style.top = up ? 'auto' : `${Math.max(10, Math.min(innerHeight - space - 10, rect.bottom + 9))}px`;
      pop.style.bottom = !up ? 'auto' : `${Math.max(10, Math.min(innerHeight - space - 10, innerHeight - rect.top + 9))}px`;
      pop.dataset.side = up ? 'above' : 'below';
    };
    place(); focus(); filter.current?.select();
    const resize = new ResizeObserver(place);
    resize.observe(form);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      resize.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
    };
  }, [trigger]);
  React.useEffect(() => {
    const outside = (event: Event) => {
      const node = event.target as Node;
      if (!trigger.current?.contains(node) && !picker.current?.contains(node)) close(undefined, false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside); };
  }, [trigger, close]);
  React.useEffect(() => {
    if (composing) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const reply = await ask({ op: 'projectFiles', folder, query: query.trim() }, controller.signal);
        if (controller.signal.aborted) return;
        setResult(reply); setActive(-1);
        if (list.current) list.current.scrollTop = 0;
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof BackendError && err.reason === 'folder' ? t('找不到这个文件夹，请重新选择') : t('读取项目文件列表失败'));
      }
    }, query ? 100 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [folder, query, attempt, composing]);
  React.useLayoutEffect(() => {
    const parent = list.current, option = parent?.children[active] as HTMLElement | undefined;
    if (!parent || !option) return;
    if (option.offsetTop < parent.scrollTop) parent.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > parent.scrollTop + parent.clientHeight) {
      parent.scrollTop = option.offsetTop + option.offsetHeight - parent.clientHeight;
    }
  }, [active, result]);
  React.useLayoutEffect(() => { if (basket.current) basket.current.scrollLeft = basket.current.scrollWidth; }, [pending]);

  function search(value: string) {
    if (value === query) return;
    // 防抖期间暂时保留上一组结果的高度，避免每按一个字，面板和确认按钮都跳一下。
    if (list.current?.offsetHeight) setResultHeight(list.current.offsetHeight);
    setQuery(value); setResult(undefined); setActive(-1); setError('');
  }
  function toggle(path?: string) {
    if (!path || paths.includes(path)) return;
    if (replacing) { focus(); return; }
    if (pending.includes(path)) setPending(pending.filter(p => p !== path));
    else if (!full) setPending([...pending, path]);
    focus();
  }
  function insert() {
    if (pending.length) close(selection(pending, basket.current));
    else if (files[active] && !full) close(selection([files[active].path], null, list.current?.children[active]));
  }
  const key = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || composing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.target !== filter.current) return;
    if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) insert(); return; }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      for (let offset = 1; offset <= files.length; offset++) {
        const i = (active + step * offset + files.length) % files.length;
        if (enabled(files[i].path)) { setActive(i); break; }
      }
    } else if (event.key === ' ' && !replacing) {
      event.preventDefault(); if (!event.repeat) toggle(files[active]?.path);
    } else if (event.key === 'Backspace' && !query && pending.length) {
      event.preventDefault(); toggle(pending.at(-1));
    }
  };
  return createPortal(<section className="islet-ref-picker" role="dialog" data-replace={!!replacing || undefined} id={id} ref={picker} aria-label={t('引用项目文件')} onKeyDown={key}>
    <div className="islet-ref-head"><Search size={17} />
      <input className="islet-ref-search" ref={filter} value={query} role="combobox" aria-expanded={true} aria-controls={id + '-list'}
        aria-label={t('搜索项目文件')} aria-autocomplete="list" aria-activedescendant={files[active] ? `${id}-${active}` : undefined}
        placeholder={t('搜索文件名或相对路径')} autoComplete="off" spellCheck={false} onChange={e => search(e.target.value)}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
      <span title={folder}><Folder size={14} /><bdi>{folderName(folder)}</bdi></span>
      <button type="button" aria-label={t('取消')} onClick={() => close()}><kbd>Esc</kbd></button>
    </div>
    <div role="listbox" ref={list} aria-multiselectable={!replacing} id={id + '-list'} className="islet-ref-results" aria-label={t('搜索项目文件')}>
      {files.map(({ path, size }, i) => {
        const name = folderName(path), dir = path.slice(0, -name.length - 1);
        const used = paths.includes(path), checked = replacing ? !used && active === i : used || pending.includes(path);
        return <button key={path} type="button" role="option" id={`${id}-${i}`} title={path} aria-label={path} aria-selected={checked}
          tabIndex={-1} disabled={!enabled(path)} data-active={active === i || undefined}
          onPointerMove={event => { if (!replacing && !event.currentTarget.disabled) setActive(i); }} onClick={() => { setActive(i); toggle(path); }}>
          <i>{checked && <Check size={12} strokeWidth={2.6} />}</i><FileCode2 size={16} />
          <strong>{name}</strong><bdi>{dir || t('项目根目录')}</bdi><small>{used ? t('已引用') : fileSize(size)}</small>
        </button>;
      })}
    </div>
    {!files.length && <div className="islet-ref-empty" role="status" style={{ height: !error && !result ? resultHeight : undefined }}><Search size={17} />
      {error || (!result ? t('正在查找文件…') : query ? t('没有匹配的项目文件') : t('没有可引用的项目文件'))}
      {error ? <button type="button" onClick={() => { setError(''); setAttempt(n => n + 1); focus(); }}>{t('重试')}</button>
        : query && <button type="button" onClick={() => { search(''); focus(); }}>{t('清空搜索')}</button>}
    </div>}
    {(full || result?.limited) && <small role="status" className="islet-ref-note">{full ? t('最多引用 8 个文件') : t('仅显示部分文件，请缩小搜索范围')}</small>}
    <div className="islet-ref-actions">
      <div ref={basket}>{replacing ? <bdi title={replacing}>{t('替换 {file}', { file: folderName(replacing) })}</bdi>
        : pending.length ? pending.map(path => <button key={path} type="button" className="islet-ref-chip" title={path}
          aria-label={t('取消选择 {path}', { path })} onClick={() => toggle(path)}>
          <FileCode2 size={14} /><bdi>{shortName(path, total)}</bdi><X size={13} />
        </button>)
        : <><span><kbd>↑</kbd><kbd>↓</kbd>{t('选择')}</span><span><kbd>{t('空格')}</kbd>{t('多选')}</span></>}</div>
      <button type="button" className="islet-ref-insert" aria-live="polite" disabled={!pending.length && (full || !files[active])} onClick={insert}>
        {replacing ? t('确认替换') : pending.length ? t('插入 {count} 项', { count: pending.length }) : t('插入引用')}<CornerDownLeft size={14} />
      </button>
    </div>
  </section>, document.body);
}

/** 只在本次会话的项目范围内保存引用。文件路径作为独立字段提交，不进入网页搜索副本。 */
export function useProjectFiles(folder: string, editor: React.RefObject<HTMLTextAreaElement>, locked: boolean) {
  const { state, toast } = useIslet();
  const [paths, setPaths] = React.useState<string[]>([]);
  const [open, setOpen] = React.useState(false);
  const [inspecting, inspect] = React.useState<string>();
  const [replacing, replace] = React.useState<string>();
  const [batch, setBatch] = React.useState<FileSelection>();
  const attached = React.useRef<HTMLDivElement>(null);
  const finish = React.useCallback(() => setBatch(undefined), []);
  const caret = React.useRef(0);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const id = React.useId();
  const { status, recheck } = useReferenceStatus(folder, paths, attached);
  const nameButton = (path?: string) => Array.from(attached.current?.querySelectorAll<HTMLButtonElement>('.islet-ref-name') ?? [])
    .find(el => el.title === path);
  const closeInfo = React.useCallback((restore = true) => {
    inspect(undefined);
    if (restore) nameButton(inspecting)?.focus({ preventScroll: true });
  }, [inspecting]);
  const clear = React.useCallback(() => { setPaths([]); setOpen(false); replace(undefined); inspect(undefined); }, []);
  const close = React.useCallback((chosen?: FileSelection, restore = true) => {
    if (chosen) {
      if (replacing) {
        setPaths(previous => previous.map(path => path === replacing ? chosen.paths[0] : path));
        toast.success(t('已替换引用'));
      } else setPaths(previous => [...new Set([...previous, ...chosen.paths])].slice(0, limit));
      setBatch(chosen);
    }
    setOpen(false); replace(undefined);
    if (!restore) return;
    if (!chosen && replacing) nameButton(replacing)?.focus({ preventScroll: true });
    else if (editor.current) {
      editor.current.focus({ preventScroll: true });
      editor.current.setSelectionRange(caret.current, caret.current);
    }
  }, [editor, replacing, toast]);
  function showInfo(path: string) {
    finish(); inspect(path); recheck();
  }
  function move(from: string, step: number) {
    const next = paths[(paths.indexOf(from) + step + paths.length) % paths.length];
    if (inspecting) showInfo(next);
    else nameButton(next)?.focus();
  }
  function beginReplace(path: string) {
    caret.current = editor.current?.selectionEnd ?? 0;
    inspect(undefined); replace(path); setOpen(true);
  }
  function show(pos: number) {
    if (locked) return false;
    if (!folder) { toast.info(t('先选择项目文件夹')); return false; }
    if (!state.projectReferences) { toast.info(t('后台版本过旧，请先结束运行中的会话并重启 Islet。')); return false; }
    if (paths.length >= limit) { toast.info(t('最多引用 8 个文件')); return false; }
    caret.current = pos;
    setOpen(true);
    return true;
  }
  const onChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const { value, selectionStart: cursor } = event.currentTarget;
    const input = event.nativeEvent as InputEvent;
    // 粘贴、输入法组字和邮箱地址中的 @ 始终保留原文。
    if (input.inputType !== 'insertText' || input.isComposing || input.data !== '@' || cursor < 1 ||
      /[a-z0-9._+@-]/i.test(value[cursor - 2] ?? '')) return value;
    return show(cursor - 1) ? value.slice(0, cursor - 1) + value.slice(cursor) : value;
  };
  React.useLayoutEffect(() => {
    if ((open || inspecting) && (locked || !editor.current)) { inspect(undefined); setOpen(false); replace(undefined); }
  });
  // 切到网页时整个托盘卸载，但草稿仍在，回来时不要重播之前的动效。
  React.useLayoutEffect(() => { if (batch && (!attached.current || locked || open)) finish(); });
  const button = <button type="button" ref={trigger} className="islet-ref-open" title={t('输入 @ 引用项目文件')} aria-label={t('引用项目文件')}
    aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="dialog" disabled={locked}
    onClick={() => open ? close() : show(editor.current?.selectionEnd ?? 0)}><AtSign size={17} /></button>;
  const anchor = nameButton(inspecting);
  const tray = <>
    {paths.length > 0 && <div className="islet-ref-tray" ref={attached}>{paths.map(path => {
      const missing = status(path) === 'missing';
      const arrival = batch?.paths.includes(path) ? batch.origin ? 'fly' : 'highlight' : undefined;
      return <span key={path} className="islet-ref-chip" data-arrival={arrival} data-missing={missing || undefined} title={path}>
        <button type="button" className="islet-ref-name" title={path} disabled={locked} aria-haspopup="dialog"
          aria-label={t(missing ? '引用已失效 {path}' : '核对引用 {path}', { path })}
          aria-expanded={inspecting === path} aria-controls={inspecting === path ? id + '-info' : undefined}
          onClick={() => inspecting === path ? closeInfo() : showInfo(path)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
            if (event.key === 'ArrowDown') { event.preventDefault(); showInfo(path); }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); move(path, event.key === 'ArrowLeft' ? -1 : 1); }
          }}>
          {missing ? <Info size={14} /> : <FileCode2 size={14} />}<bdi>{shortName(path, paths)}</bdi>{missing && <small>{t('已失效')}</small>}
        </button>
        <button type="button" className="islet-ref-remove" aria-label={t('移除引用 {path}', { path })} disabled={locked} onClick={() => {
          finish(); inspect(undefined); setPaths(paths.filter(p => p !== path)); editor.current?.focus({ preventScroll: true });
        }}><X size={13} /></button>
      </span>;
    })}</div>}
    {inspecting && anchor && !locked && <ReferenceInfo key={inspecting} id={id + '-info'} folder={folder} path={inspecting} anchor={anchor}
      status={status(inspecting)} close={closeInfo} move={step => move(inspecting, step)} replace={() => beginReplace(inspecting)} recheck={recheck} />}
    {batch && <ReferenceFlight batch={batch} tray={attached} finish={finish} />}
    {open && !locked && <Picker folder={folder} id={id} replacing={replacing} trigger={trigger} paths={paths} close={close} />}
  </>;
  return { paths, open: open || !!inspecting, button, tray, onChange, clear, recheck };
}
