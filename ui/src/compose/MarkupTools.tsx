import { ArrowUpRight, Circle, Hand, Undo2 } from 'lucide-react';
import React from 'react';
import { t } from '../text';
import type { Picture } from './Images';
import { type Mark, markPath, lineWidth, markColor, outlineColor, outlineWidth } from './markup';

export type Tool = 'pan' | Mark['tool'];

interface ToolProps {
  tool: Tool;
  select: (tool: Tool) => void;
  disabled: boolean;
  undo: () => void;
  canUndo: boolean;
}

export function MarkupTools({ tool, select, disabled, undo, canUndo }: ToolProps) {
  const tools = [
    ['pan', Hand, t('平移'), 'H'], ['circle', Circle, t('画圈'), 'C'], ['arrow', ArrowUpRight, t('箭头'), 'A'],
  ] as const;
  return <div className="iv-draw" role="group" aria-label={t('标注工具')}>
    {tools.map(([name, Icon, label, key]) => <button type="button" key={name} data-tool={name} title={`${label} (${key})`}
      aria-label={label} aria-keyshortcuts={key} aria-pressed={tool === name} disabled={name !== 'pan' && disabled} onClick={() => select(name)}>
      <Icon size={18} />{name !== 'pan' && <span>{label}</span>}
    </button>)}
    <i />
    <button type="button" className="iv-undo" title={t('撤销') + ' (⌘Z)'} aria-label={t('撤销')} aria-keyshortcuts="Meta+Z Control+Z"
      disabled={!canUndo || disabled} onClick={undo}><Undo2 size={18} /><span>{t('撤销')}</span></button>
  </div>;
}

/** 预览与生成副本共享几何和描边，确保标注不因平移、缩放、压缩而错位。 */
export function Marks({ width, height, transform, marks }: { width: number; height: number; transform: string; marks: Mark[] }) {
  return <svg aria-hidden="true" className="iv-marks" width={width} height={height} viewBox={`0 0 ${width} ${height}`}
    fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ transform }}>
    {marks.map((mark, i) => {
      const d = markPath(mark, width, height);
      return <g key={i} data-stroke={mark.tool}>
        <path d={d} stroke={outlineColor} strokeWidth={outlineWidth(width, height)} />
        <path d={d} stroke={markColor} strokeWidth={lineWidth(width, height)} />
      </g>;
    })}
  </svg>;
}

/** 缩略图和小地图也预览未应用的笔迹。缩略图裁切比例与 object-fit: cover 一致。 */
export const Miniature = React.memo(function Miniature({ image, edits }: { image: Picture; edits?: Mark[] }) {
  const { width, height, url } = image.original ?? image;
  const marks = edits ?? image.marks;
  return <>
    <img src={url} alt="" draggable={false} />
    {!!marks?.length && <svg aria-hidden="true" className="iv-mini-marks" viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid slice" fill="none" stroke={markColor} strokeLinecap="round" strokeLinejoin="round">
      {marks.map((mark, i) => <path key={i} d={markPath(mark, width, height)} vectorEffect="non-scaling-stroke" />)}
    </svg>}
  </>;
});

/** 关闭预览只丢弃未应用的标注。默认焦点留在继续编辑，避免连续按回车误删。 */
export function DiscardMarks({ count, discard, resume }: { count: number; discard: () => void; resume: () => void }) {
  const box = React.useRef<HTMLDialogElement>(null);
  const title = React.useId();
  React.useLayoutEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={box} className="iv-discard-box" aria-labelledby={title} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); if (!event.repeat) resume(); }
  }}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); resume(); }}>
    <strong id={title}>{t('还有 {n} 张图片的标注未应用', { n: count })}</strong>
    <p>{t('关闭后将丢失未应用的标注。')}</p>
    <div><button type="button" className="iv-resume" onClick={resume}>{t('继续编辑')}</button>
      <button type="button" className="iv-discard" onClick={discard}>{t('放弃更改')}</button></div>
  </dialog>;
}
