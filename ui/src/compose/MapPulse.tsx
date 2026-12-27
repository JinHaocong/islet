import React from 'react';

export interface MapPoint {
  x: number;
  y: number;
  tracking: boolean;
}

interface Props {
  point: MapPoint;
  left: number;
  top: number;
  photo: React.RefObject<HTMLImageElement>;
  map: React.RefObject<HTMLButtonElement>;
  clear: () => void;
}

/** 拖动时只有一个跟手的小点。点击时等到图片实际停稳再提示，连点、缩放和切图都会取消上一次提示。 */
export function MapPulse({ point, left, top, photo, map, clear }: Props) {
  const [arrived, setArrived] = React.useState<MapPoint>();
  const ring = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    if (point.tracking) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let active = true, timer: number;
    const show = () => {
      if (!active) return;
      setArrived(point);
      if (reduced.matches) timer = window.setTimeout(clear, 480);
    };
    const movement = photo.current?.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === 'transform');
    if (movement) void movement.finished.then(show, () => { if (active) clear(); });
    else show();
    reduced.addEventListener('change', clear);
    return () => { active = false; clearTimeout(timer); reduced.removeEventListener('change', clear); };
  }, [point, photo, clear]);

  const visible = point.tracking || arrived === point;
  React.useLayoutEffect(() => {
    // 极靠右下的目标可能被小地图本身挡住。只在目标与地图重叠时临时减淡缩略图。
    const box = map.current, stage = box?.parentElement;
    if (!box || !stage || !ring.current) return;
    const border = box.getBoundingClientRect(), frame = stage.getBoundingClientRect();
    ring.current.toggleAttribute('data-covered', frame.left + left >= border.left - 20 && frame.top + top >= border.top - 20);
  }, [visible, map, left, top]);
  return visible ? <span ref={ring} className="iv-map-pulse" aria-hidden="true" style={{ left, top }}
    data-x={point.x} data-y={point.y} data-phase={point.tracking ? 'tracking' : 'arrival'} onAnimationEnd={clear} /> : null;
}
