import type { PanelName, Shown } from '.';

/** 记住浏览器要显示哪一个，页面随后再来读取。 */
export function panelStore() {
  let shown: Shown | null = null;
  const listeners = new Set<() => void>();
  return {
    show: (name: PanelName) => { shown = { name, visit: (shown?.visit ?? 0) + 1 }; for (const changed of listeners) changed(); },
    current: () => shown,
    watch: (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed); }; },
  };
}
