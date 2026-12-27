import { Check, ChevronUp, MoveHorizontal, RotateCcw } from 'lucide-react';
import React from 'react';
import { useIslet } from '../store';
import { t } from '../text';
import type { Grid, showScreen } from './screen';
import './columns.css';

type Side = 0 | 1;
type Widths = [number, number];
const presets = [80, 100, 120];
const minimum: Widths = [144, 190];
const maxPanel = 470;
const clamp = (px: number, min: number, max: number) => Math.max(min, Math.min(Math.round(px), max));
const label = (grid: Grid) => t('{cols} 列 × {rows} 行', { cols: grid.cols, rows: grid.rows });
const defaults = (w: number): Widths => [w >= 700 ? clamp(w * .18, 220, 258) : 0, w >= 1080 ? clamp(w * .205, 257, 300) : 0];

// 仅保存布局，不记录项目或聊天编号。新打开的会话读取一次，避免其他标签调整时打断阅读。
const preferenceKey = 'islet.ui.columns.v1';
interface Preference { widths: Widths; cols?: number }

function loadPreference(): Preference | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null');
    if (!Array.isArray(value?.widths) || value.widths.length !== 2 ||
      !minimum.every((min, i) => Number.isInteger(value.widths[i]) && value.widths[i] >= min && value.widths[i] <= maxPanel) ||
      (value.cols !== undefined && !presets.includes(value.cols))) return;
    return value;
  } catch { return; }
}

// 选预设时记列数，在新窗口按当前字体重新计算。空间不足时回退，不能覆盖已保存的布局。
function forColumns(width: number, grid: Grid, cols: number): Widths | undefined {
  const space = width - Math.round((cols + .5) * grid.cell + grid.gutter);
  if (width < 576 || space < minimum[0] || space > maxPanel * 2) return;
  if (space < minimum[0] + minimum[1] || width < 861) return space <= maxPanel ? [space, 0] : undefined;
  const rail = clamp(space * .47, Math.max(minimum[0], space - maxPanel), Math.min(maxPanel, space - minimum[1]));
  return [rail, space - rail];
}

/** 宽度改变后优先保留用户选项，跨断点时才按默认值开关侧栏。小于 576 时使用浮层。 */
function fitPanels(width: number, sizes: Widths): Widths {
  const [left, right] = sizes;
  if (width < 576) return sizes;
  const space = Math.max(0, width - 400);
  const rail = left ? clamp(left, minimum[0], space - (right ? minimum[1] : 0)) : 0;
  return [rail, right ? clamp(right, minimum[1], space - rail) : 0];
}

interface Drag {
  side: Side;
  pointer: number;
  start: number;
  origin: Widths;
  next: Widths;
  snap?: number;
}

