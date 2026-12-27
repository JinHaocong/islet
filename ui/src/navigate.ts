import React from 'react';
import { flushSync } from 'react-dom';
import { browser } from './browser';

/** 当前地址拆成页面和它后面的部分。地址栏显示 `islet://settings/terminal`，页面实际的地址是 `chrome://islet/settings/terminal`。 */
export function route(): [page: string, rest: string] {
  const [page = '', ...rest] = location.pathname.slice(1).split('/');
  return [page, rest.join('/')];
}
const MOVED = 'islet-moved', RETARGET = 'islet-retarget';

/** 换到同一页面的另一部分，不重新加载，也不增加后退记录。 */
export const replaceRoute = (page: string) => {
  history.replaceState(null, '', '/' + page);
  if (page.startsWith('claude/')) window.dispatchEvent(new Event(RETARGET));
};
/** 换到另一个页面。已经在别的标签页打开时切换过去，否则在当前标签页里打开，可以后退。 */
export const go = async (page: string) => {
  if (await browser.showPage(page, false)) return;
  history.pushState(null, '', '/' + page);
  window.dispatchEvent(new Event(MOVED));
};
/** 切换到已经打开的标签页，没有时新开一个。 */
export const openPage = (page: string) => { void browser.showPage(page, true); };

/** 当前页面。`visit` 在每次换页时增加，换到同一个地址时页面也会重新开始。 */
export function useRoute() {
  const [current, setCurrent] = React.useState(() => ({ place: route(), visit: 0 }));
  React.useEffect(() => {
    let revision = 0;
    const update = () => {
      const place = route(), ticket = ++revision;
      const apply = () => setCurrent(({ visit }) => ({ place, visit: visit + 1 }));
      const between = (place[0] === 'claude' && document.querySelector('.islet-horizon .islet-wordmark')) ||
        (place[0] === 'newtab' && document.querySelector('.islet-back-home .islet-wordmark'));
      if (!between || document.hidden || !document.startViewTransition ||
        !matchMedia('(min-width: 700px) and (prefers-reduced-motion: no-preference)').matches) {
        apply();
        return;
      }
      // 只在本页视图之间共享字标。快速后退时，废弃还在等截图的旧导航。
      document.startViewTransition(() => { if (ticket === revision) flushSync(apply); });
    };
    // /clear 和 /resume 沿用当前终端，只同步编号，不增加 visit。
    const retarget = () => {
      const place = route();
      setCurrent(previous => previous.place[0] === 'claude' ? { ...previous, place } : previous);
    };
    window.addEventListener(RETARGET, retarget);
    for (const name of [MOVED, 'popstate']) window.addEventListener(name, update);
    return () => { revision++; window.removeEventListener(RETARGET, retarget); for (const name of [MOVED, 'popstate']) window.removeEventListener(name, update); };
  }, []);
  return current;
}
