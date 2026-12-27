import { useEffect, useRef } from 'react';
import { useSeaMotion } from '../motionPreference';
import { seaPainter } from './ocean';

/** 动画仅存在于可见的新标签页。离开屏幕时停在当前帧，回来后从原来的位置接着跳。 */
export function SeaMotion({ paused = false }: { paused?: boolean }) {
  const enabled = useSeaMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const clock = useRef(0);
  useEffect(() => {
    const element = canvas.current;
    if (paused) return;
    const ctx = element?.getContext('2d');
    if (!element || !ctx) return;
    let paint: ReturnType<typeof seaPainter> | undefined;
    let visible = false, frame = 0, last = 0, next = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now < next || !paint) return;
      // 限到每秒 30 帧。系统唤醒或主线程忙碌时也不追赶错过的帧。
      if (last) clock.current += Math.min(now - last, 80);
      last = now;
      next = Math.max(now, next + 1000 / 30);
      paint(clock.current / 1000);
    };
    const resume = () => {
      cancelAnimationFrame(frame);
      last = next = 0;
      if (visible && !document.hidden) frame = requestAnimationFrame(draw);
    };
    const prepare = () => {
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      const scale = Math.min(devicePixelRatio, 2);
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      ctx.setTransform(element.width / width, 0, 0, element.height / height, 0, 0);
      paint = seaPainter(ctx, width, height, document.documentElement.dataset.theme === 'dark');
      paint(clock.current / 1000);
    };
    const resize = new ResizeObserver(prepare);
    const theme = new MutationObserver(prepare);
    const view = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; resume(); });
    resize.observe(element);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    view.observe(element);
    document.addEventListener('visibilitychange', resume);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect(); theme.disconnect(); view.disconnect();
      document.removeEventListener('visibilitychange', resume);
    };
  }, [enabled, paused]);
  return enabled ? <canvas ref={canvas} className="islet-sea-motion" data-paused={paused || undefined} aria-hidden="true" /> : null;
}