export function useColumns() {
  const { toast } = useIslet();
  const screen = React.useRef<ReturnType<typeof showScreen>>();
  const [grid, setGrid] = React.useState<Grid>();
  const [width, setWidth] = React.useState(window.innerWidth);
  const [preference, setPreference] = React.useState(loadPreference);
  const [visibility, setVisibility] = React.useState<[boolean, boolean]>();
  const [preview, setPreview] = React.useState<Widths>();
  const layout = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<Drag>();
  const [dragging, setDragging] = React.useState<Side>();
  const [snapped, setSnapped] = React.useState(false);
  const normal = defaults(width);
  const preferred: Widths = preference?.widths ?? [normal[0] || 220, normal[1] || 257];
  const exact = !visibility && grid && preference?.cols ? forColumns(width, grid, preference.cols) : undefined;
  const visible = visibility ?? normal.map(Boolean);
  const sizes = preview ?? exact ?? fitPanels(width, [visible[0] ? preferred[0] : 0, visible[1] ? preferred[1] : 0]);
  const [left, right] = sizes;
  const style = { '--islet-left': `${left}px`, '--islet-right': `${right}px` } as React.CSSProperties;
  const failed = React.useRef(false);
  const remember = React.useCallback((next?: Widths, cols?: number) => {
    const choice: Preference | undefined = next && {
      widths: [next[0] || preferred[0], next[1] || preferred[1]], cols,
    };
    setPreference(choice);
    setVisibility(next && !cols ? [!!next[0], !!next[1]] : undefined);
    try {
      if (choice) localStorage.setItem(preferenceKey, JSON.stringify(choice));
      else localStorage.removeItem(preferenceKey);
      failed.current = false;
    } catch {
      if (!failed.current) toast.error(t('没有保存，请再试一次'));
      failed.current = true;
    }
  }, [preferred[0], preferred[1], toast]);
  function toggle(side: Side) {
    const next: [boolean, boolean] = [!!left, !!right];
    if (!next[side] && width < 861) next[1 - side] = false;
    next[side] = !next[side];
    setVisibility(next);
  }
  const end = React.useCallback((cancel: boolean) => {
    const held = drag.current;
    if (!held) return;
    if (!cancel && held.next[held.side] !== held.origin[held.side]) remember(held.next);
    drag.current = undefined;
    setPreview(undefined);
    setDragging(undefined);
    setSnapped(false);
  }, [remember]);
  // 在 React 落实最终布局后再读格数。Esc 取消可能在同一帧内恢复原宽，从而不触发 ResizeObserver。
  React.useLayoutEffect(() => {
    screen.current?.drag(dragging !== undefined);
  }, [dragging]);
  React.useLayoutEffect(() => {
    const element = layout.current!;
    let previous = width;
    const watch = new ResizeObserver(() => {
      const w = element.clientWidth;
      if (!w || w === previous) return;
      end(true);
      const reset = [576, 700, 861, 1080].some(n => (w >= n) !== (previous >= n));
      previous = w;
      setWidth(w);
      if (reset) setVisibility(undefined);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [end, width]);
  React.useEffect(() => {
    // 指针按住时键盘焦点仍在终端。取消拖动的 Esc 不应交给 Claude 中断任务。
    const cancel = (e: KeyboardEvent) => {
      if (drag.current && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(true); }
    };
    const blur = () => end(true);
    document.addEventListener('keydown', cancel, true);
    window.addEventListener('blur', blur);
    return () => { document.removeEventListener('keydown', cancel, true); window.removeEventListener('blur', blur); };
  }, [end]);

  // 预设列数一定宽于窄屏样式的断点。留半格余量吸收 Retina 上画布取整的误差。
  const terminal = (n: number) => grid ? Math.round((n + .5) * grid.cell + grid.gutter) : 0;
  function preset(cols: number): Widths | undefined {
    return grid && forColumns(width, grid, cols);
  }
  function choose(cols?: number) {
    if (cols === undefined) remember();
    else {
      const next = preset(cols);
      if (next) remember(next, cols);
    }
    screen.current?.focus();
  }
  function handle(side: Side) {
    if (!grid || !sizes[side] || width < 576) return null;
    const room = width - sizes[1 - side], min = minimum[side], max = Math.min(maxPanel, room - 400);
    if (max <= min) return null;
    const set = (px: number) => {
      const value = clamp(px, min, max);
      const next: Widths = side === 0 ? [value, right] : [left, value];
      if (drag.current) {
        drag.current.next = next;
        setPreview(next);
      } else if (value !== sizes[side]) remember(next);
    };
    const move = (event: React.PointerEvent) => {
      const held = drag.current;
      if (!held || held.pointer !== event.pointerId || side !== held.side) return;
      const px = held.origin[side] + (event.clientX - held.start) * (side ? -1 : 1);
      // 吸住后需要拖出更远才松开，避免临界处抖动。
      held.snap = presets.find(n => {
        const target = room - terminal(n);
        return target >= min && target <= max && Math.abs(px - target) < (held.snap === n ? 16 : 9);
      });
      setSnapped(!!held.snap);
      set(held.snap ? room - terminal(held.snap) : px);
    };
    const key = (e: React.KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === 'Escape') { e.preventDefault(); screen.current?.focus(); return; }
      if (e.key === 'Enter') { e.preventDefault(); choose(); return; }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const delta = (e.key === 'ArrowRight' ? 1 : -1) * (side ? -1 : 1) * (e.shiftKey ? 10 : 1);
      // 每次从当前渲染位置算，不等待上一帧的后台回执。
      if (e.key === 'Home' || e.key === 'End') set(e.key === 'Home' ? min : max);
      else set(sizes[side] + grid.cell * delta);
    };
    return <div role="separator" tabIndex={0} aria-orientation="vertical" aria-controls="islet-console"
      className={'islet-divider ' + (side ? 'right' : 'left')} aria-label={side ? t('调整右侧分栏') : t('调整左侧分栏')}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={sizes[side]} aria-valuetext={label(grid)}
      aria-description={t('左右键微调，按住 Shift 快速调整，双击或按回车复原。')}
      data-active={dragging === side || undefined} data-locked={(dragging === side ? snapped : presets.includes(grid.cols)) || undefined}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        drag.current = { pointer: event.pointerId, side, start: event.clientX, origin: sizes, next: sizes };
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(side);
      }} onPointerMove={move} onPointerUp={event => { if (event.pointerId === drag.current?.pointer) end(false); }}
      onPointerCancel={() => end(true)} onLostPointerCapture={() => end(true)} onDoubleClick={() => choose()} onKeyDown={key}>
      <i aria-hidden /><span aria-hidden><MoveHorizontal size={16} />{label(grid)}</span>
    </div>;
  }
  return { layout, style, screen, grid, setGrid, rail: !!left, detail: !!right, toggle, dragging, handle, choose, preset };
}

export function ColumnMenu({ panels }: { panels: ReturnType<typeof useColumns> }) {
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const menu = React.useRef<HTMLDivElement>(null);
  const { grid, preset, choose } = panels;
  const id = React.useId();
  React.useLayoutEffect(() => {
    if (!open) return;
    const pop = menu.current!;
    (pop.querySelector<HTMLButtonElement>('[aria-pressed=true]:enabled') ?? pop.querySelector<HTMLButtonElement>('button:enabled'))?.focus({ preventScroll: true });
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!pop.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside); };
  }, [open]);
  function move(event: React.KeyboardEvent) {
    if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.current?.focus(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const choices = Array.from(menu.current!.querySelectorAll<HTMLButtonElement>('button:enabled'));
    const at = choices.findIndex(button => button === document.activeElement);
    choices[(at + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length].focus();
  }
  if (!grid) return null;
  return <>
    <button className="islet-dimension" ref={trigger} type="button" aria-label={t('选择终端列数')} aria-expanded={open}
      aria-controls={open ? id : undefined} title={label(grid)} onClick={() => setOpen(!open)}>
      <MoveHorizontal size={16} />{label(grid)}<ChevronUp size={13} />
    </button>
    {open && <div ref={menu} id={id} className="islet-widths" role="group" aria-label={t('终端宽度')} onKeyDown={move}>
      <strong>{t('终端宽度')}</strong>
      {presets.map(n => <button key={n} type="button" disabled={!preset(n)} aria-pressed={grid.cols === n}
        title={preset(n) ? undefined : t('当前窗口放不下这个列宽')} onClick={() => { setOpen(false); choose(n); }}>
        {t('{cols} 列', { cols: n })}{grid.cols === n && <Check size={15} />}</button>)}
      <button type="button" onClick={() => { setOpen(false); choose(); }}><RotateCcw size={14} />{t('恢复默认布局')}</button>
    </div>}
  </>;
}
