import type { Browser, PanelName } from '.';
import { panelStore } from './panel';

declare global {
  interface Window {
    /** 只在开发时有，检查脚本用它代替浏览器的动作。 */
    isletBrowser?: Browser & { ask: (() => void) | null; showPanel: (name: PanelName) => void; did: string[] };
  }
}

export function devBrowser(): Browser {
  const panel = panelStore(), did: string[] = [];
  const opened = new Map<string, Window>();
  const browser: NonNullable<Window['isletBrowser']> = {
    ask: null, did, showPanel: panel.show,
    openPipe: events => {
      const socket = new WebSocket(`ws://${location.host}/islet-bridge`);
      socket.binaryType = 'arraybuffer';
      socket.onopen = events.onOpen;
      socket.onmessage = event => events.onData(new Uint8Array(event.data as ArrayBuffer));
      socket.onclose = events.onClose;
      return { send: bytes => socket.send(bytes), close: () => socket.close() };
    },
    pickFolder: () => Promise.resolve(window.prompt('文件夹的完整路径（只在开发时出现）')),
    showPage: async (page, newTab) => {
      if (!newTab && page === 'newtab/return-draft') {
        try {
          if (!window.opener || window.opener.closed || !window.opener.location.pathname.startsWith('/newtab')) return false;
          window.opener.focus(); return true;
        } catch { return false; }
      }
      if (!newTab) return false;
      const key = page.startsWith('newtab/claude?reuse=') || page.startsWith('claude/') ? '/' + page : '';
      const tab = opened.get(key);
      try {
        if (tab && !tab.closed && tab.location.href === location.origin + key) { tab.focus(); return true; }
      } catch { /* 原标签页已离开开发站点。 */ }
      const created = window.open('/' + page, '_blank');
      if (key && created) opened.set(key, created);
      return !!created;
    },
    // 预览不触发桌面通知，选项在预览站点内按聊天编号隔离。
    getReminder: async chat => {
      const value = localStorage.getItem('islet-reminder-' + chat);
      return value === 'all' || value === 'mute' ? value : 'action';
    },
    setReminder: async (chat, mode) => { localStorage.setItem('islet-reminder-' + chat, mode); return true; },
    askBeforeClosing: ask => { browser.ask = ask; },
    closeTab: () => window.close(),
    panel: { ...panel, ready: (width, height) => did.push(`${width}x${height}`), close: () => did.push('close'), run: command => did.push(command) },
  };
  window.isletBrowser = browser;
  return browser;
}
