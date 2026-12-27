import { ArrowUp, Folder, Globe, LockKeyhole, ShieldCheck, Terminal } from 'lucide-react';
import React from 'react';
import type { PermissionMode } from './backend/protocol';
import { IsletIsland, IsletWordmark } from './Brand';
import { browser } from './browser';
import { chatItems } from './chats';
import { useExpandedEditor } from './compose/ExpandedEditor';
import { AddPicture, ImageStrip, usePictures } from './compose/Images';
import { useProjectFiles } from './compose/ProjectFiles';
import { LaunchReceipt, useStart } from './compose/Receipt';
import { useReusePrompt } from './compose/Reuse';
import { WebSearch } from './compose/WebSearch';
import { folderName, shortPath } from './format';
import { ConsoleButton } from './nfc/components/ui/ConsoleButton';
import { replaceRoute } from './navigate';
import { Select } from './parts';
import { SeaMotion } from './sea/SeaMotion';
import { Recent } from './Recent';
import { useBlocked } from './session';
import { permissionModes, stricterMode, usePermissionChoice } from './settings/Claude';
import { proxyFailed } from './status';
import { useIslet } from './store';
import { useTab } from './tab';
import { t } from './text';
import { ThemeFan } from './ThemeFan';

import './newtab.css';

// 图形随页面一起打包，打开新标签页无需向快捷网站请求图标。
const LINKS = [
  ['GitHub', 'https://github.com/', <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .8a11.5 11.5 0 0 0-3.63 22.4c.57.1.78-.24.78-.54v-2.14c-3.2.69-3.88-1.36-3.88-1.36-.52-1.34-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.35.96.11-.74.4-1.25.73-1.54-2.56-.29-5.24-1.28-5.24-5.69 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.17a10.9 10.9 0 0 1 5.75 0c2.19-1.48 3.16-1.17 3.16-1.17.63 1.58.24 2.75.12 3.04.73.8 1.18 1.83 1.18 3.08 0 4.42-2.69 5.39-5.25 5.68.41.35.78 1.06.78 2.13v3.15c0 .3.21.65.79.54A11.5 11.5 0 0 0 12 .8Z"/></svg>],
  ['npm', 'https://www.npmjs.com/', <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><path fillRule="evenodd" d="M0 0h18v18H0zM4 4h10v10h-2.6V6.6H9V14H4z"/></svg>],
  ['MDN', 'https://developer.mozilla.org/', <svg width="21" height="19" viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="2.1"><path d="m1 16 5-12v12L12 4v12l6-12v12m-3 2h8"/></svg>],
  ['浏览器信息', 'https://browserleaks.com/', <Globe size={19} strokeWidth={1.75} />],
] as const;
const OTHER = 'other', PROJECTS = 8;
/** 最近用过的项目，加上刚选的。同名时写出路径，方便区分。 */
function projectOptions(folders: string[], home: string, folder: string) {
  const names = folders.map(folderName);
  return { ...Object.fromEntries(folders.map((folder, index) => [folder, names.filter(name => name === names[index]).length > 1 ? shortPath(folder, home) : names[index]])),
    ...folder ? {} : { '': t('选择文件夹') }, [OTHER]: t('选择其他文件夹…') };
}

export function NewTabPage({ claude }: { claude: boolean }) {
  const { state, disconnected, toast, isolation } = useIslet();
  const items = chatItems(state);
  const [web, setWeb] = React.useState(!claude);
  const [text, setText] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [inherited, setInherited] = React.useState(false);
  // 第一次进入 Claude 时选定目录。其他会话更新会重排列表，不能改变正在写的任务的工作目录。
  const latest = items.find(item => item.folder)?.folder ?? '';
  const [chosen, setChosen] = React.useState<string | null>(claude ? latest : null);
  const reuse = useReusePrompt(claude, setText, setChosen);
  // 未手选的草稿跟随收紧后的默认值。写作途中改为更宽的默认权限不能静默升级当前任务。
  const [override, setMode] = React.useState<PermissionMode | null>(reuse.active ? 'default' : null);
  const [inheritedMode, setInheritedMode] = React.useState<PermissionMode | null>(claude ? state.config.permissionMode : null);
  const fallback = state.config.permissionMode;
  const mode = override ?? stricterMode(inheritedMode ?? fallback, fallback);
  const { choose: chooseMode, confirming: elevate, dialog } = usePermissionChoice(mode, setMode);
  React.useLayoutEffect(() => {
    if (!override && (!web || inheritedMode)) setInheritedMode(mode);
  }, [mode, override, web, inheritedMode]);
  const folder = chosen ?? latest;
  const folders = [...new Set([folder, ...items.map(item => item.folder)].filter(Boolean))].slice(0, PROJECTS);
  const pictures = usePictures();
  const blocked = useBlocked();
  const cannotStart = !!blocked || isolation !== 'passed' || proxyFailed(state);
  const launch = useStart({ blocked: cannotStart, folder, mode, prompt: text, images: pictures.images, files: (): string[] => files.paths,
    onFileError: (): void => files.recheck() });
  const [choosing, setChoosing] = React.useState(false);
  const locked = reuse.locked || launch.locked || choosing || pictures.reading;
  const editor = React.useRef<HTMLTextAreaElement>(null);
  const files = useProjectFiles(folder, editor, locked);
  const writing = useExpandedEditor({ editor, enabled: !web && (!blocked || launch.locked), locked: locked || files.open,
    text, folder, permission: permissionModes()[mode], files: files.paths, pictures: pictures.images });
  const [pinned, setPinned] = React.useState(false);
  const previous = React.useRef(latest);
  React.useEffect(() => {
    const changed = previous.current !== latest;
    previous.current = latest;
    const show = changed && !web && !!folder && folder !== latest;
    setPinned(show);
    if (!show) return;
    const timer = window.setTimeout(() => setPinned(false), 2200);
    return () => clearTimeout(timer);
  }, [latest, folder, web]);
  const [typing, setTyping] = React.useState(false);
  const timer = React.useRef<number>();
  React.useEffect(() => () => clearTimeout(timer.current), []);
  function quiet() {
    setTyping(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setTyping(false), 1650);
  }
  const protect = !!(text || query || files.paths.length || pictures.images.length || locked);
  useTab(reuse.active ? t('取回的提问') : protect && !web ? t('原稿') : t('新标签页'), 'island');

  const open = (next: boolean) => {
    if (locked || writing.expanded || elevate) return;
    if (next !== web) {
      if (next) {
        setQuery(text.replace(/[\r\n]+/g, ' '));
        setInherited(!!text.trim());
      } else {
        if (chosen === null) setChosen(latest);
        // 搜索框只持有副本，网页中的修改不能覆盖任务的换行或图片。
        if (!text && !pictures.images.length && !files.paths.length) setText(query);
      }
      setWeb(next);
      if (!reuse.active) replaceRoute(next ? 'newtab' : 'newtab/claude');
    } else if (!web) editor.current?.focus();
  };
  const choose = async (next: string) => {
    setChoosing(true);
    try {
      const picked = next === OTHER ? await browser.pickFolder() : next;
      if (picked && picked !== folder) {
        if (files.paths.length) {
          files.clear();
          toast.info(t('已切换项目，已移除原项目的文件引用'));
        }
        setChosen(picked);
      }
    } finally { setChoosing(false); }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!writing.expanded && !elevate && !locked && !files.open && !cannotStart && !disconnected) void launch.start();
  };
  const multi = text.includes('\n');
  const enter = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (writing.expanded || files.open || event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229 || event.shiftKey) return;
    if (multi && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    if (!event.repeat && !locked) event.currentTarget.form?.requestSubmit();
  };
  return <div className="islet-start" data-mode={web ? 'web' : 'claude'}>
    <div className="islet-landing">
      <div className="islet-horizon">
        <div className="islet-seascape"><IsletIsland /><SeaMotion paused={typing || writing.expanded} /></div>
        <IsletWordmark />
        <div className="nfc-file-workspace-segment islet-modes" role="group" aria-label={t('打开方式')}>
          <button type="button" disabled={locked} aria-pressed={web} onClick={() => open(true)}><Globe size={17} strokeWidth={web ? 2 : 1.8} />{t('网页')}</button>
          <button type="button" disabled={locked} aria-pressed={!web} onClick={() => open(false)}><Terminal size={17} strokeWidth={web ? 1.8 : 2} />Claude</button>
        </div>
      </div>
      {web ? <WebSearch value={query} inherited={inherited} onReturn={() => open(false)} onChange={next => {
        quiet(); setQuery(next); if (!next.trim()) setInherited(false);
      }} /> : blocked && !launch.locked ? blocked : <form className="islet-ask islet-compose" onSubmit={submit} onKeyDown={writing.key}
        onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
        onDrop={event => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          if (!locked && !writing.expanded) void pictures.add([...event.dataTransfer.files]);
        }}>
        {reuse.banner}
        {writing.field(<textarea ref={editor} rows={1} aria-label={t('要做的事')} readOnly={launch.locked || reuse.locked}
          placeholder={t('想让 Claude 做什么？留空也可以直接打开')} autoComplete="off" spellCheck={false}
          value={text} onChange={event => { quiet(); setText(writing.expanded ? event.currentTarget.value : files.onChange(event)); }} onKeyDown={enter}
          onPaste={event => {
            if (!event.clipboardData.files.length) return;
            event.preventDefault();
            if (!locked && !writing.expanded) void pictures.add([...event.clipboardData.files]);
          }} />)}
        {files.tray}
        <ImageStrip pictures={pictures} locked={locked} />
        <footer><fieldset disabled={locked}>
          <AddPicture pictures={pictures} />
          {files.button}
          <label title={shortPath(folder, state.home)} data-pinned={pinned || undefined}><Folder size={16} /><Select plain label={t('项目')} value={folder} onChange={choose} options={projectOptions(folders, state.home, folder)} /></label>
          <label><ShieldCheck size={16} /><Select plain label={t('权限')} value={mode} onChange={chooseMode} options={permissionModes()} /></label>
        </fieldset>
        {!locked && <small className="islet-keyhint">{pinned
          ? <><LockKeyhole size={13} />{t('项目仍为 {project}', { project: folderName(folder) })}</>
          : multi ? t('↵ 换行　⌘ ↵ 开始') : t('⇧ ↵ 换行')}</small>}
        {writing.button}
        <ConsoleButton type="submit" variant="primary" disabled={writing.expanded || elevate || locked || files.open || disconnected || cannotStart} aria-label={t('开始会话')} title={t('开始会话')}
          leadingIcon={<ArrowUp size={22} />} /></footer>
        {!locked && !disconnected && (isolation === 'pending' || proxyFailed(state)) && <aside className="islet-origin" role="status">
          <LockKeyhole size={14} />{isolation === 'pending' ? t('正在检查隔离，完成后可以发送') : t('代理不可用，草稿已保留')}
          {proxyFailed(state) && <button type="button" onClick={() => void browser.showPage('settings/network?focus=port', true)}>{t('查看网络设置')}</button>}
        </aside>}
        <LaunchReceipt launch={launch} edit={() => { launch.reset(); editor.current?.focus(); }} />
      </form>}
      {web && <div className="islet-links">{LINKS.map(([name, url, icon]) =>
        <button type="button" key={name} onClick={() => { location.href = url; }}>{icon}{t(name)}</button>)}</div>}
      {items.length > 0 && (web || !blocked) && <Recent key={String(web)} items={items} web={web} protect={protect} more={() => open(false)} />}
    </div>
    {dialog}
    <ThemeFan />
  </div>;
}
