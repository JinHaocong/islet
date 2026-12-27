import { CircleCheck, Paperclip, RotateCcw, X } from 'lucide-react';
import React from 'react';
import type { ChatImage } from '../backend/protocol';
import { t } from '../text';
import { ImageViewer } from './ImageViewer';
import type { Mark } from './markup';
import { prepareImage } from './prepareImage';
import './markup-strip.css';

const kinds = ['png', 'jpeg', 'webp', 'gif'] as const;
const maxBytes = 8 * 1024 * 1024;
export interface Picture {
  name: string; size: number; originalSize: number; url: string; kind: ChatImage['kind']; compressed: boolean;
  width: number; height: number;
  source: File; original?: Picture; marks?: Mark[]; animated?: boolean;
}

/** 只传预览中的图片内容和类型，不传用户文件名或真实路径。 */
export function payload({ kind, url }: Picture): ChatImage {
  return { kind, data: url.slice(url.indexOf(',') + 1) };
}

async function read(input: File, original?: Picture, marks?: Mark[]): Promise<Picture> {
  if (!kinds.some(k => input.type === 'image/' + k)) throw new Error('type');
  // 保存一份内存快照。即使本地截图被替换或删除，后续标注也只从导入时的字节重新绘制。
  const source = original?.source ?? new File([await input.arrayBuffer()], input.name, { type: input.type });
  const { file, animated } = await prepareImage(source, marks);
  const kind = kinds.find(k => file.type === 'image/' + k);
  if (!kind || !file.size) throw new Error();
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = reject;
    reader.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode();
  return { name: file.name, size: file.size, originalSize: source.size, compressed: file !== source && kind === 'jpeg', url, kind,
    width: img.naturalWidth, height: img.naturalHeight, source, original, marks, animated };
}

export function usePictures() {
  const [images, setImages] = React.useState<Picture[]>([]);
  const [problem, setProblem] = React.useState('');
  const [operation, setOperation] = React.useState<'read' | 'mark'>();
  const busy = React.useRef(false);
  async function add(files: File[]) {
    if (busy.current || !files.length) return;
    const bytes = images.reduce((sum, image) => sum + image.originalSize, 0) + files.reduce((sum, file) => sum + file.size, 0);
    if (images.length + files.length > 8 || bytes > maxBytes) {
      setProblem(t('最多添加 8 张图片，总大小不能超过 8 MB。'));
      return;
    }
    busy.current = true;
    setProblem(''); setOperation('read');
    try {
      const added: Picture[] = [];
      for (const file of files) added.push(await read(file));
      setImages(current => [...current, ...added]);
    } catch (error) {
      setProblem(error instanceof Error && error.message === 'animated'
        ? t('动图超过 256 KB，无法保留动画，请选择更小的图片。')
        : t('图片未添加，请选择能打开的 PNG、JPEG、WebP 或 GIF。'));
    }
    finally { busy.current = false; setOperation(undefined); }
  }
  function remove(index: number) {
    if (busy.current) return;
    setProblem('');
    setImages(current => current.filter((_, i) => i !== index));
  }
  async function apply(index: number, marks: Mark[]) {
    const image = images[index];
    if (busy.current || !image || image.animated) return false;
    const original = image.original ?? image;
    busy.current = true;
    setOperation('mark');
    try {
      // 始终只持有一个未标注版本。清除最后一笔时直接复用它，连压缩前后的字节都不变。
      const next = marks.length ? await read(original.source, original, marks) : original;
      setImages(current => current.map(item => item === image ? next : item));
      setProblem('');
      return true;
    } catch {
      // 查看器保留本次笔迹并显示错误，已选附件不变。
      return false;
    } finally { busy.current = false; setOperation(undefined); }
  }
  return { images, problem, reading: !!operation, adding: operation === 'read', add, remove, apply, dismiss: () => setProblem('') };
}

type Pictures = ReturnType<typeof usePictures>;

export function AddPicture({ pictures }: { pictures: Pictures }) {
  const picker = React.useRef<HTMLInputElement>(null);
  return <>
    <input hidden ref={picker} type="file" multiple accept={kinds.map(kind => 'image/' + kind).join(',')}
      onChange={event => { void pictures.add(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
    <button type="button" className="islet-clip" title={t('添加图片')} aria-label={t('添加图片')}
      disabled={pictures.reading || pictures.images.length === 8} onClick={() => picker.current?.click()}><Paperclip size={17} /></button>
  </>;
}

export function ImageStrip({ pictures, locked }: { pictures: Pictures; locked: boolean }) {
  const [selected, select] = React.useState<number>();
  const [last, setLast] = React.useState(-1);
  const strip = React.useRef<HTMLUListElement>(null);
  const marked = pictures.images[last]?.original ? last : pictures.images.findLastIndex(img => img.original);
  async function apply(index: number, marks: Mark[]) {
    if (locked || !await pictures.apply(index, marks)) return false;
    setLast(index);
    return true;
  }
  return <>
    {pictures.images.length > 0 && <ul className="islet-files" ref={strip}>{pictures.images.map((image, index) =>
      <li key={index} data-marked={image.original ? true : undefined}>
        <button type="button" className="islet-preview" title={image.name} aria-label={t('预览 {name}', { name: image.name })} onClick={() => select(index)}>
          <img src={image.url} alt="" /><span>{image.name}<small>{image.marks?.length
            ? t('副本 · {n} 笔标注', { n: image.marks.length })
            : <>{Math.ceil(image.size / 1024)} KB{image.compressed && t(' · 已压缩')}</>}</small></span>
        </button>
        <button type="button" disabled={locked} aria-label={t('移除 {name}', { name: image.name })} onClick={() => {
          // dialog.close() 与 close 事件相差一帧。用户可能在事件送达前已移除正在预览的图片。
          select(undefined);
          pictures.remove(index);
          if (index <= last) setLast(index === last ? -1 : last - 1);
        }}><X size={14} /></button>
      </li>)}</ul>}
    {marked >= 0 && <div className="islet-receipt islet-copy-notice">
      <CircleCheck size={18} />
      <span role="status"><strong>{t('已使用标注副本 · {name}', { name: pictures.images[marked].name })}</strong>
        <small>{t('原图已保留。点击附件可继续标注。')}</small></span>
      <button type="button" className="islet-revert-image" disabled={locked} onClick={() => {
        strip.current?.children[marked]?.querySelector('button')?.focus({ preventScroll: true });
        void apply(marked, []);
      }}><RotateCcw size={14} />{t('恢复原图')}</button>
    </div>}
    {selected !== undefined && <ImageViewer images={pictures.images} index={selected} locked={locked} apply={apply} close={() => select(undefined)} />}
    {pictures.adding && <p className="islet-file-hint" role="status">{t('正在读取图片…')}</p>}
    {pictures.problem && <p className="islet-file-hint" role="alert">{pictures.problem}
      <button type="button" aria-label={t('关闭')} onClick={pictures.dismiss}><X size={14} /></button></p>}
  </>;
}
