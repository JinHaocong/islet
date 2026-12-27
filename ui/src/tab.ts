import React from 'react';
import type { ChatState } from './chats';

type TabIcon = 'terminal' | 'settings' | 'sliders' | 'island' | Extract<ChatState, 'waiting' | 'running'>;

/** 标签页图标。等你确认是橙色圆点，运行中是绿色圆点，颜色与会话列表里的相同。 */
const DOTS = { waiting: '#d35421', running: '#388362' };
const LINES: Record<Exclude<TabIcon, keyof typeof DOTS>, string> = {
  terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
  settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"></path><circle cx="12" cy="12" r="3"></circle>',
  sliders: '<path d="M4 6h10m4 0h2M4 12h2m4 0h10M4 18h8m4 0h4"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="14" cy="18" r="2"/>',
  island: '<path fill="#000" stroke="none" transform="translate(-1 -1) scale(.62)" d="M6 23a15 15 0 0 1 30 0C26 26 18 19 6 23ZM.5 26c11-4.1 20-1.7 25-.8 6.8 1.1 11 .5 15.8-.7C37.1 29.5 30 30 22 28.2c-6-1.6-11.5-1.4-17.5.2Zm6 5c9-3.2 19 1.7 28-.7-6 6.5-16.5.4-24 2.3Z"/>',
};

// 浏览器给图标 16 像素的位置，稿件里线条图标是 14、圆点是 8，所以画布比图标大一圈。
const CANVAS = '-1.714 -1.714 27.428 27.428';
// 线条画成黑色，浏览器会换成标签的文字颜色。圆点保持自己的颜色。
const image = (icon: TabIcon) => 'data:image/svg+xml,' + encodeURIComponent(icon in DOTS
  ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${CANVAS}"><circle cx="12" cy="12" r="6.857" fill="${DOTS[icon as keyof typeof DOTS]}"/></svg>`
  : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${CANVAS}" fill="none" stroke="#000" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${LINES[icon as keyof typeof LINES]}</svg>`);

/** 标签页上的标题和图标，由浏览器显示。 */
export function useTab(title: string, icon: TabIcon) {
  React.useEffect(() => { document.title = title; }, [title]);
  React.useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel=icon]') ?? document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' }));
    link.href = image(icon);
  }, [icon]);
}
