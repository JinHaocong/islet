import { AppWindowMac, ArrowRight, Globe, Monitor, Search, Terminal } from 'lucide-react';
import React from 'react';
import type { Theme } from '../backend/protocol';
import { IsletIsland, IsletWordmark } from '../Brand';
import { saveSeaMotion, useSeaMotionPreference } from '../motionPreference';
import { useWorkspaceMotionEnabled } from '../nfc/hooks/useWorkspaceMotion';
import { Select, Toggle } from '../parts';
import { seaPainter } from '../sea/ocean';
import { useIslet } from '../store';
import { t } from '../text';
import { themeChoices } from '../themeChoices';
import { SettingsGroup, SettingsPanel, SettingsRow } from './Panels';
import './appearance.css';

/** 两层海面共用同一时钟。只有日夜过渡期间才绘制两层，后台和滚出视口时暂停。 */
function useMirrorSea(sheet: React.RefObject<HTMLDivElement>, enabled: boolean, dark: boolean) {
  const night = React.useRef(dark);
  const switching = React.useRef(0);
  const seconds = React.useRef(.5);
  React.useLayoutEffect(() => {
    if (night.current !== dark) switching.current = performance.now() + 490;
    night.current = dark;
  }, [dark]);
  React.useEffect(() => {
    const box = sheet.current;
    if (!box || !enabled) return;
    const layers = Array.from(box.querySelectorAll('canvas')).map((el, index) => {
      const ctx = el.getContext('2d');
      let paint: ReturnType<typeof seaPainter> | undefined;
      function resize() {
        const w = el.clientWidth, h = el.clientHeight, scale = Math.min(devicePixelRatio, 2);
        if (!w || !h || !ctx) return;
        el.width = Math.round(w * scale); el.height = Math.round(h * scale);
        ctx.setTransform(el.width / w, 0, 0, el.height / h, 0, 0);
        paint = seaPainter(ctx, w, h, index === 1);
        paint(seconds.current);
      }
      return { el, resize, draw: () => paint?.(seconds.current) };
    });
    let frame = 0, last = 0, visible = false;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < 32) return;
      if (last) seconds.current += Math.min(80, now - last) / 1000;
      last = now;
      layers.forEach((layer, i) => { if (now < switching.current || night.current === (i === 1)) layer.draw(); });
    };
    const play = () => {
      cancelAnimationFrame(frame); last = 0;
      if (visible && !document.hidden) frame = requestAnimationFrame(draw);
    };
    const view = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; play(); });
    const size = new ResizeObserver(() => layers.forEach(layer => layer.resize()));
    layers.forEach(layer => size.observe(layer.el));
    view.observe(box);
    document.addEventListener('visibilitychange', play);
    return () => { cancelAnimationFrame(frame); view.disconnect(); size.disconnect(); document.removeEventListener('visibilitychange', play); };
  }, [enabled, sheet]);
}

function Mirror({ dark, label, enabled, motion }: { dark: boolean; label: string; enabled: boolean; motion: boolean }) {
  const sheet = React.useRef<HTMLDivElement>(null);
  useMirrorSea(sheet, enabled, dark);
  const tilt = (event: React.PointerEvent) => {
    if (!motion || event.pointerType !== 'mouse') return;
    const bounds = event.currentTarget.getBoundingClientRect(), target = sheet.current!;
    const x = (event.clientX - bounds.left) / bounds.width, y = (event.clientY - bounds.top) / bounds.height;
    target.style.setProperty('--rx', `${(.5 - y) * 3.2}deg`);
    target.style.setProperty('--ry', `${(x - .5) * 2.6}deg`);
    target.style.setProperty('--lx', `${x * 100}%`);
    target.style.setProperty('--ly', `${y * 100}%`);
  };
  return <div role="img" aria-label={label} className="islet-mirror" onPointerMove={tilt}>
    <div ref={sheet} className="islet-mirror-sheet" data-night={dark}>
      {['light', 'dark'].map(tone => <div className="islet-sample" key={tone} data-tone={tone} aria-hidden="true">
        <div className="islet-sample-shore"><IsletIsland />{enabled && <canvas />}</div>
        <IsletWordmark />
        <div className="islet-sample-modes"><span><Globe size={12} />{t('网页')}</span><span><Terminal size={12} />Claude</span></div>
        <div className="islet-sample-query"><Search size={14} />{t('搜索或输入网址')}<i><ArrowRight size={15} /></i></div>
      </div>)}
    </div>
  </div>;
}

