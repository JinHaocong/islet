import React from 'react';
import './field-target.css';

/** 只响应来自明确入口的一次定位。调整设置后立即收起标记，焦点留在原生控件上。 */
export function FieldTarget({ active, children }: { active: boolean; children: React.ReactNode }) {
  const wrapper = React.useRef<HTMLSpanElement>(null);
  const [marked, setMarked] = React.useState(false);
  React.useLayoutEffect(() => {
    const control = wrapper.current?.querySelector<HTMLInputElement | HTMLSelectElement>('input,select');
    if (!active || !control) return;
    control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    control.focus({ preventScroll: true });
    if (control instanceof HTMLInputElement) control.select();
    setMarked(true);
    const timer = window.setTimeout(() => setMarked(false), 2400);
    return () => clearTimeout(timer);
  }, [active]);
  if (!active) return <>{children}</>;
  return <span className="islet-field-target" ref={wrapper} onInput={() => setMarked(false)} onBlur={() => setMarked(false)}>
    {children}
    {marked && <svg aria-hidden="true" viewBox="0 0 92 51" preserveAspectRatio="none">
      <path pathLength="1" d="M65 8 C38 -1 5 8 5 26 C5 38 23 44 45 44 C71 44 90 35 87 21 C85 7 53 3 31 10" />
    </svg>}
  </span>;
}
