import { ChevronLeft, ChevronRight, Eye, Minus, Plus, X } from 'lucide-react';
import React from 'react';
import { t } from '../text';
import { useBackdrop } from '../useBackdrop';
import type { Picture } from './Images';
import { MapPulse, type MapPoint } from './MapPulse';
import { DiscardMarks, Marks, MarkupTools, Miniature, type Tool } from './MarkupTools';
import type { Mark } from './markup';
import './image-viewer.css';

interface Props {
  images: Picture[];
  index: number;
  locked: boolean;
  apply: (index: number, marks: Mark[]) => Promise<boolean>;
  close: () => void;
}
interface View { x: number; y: number; scale: number | null }
interface Drag { pointer: number; map: boolean; moved?: boolean; x: number; y: number; startX: number; startY: number; stroke?: Mark }
const empty: Mark[] = [];
const steps = [.125, .25, .5, .75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const fit: View = { x: .5, y: .5, scale: null };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** 记录视口中心在原图中的相对坐标。切到小图时只约束显示区域，保留大图的观察点。 */
function bounds(image: Picture, width: number, height: number, view: View) {
  const minimum = Math.min(1, Math.max(1, width - 24) / image.width, Math.max(1, height - 24) / image.height);
  const scale = Math.max(view.scale ?? minimum, minimum);
  const w = image.width * scale, h = image.height * scale;
  const dx = Math.min(.5, width / 2 / w), dy = Math.min(.5, height / 2 / h);
  const cx = clamp(view.x, dx, 1 - dx), cy = clamp(view.y, dy, 1 - dy);
  return { minimum, scale, w, h, cx, cy, dx, dy,
    transform: `translate(${width / 2 - cx * w}px, ${height / 2 - cy * h}px) scale(${scale})` };
}

/** 按原图比例存储坐标。指针可以拖出图片，但只能在图片内落笔。 */
function strokeAt(start: Mark, rect: DOMRect, event: React.PointerEvent): Mark | undefined {
  const x2 = clamp((event.clientX - rect.left) / rect.width, 0, 1);
  const y2 = clamp((event.clientY - rect.top) / rect.height, 0, 1);
  const dx = Math.abs(x2 - start.x1) * rect.width, dy = Math.abs(y2 - start.y1) * rect.height;
  if (Math.hypot(dx, dy) < 5 || (start.tool === 'circle' && Math.min(dx, dy) < 4)) return;
  return { ...start, x2, y2 };
}

export function ImageViewer({ images, index, close, locked, apply }: Props) {
  const [selected, select] = React.useState(index);
  const [view, setView] = React.useState<View>(fit);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const dialog = React.useRef<HTMLDialogElement>(null);
  const stage = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<HTMLButtonElement>(null);
  const drag = React.useRef<Drag>();
  const [point, setPoint] = React.useState<MapPoint>();
  const clearPoint = React.useCallback(() => setPoint(undefined), []);
  const strip = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const photo = React.useRef<HTMLImageElement>(null);
  const saving = React.useRef(false);
  const [tool, chooseTool] = React.useState<Tool>('pan');
  const [edits, setEdits] = React.useState<Record<number, Mark[]>>({});
  const [stroke, setStroke] = React.useState<Mark>();
  const [comparing, compare] = React.useState(false);
  const [confirming, confirm] = React.useState(false);
  const [status, setStatus] = React.useState<'saving' | 'error' | 'next'>();
  const image = images[selected].original ?? images[selected];
  const marks = edits[selected] ?? images[selected].marks ?? empty;
  const dirty = Object.keys(edits);
  const disabled = !!image.animated || locked || status === 'saving';
  const activeTool = disabled ? 'pan' : tool;
  const busy = status === 'saving';
  const { width, height } = size;
  const { minimum, scale, w, h, cx, cy, dx, dy, transform } = bounds(image, width, height, view);
  const canPan = w > width || h > height;
  const count = images.length;
  const backdrop = useBackdrop(dismiss);
  React.useLayoutEffect(clearPoint, [clearPoint, width, height, selected, confirming, busy, comparing]);
  React.useLayoutEffect(() => {
    const box = stage.current!;
    dialog.current!.showModal();
    box.focus({ preventScroll: true });
    const measure = () => setSize({ width: box.clientWidth, height: box.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  React.useLayoutEffect(() => {
    strip.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  // 只围绕指针改变倍率。用函数式状态更新合并同一帧的多次滚轮输入。
  const zoom = React.useCallback((amount: number, anchor?: { clientX: number; clientY: number }, wheel = false) => {
    clearPoint();
    const rect = stage.current!.getBoundingClientRect();
    const x = anchor ? anchor.clientX - rect.left - rect.width / 2 : 0;
    const y = anchor ? anchor.clientY - rect.top - rect.height / 2 : 0;
    stage.current!.toggleAttribute('data-smooth', !wheel);
    setView(old => {
      const prev = bounds(image, width, height, old);
      const target = clamp(wheel ? prev.scale * amount : amount, prev.minimum, 4);
      if (target === prev.scale && wheel) return old;
      if (target === prev.minimum && amount !== 1) return fit;
      const delta = 1 / prev.scale - 1 / target;
      return { x: prev.cx + x * delta / image.width, y: prev.cy + y * delta / image.height, scale: target };
    });
  }, [image, width, height, clearPoint]);
  React.useLayoutEffect(() => {
    const box = stage.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (drag.current || !event.deltaY) return;
      const speed = event.deltaMode === 1 ? .042 : event.ctrlKey ? .009 : .0027;
      zoom(Math.exp(-event.deltaY * speed), event, true);
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => box.removeEventListener('wheel', wheel);
  }, [zoom]);
  function release() {
    const held = drag.current;
    drag.current = undefined;
    setStroke(undefined);
    stage.current?.removeAttribute('data-drag');
    const owner = held?.map ? map.current : stage.current;
    if (held && owner?.hasPointerCapture(held.pointer)) owner.releasePointerCapture(held.pointer);
  }
  React.useEffect(() => {
    const stop = () => { release(); compare(false); clearPoint(); };
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => { window.removeEventListener('blur', stop); document.removeEventListener('visibilitychange', stop); };
  }, [clearPoint]);
  function switchTo(next: number) {
    if (saving.current || confirming || drag.current) return;
    stage.current?.removeAttribute('data-smooth');
    compare(false); setStatus(undefined);
    select((next + count) % count);
  }
  function change(next: Mark[]) {
    // 未修改的旧笔迹沿用原对象。加一笔再撤销时无需重新生成附件。
    const initial = images[selected].marks ?? empty;
    const updated = { ...edits };
    if (next.length === initial.length && initial.every((mark, i) => next[i] === mark)) delete updated[selected];
    else updated[selected] = next;
    setEdits(updated); setStatus(undefined);
  }
  function undo() {
    if (disabled || comparing || drag.current || !marks.length) return;
    if (marks.length === 1) stage.current?.focus({ preventScroll: true });
    change(marks.slice(0, -1));
  }
  function dismiss() {
    if (saving.current) return;
    if (drag.current || comparing) { release(); clearPoint(); compare(false); return; }
    if (dirty.length) confirm(true);
    else dialog.current?.close();
  }
  async function save() {
    if (saving.current || disabled || comparing || drag.current || !edits[selected]) return;
    saving.current = true; setStatus('saving');
    try {
      if (!await apply(selected, marks)) { setStatus('error'); return; }
      // 用户每次只确认当前图。其余未应用的图逐张保留，避免关闭时悄悄丢失。
      const remaining = { ...edits };
      delete remaining[selected];
      const next = images.findIndex((_, i) => remaining[i]);
      if (next === -1) dialog.current?.close();
      else {
        setEdits(remaining); select(next); setStatus('next');
        stage.current?.removeAttribute('data-smooth');
      }
    } catch { setStatus('error'); }
    finally {
      saving.current = false;
      if (dialog.current?.open) stage.current?.focus({ preventScroll: true });
    }
  }
  const step = (up: boolean) => zoom(up ? steps.find(n => n > scale + .001) ?? 4 : steps.findLast(n => n < scale - .001) ?? 0);
  function beginCompare() {
    // 对照时会禁用绘制、撤销和应用按钮。先移走焦点，保证松开 O 仍由这个弹窗接收。
    if (document.activeElement?.closest('.iv-draw, .iv-apply')) stage.current?.focus({ preventScroll: true });
    compare(true);
  }
  const compareKey = (event: React.KeyboardEvent) => event.code === 'KeyO' ||
    ((event.target as Element).closest('.iv-original') && (event.key === ' ' || event.key === 'Enter'));
  const keys = (event: React.KeyboardEvent) => {
    if (confirming || event.altKey || event.nativeEvent.isComposing) return;
    // 连按 Esc 时原生 dialog 的后续 cancel 可能不可取消，在按键阶段先保护尚未应用的笔迹。
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) dismiss();
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      if (!event.shiftKey && event.code === 'KeyZ') { event.preventDefault(); undo(); }
      return;
    }
    if (saving.current || drag.current) return;
    if (compareKey(event)) {
      event.preventDefault();
      if (marks.length && !event.repeat) beginCompare();
      return;
    }
    if (comparing) return;
    switch (event.key) {
      case 'ArrowLeft': switchTo(selected - 1); break;
      case 'ArrowRight': switchTo(selected + 1); break;
      case '+': case '=': step(true); break;
      case '-': step(false); break;
      case '0': zoom(0); break;
      case '1': zoom(1); break;
      case 'c': if (!disabled) chooseTool('circle'); break;
      case 'a': if (!disabled) chooseTool('arrow'); break;
      case 'h': chooseTool('pan'); break;
      default: return;
    }
    event.preventDefault(); event.stopPropagation();
  };
  function locate(x: number, y: number, tracking: boolean, smooth: boolean) {
    stage.current?.toggleAttribute('data-smooth', smooth);
    // 视口中心不能越过图片边界。保留原始落点，边缘位置的提示环仍然对准点中的像素。
    setView({ x: clamp(x, dx, 1 - dx), y: clamp(y, dy, 1 - dy), scale });
    setPoint({ x, y, tracking });
  }
  function navigateMap(event: React.PointerEvent, tracking: boolean, smooth = false) {
    const r = map.current?.getBoundingClientRect();
    if (!r?.width || !r.height) return;
    locate(clamp((event.clientX - r.x) / r.width, 0, 1), clamp((event.clientY - r.y) / r.height, 0, 1), tracking, smooth);
  }
  function pan(event: React.PointerEvent) {
    const held = drag.current;
    if (!held || held.pointer !== event.pointerId) return;
    if (held.stroke) {
      setStroke(strokeAt(held.stroke, photo.current!.getBoundingClientRect(), event));
    } else if (held.map) {
      if (!held.moved && Math.hypot(event.clientX - held.startX, event.clientY - held.startY) < 3) return;
      held.moved = true;
      navigateMap(event, true);
    } else {
      setView({ x: clamp(held.x - (event.clientX - held.startX) / w, dx, 1 - dx),
        y: clamp(held.y - (event.clientY - held.startY) / h, dy, 1 - dy), scale });
    }
  }
  function start(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current || comparing || saving.current) return;
    const fromMap = !!map.current?.contains(event.target as Node);
    const el = event.currentTarget;
    clearPoint();
    if (!fromMap) el.removeAttribute('data-smooth');
    const held: Drag = { pointer: event.pointerId, map: fromMap, x: cx, y: cy, startX: event.clientX, startY: event.clientY };
    if (!fromMap && activeTool !== 'pan') {
      const r = photo.current!.getBoundingClientRect();
      const x = (event.clientX - r.left) / r.width, y = (event.clientY - r.top) / r.height;
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
      held.stroke = { tool: activeTool, x1: x, y1: y, x2: x, y2: y };
    } else if (!canPan) return;
    event.preventDefault(); el.focus({ preventScroll: true });
    // 小地图自己捕获指针。连续点按的 dblclick 才能认出原目标，避免误触大图缩放。
    (fromMap ? map.current! : el).setPointerCapture(event.pointerId);
    drag.current = held;
    if (!fromMap && !held.stroke) el.dataset.drag = 'true';
  }
  function finish(event: React.PointerEvent<HTMLDivElement>) {
    const held = drag.current;
    if (!held || held.pointer !== event.pointerId) return;
    if (held.map) {
      if (event.type === 'pointerup') navigateMap(event, false, !held.moved);
      else clearPoint();
    } else if (event.type === 'pointerup' && held.stroke && !disabled) {
      const next = strokeAt(held.stroke, photo.current!.getBoundingClientRect(), event);
      if (next) change([...marks, next]);
    }
    release();
  }
  const mapScale = Math.min(176 / image.width, 116 / image.height);
  return <dialog {...backdrop} ref={dialog} className="islet-lightbox islet-image-viewer" aria-labelledby={id} aria-busy={busy}
    onClose={event => { if (event.target === dialog.current) close(); }} onKeyDown={keys}
    onKeyUp={event => { if (compareKey(event)) compare(false); }}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onDrop={event => { event.preventDefault(); event.stopPropagation(); }}>
    <header>
      <div className="iv-title" aria-live="polite"><strong id={id} title={image.name}>{image.name}</strong><small>{image.width} × {image.height}</small></div>
      <div className="iv-tools">
        <button type="button" aria-label={t('缩小')} title={t('缩小') + ' (−)'} disabled={scale <= minimum} onClick={() => step(false)}><Minus size={17} /></button>
        <output aria-label={t('缩放比例')}>{Math.round(scale * 100)}%</output>
        <button type="button" aria-label={t('放大')} title={t('放大') + ' (+)'} disabled={scale >= 4} onClick={() => step(true)}><Plus size={17} /></button>
        <i />
        <button type="button" title={t('适应窗口') + ' (0)'} aria-pressed={view.scale === null} onClick={() => zoom(0)}>{t('适应')}</button>
        <button type="button" title={t('原始大小') + ' (1)'} aria-pressed={view.scale !== null && scale === 1} onClick={() => zoom(1)}>{t('原大')}</button>
      </div>
      <div className="iv-quick">
        <button type="button" className="iv-original" aria-label={t('按住看原图')} aria-pressed={comparing} title={t('按住看原图') + ' (O)'}
          disabled={!marks.length || busy} aria-keyshortcuts="O" onContextMenu={event => event.preventDefault()}
          onPointerDown={event => {
            if (event.button !== 0 || drag.current) return;
            event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); beginCompare();
          }} onPointerUp={() => compare(false)} onPointerCancel={() => compare(false)} onLostPointerCapture={() => compare(false)}
          onBlur={() => compare(false)}><Eye size={17} /><span>{comparing ? t('松开看标注') : t('按住看原图')}</span></button>
        <i />
        <button type="button" aria-label={t('关闭')} disabled={busy} title={t('关闭') + ' (Esc)'} onClick={dismiss}><X size={18} /></button>
      </div>
    </header>
    <div className="iv-stage" ref={stage} tabIndex={0} role="group" aria-label={t('图片查看区')} data-pan={canPan || undefined}
      data-original={comparing || undefined} data-drawing={activeTool !== 'pan' || undefined}
      onPointerDown={start} onPointerMove={pan} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onDoubleClick={event => { if (activeTool === 'pan' && !map.current?.contains(event.target as Node)) zoom(scale >= 1.99 ? 0 : scale < .99 ? 1 : 2, event); }}>
      <img ref={photo} className="iv-photo" draggable={false} src={image.url} alt={image.name} width={image.width} height={image.height} style={{ transform }} />
      <Marks width={image.width} height={image.height} transform={transform} marks={stroke ? [...marks, stroke] : marks} />
      {canPan && <button type="button" ref={map} className="iv-map" aria-label={t('定位图片区域')} title={t('点按或拖动定位')}
        style={{ width: image.width * mapScale, height: image.height * mapScale }}
        onClick={event => { if (!event.detail && !comparing && !busy) locate(.5, .5, false, true); }}>
        <Miniature image={image} edits={marks} />
        <i style={{ left: `${(cx - dx) * 100}%`, top: `${(cy - dy) * 100}%`, width: `${dx * 200}%`, height: `${dy * 200}%` }} />
      </button>}
      {point && canPan && <MapPulse point={point} photo={photo} map={map} clear={clearPoint}
        left={width / 2 + (point.x - cx) * w} top={height / 2 + (point.y - cy) * h} />}
      {status === 'error' && <span role="alert" className="iv-error">{t('未能生成副本，标注已保留，请重试。')}</span>}
      {status === 'next' && <span role="status" className="iv-next">{t('上一张已更新，请确认这张图的标注。')}</span>}
    </div>
    <footer>
      <MarkupTools tool={activeTool} select={chooseTool} disabled={disabled || comparing} canUndo={!!marks.length} undo={undo} />
      {count > 1 &&
        <div className="iv-switcher">
          <button type="button" title={t('上一张') + ' (←)'} aria-label={t('上一张')} onClick={() => switchTo(selected - 1)}><ChevronLeft size={18} /></button>
          <div className="iv-strip" ref={strip}>{images.map((img, n) => <button key={n} type="button" title={img.name}
            aria-label={t('第 {n} 张，{name}', { n: n + 1, name: img.name }) + (edits[n] ? ' · ' + t('未应用') : '')}
            disabled={busy} data-pending={!!edits[n] || undefined} aria-pressed={selected === n} onClick={() => switchTo(n)}>
            <Miniature image={img} edits={edits[n]} /></button>)}</div>
          <button type="button" title={t('下一张') + ' (→)'} aria-label={t('下一张')} onClick={() => switchTo(selected + 1)}><ChevronRight size={18} /></button>
        </div>}
      <div className="iv-confirm">
        {image.animated ? <span>{t('动图仅可预览')}</span> : <>
          <span aria-live="polite">{marks.length > 0 && t('{n} 笔标注', { n: marks.length })}</span>
          <button type="button" className="iv-apply" disabled={!edits[selected] || disabled || comparing} onClick={() => void save()}>
            {busy ? t('正在生成副本…') : !marks.length && edits[selected] ? t('恢复原图') : t('使用标注副本')}
          </button>
        </>}
      </div>
    </footer>
    {confirming && <DiscardMarks count={dirty.length} resume={() => confirm(false)} discard={() => dialog.current?.close()} />}
  </dialog>;
}
