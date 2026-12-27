import { FileCode2 } from 'lucide-react';
import React from 'react';
import { createPortal } from 'react-dom';

export interface FileSelection {
  paths: string[];
  origin?: { x: number; y: number };
}

/** 关闭面板前取坐标。多选取可见标签的中心，直接回车则从当前行的勾选框出发。 */
export function selection(paths: string[], basket: HTMLElement | null, row?: Element): FileSelection {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return { paths };
  const first = basket?.querySelector('.islet-ref-chip');
  if (basket && first) {
    const box = basket.getBoundingClientRect();
    const left = Math.max(box.left, first.getBoundingClientRect().left);
    const right = Math.min(box.right, basket.lastElementChild!.getBoundingClientRect().right);
    return { paths, origin: { x: (left + right) / 2, y: box.top + box.height / 2 } };
  }
  const box = row?.querySelector('i')?.getBoundingClientRect();
  return { paths, origin: box && { x: box.left + box.width / 2, y: box.top + box.height / 2 } };
}

/** 标签已在输入区可用。只有这层装饰参与位移，动画完成或中断都不改变选中的文件。 */
export function ReferenceFlight({ batch, tray, finish }: {
  batch: FileSelection; tray: React.RefObject<HTMLDivElement>; finish: () => void;
}) {
  const badge = React.useRef<HTMLSpanElement>(null);
  const [landed, setLanded] = React.useState(false);
  React.useLayoutEffect(() => {
    const node = badge.current, box = tray.current;
    if (!batch.origin || !node || !box) {
      const timer = window.setTimeout(finish, 460);
      return () => clearTimeout(timer);
    }
    // 窄窗换行时取本批第一行的中心，避免落在标签之间的空白处。
    const targets = Array.from(box.querySelectorAll('[data-arrival]'), el => el.getBoundingClientRect());
    const first = targets[0];
    if (!first || first.bottom < 0 || first.top > innerHeight) return finish();
    const last = targets.findLast(r => Math.abs(r.top - first.top) < 2)!;
    const x = (first.left + last.right) / 2, y = first.top + first.height / 2;
    const dx = batch.origin.x - x, dy = batch.origin.y - y;
    const arc = Math.min(28, Math.abs(dy) * .105, (innerWidth - Math.max(x, batch.origin.x)) / 3);
    node.style.left = `${x}px`; node.style.top = `${y}px`;
    // 用户可以立即换行。编辑框增高时，图标跟着新标签移动，避免停在上一行。
    const startTop = box.getBoundingClientRect().top;
    const resize = new ResizeObserver(() => { node.style.top = `${y + box.getBoundingClientRect().top - startTop}px`; });
    if (box.parentElement) resize.observe(box.parentElement);
    const offset = (x: number, y: number, scale: number) => `translate3d(${x}px,${y}px,0) scale(${scale})`;
    const animation = node.animate([
      { transform: offset(dx, dy, .89), opacity: .84, easing: 'cubic-bezier(.30,.06,.64,.51)' },
      { offset: .56, transform: offset(dx * .39 + arc, dy * .38, 1.04), opacity: 1, easing: 'cubic-bezier(.22,.275,.45,1)' },
      { offset: .88, transform: offset(dx * .02, 0, .98), opacity: .98 },
      { transform: offset(0, 0, .86), opacity: 0 },
    ], { duration: 240, fill: 'both' });
    animation.onfinish = () => setLanded(true);
    // 落点再亮约 100ms。后台页可能不再绘制，清理不依赖最后一帧。
    const timer = window.setTimeout(finish, 350);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const scroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(box)) finish();
    };
    motion.addEventListener('change', finish);
    document.addEventListener('visibilitychange', finish);
    window.addEventListener('resize', finish);
    window.addEventListener('scroll', scroll, true);
    return () => {
      clearTimeout(timer); resize.disconnect(); animation.onfinish = null; animation.cancel();
      motion.removeEventListener('change', finish);
      document.removeEventListener('visibilitychange', finish);
      window.removeEventListener('resize', finish);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [batch, finish, tray]);
  const count = batch.paths.length;
  return batch.origin && !landed ? createPortal(<span ref={badge} className="islet-ref-flight" data-count={count} aria-hidden="true">
    <FileCode2 size={15} />{count > 1 && <b>+{count}</b>}
  </span>, document.body) : null;
}