function ThemePicker({ preview }: { preview: (theme: Theme | null) => void }) {
  const { state: { config }, change } = useIslet();
  const group = React.useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState<React.CSSProperties>();
  React.useLayoutEffect(() => {
    const selected = group.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (!selected) return;
    const place = () => setPosition({ width: selected.offsetWidth, transform: `translateX(${selected.offsetLeft}px)` });
    const resize = new ResizeObserver(place);
    resize.observe(group.current!); place();
    return () => resize.disconnect();
  }, [config.theme]);
  const move = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, Home: -index, End: themeChoices.length - index - 1 }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    const next = (index + delta + themeChoices.length) % themeChoices.length;
    group.current?.querySelectorAll('button')[next].focus({ preventScroll: true });
    preview(themeChoices[next].theme);
  };
  return <div className="islet-theme-picker" role="group" aria-label={t('主题')} ref={group}
    onPointerLeave={() => preview(null)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) preview(null); }}>
    <i aria-hidden style={position} />
    {themeChoices.map(({ theme, label, icon: Icon }, index) => <button type="button" key={theme} aria-pressed={config.theme === theme}
      onPointerEnter={event => { if (event.pointerType === 'mouse') preview(theme); }}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) preview(theme); }}
      onKeyDown={event => move(event, index)} onClick={() => {
        if (config.theme === theme) return preview(null);
        preview(theme);
        void change({ theme }).then(ok => { if (!ok) preview(null); });
      }}><Icon size={16} aria-hidden />{t(label)}</button>)}
  </div>;
}

export function Appearance() {
  const { state: { config }, change, toast } = useIslet();
  const animate = useSeaMotionPreference();
  const allowed = useWorkspaceMotionEnabled();
  const [system] = React.useState(() => window.matchMedia('(prefers-color-scheme: dark)'));
  const [systemDark, setSystemDark] = React.useState(system.matches);
  const [trial, setTrial] = React.useState<Theme | null>(null);
  const view = trial ?? config.theme;
  const dark = view === 'dark' || (view === 'system' && systemDark);
  const name = t(themeChoices.find(choice => choice.theme === view)!.label);
  const label = t('海豚动画');
  const description = allowed || !animate ? t('在新标签页和上方预览中播放，开启系统“减少动态效果”时暂停。')
    : t('系统已开启“减少动态效果”，新标签页动画已暂停。');
  React.useLayoutEffect(() => { setTrial(null); }, [config.theme]);
  React.useEffect(() => {
    const reflect = () => setSystemDark(system.matches);
    const cancel = () => setTrial(null);
    system.addEventListener('change', reflect); window.addEventListener('blur', cancel);
    return () => { system.removeEventListener('change', reflect); window.removeEventListener('blur', cancel); };
  }, [system]);
  React.useEffect(() => {
    if (!trial) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault(); setTrial(null);
      const active = document.activeElement;
      if (active?.closest('.islet-theme-picker')) document.querySelector<HTMLButtonElement>('.islet-theme-picker [aria-pressed=true]')?.focus();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [trial]);
  const note = <output className="islet-sample-state" data-trial={!!trial}>{trial
    ? <><Monitor size={14} />{t('预览{theme}', { theme: name })}<kbd>Esc</kbd></>
    : <><AppWindowMac size={15} />{t('新标签页预览')}</>}</output>;
  return <SettingsPanel title={t('界面显示')} description={t('只影响 Islet 自己的界面，不改网页内容。')} action={note}>
    <Mirror dark={dark} label={[t('新标签页'), name, ...(allowed && animate ? [label] : [])].join(' · ')} enabled={allowed && animate} motion={allowed} />
    <div className="nfc-settings-groups islet-display-rows"><SettingsGroup title={t('外观')}>
      <SettingsRow label={t('主题')} description={t('悬停预览，点击选择')}>
        <ThemePicker preview={theme => setTrial(theme === config.theme ? null : theme)} />
      </SettingsRow>
      <SettingsRow label={label} description={description}>
        <Toggle label={label} checked={animate} onChange={next => { if (!saveSeaMotion(next)) toast.error(t('没有保存，请再试一次')); }} />
      </SettingsRow>
      <SettingsRow label={t('界面语言')} description={t('菜单和设置使用的语言')}>
        <Select label={t('界面语言')} value={config.uiLanguage} options={{ zh: '简体中文', en: 'English' }} onChange={uiLanguage => change({ uiLanguage })} /></SettingsRow>
    </SettingsGroup></div></SettingsPanel>;
}
