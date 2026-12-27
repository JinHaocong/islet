/** 到后台服务的一条字节通道。 */
export interface Pipe { send: (bytes: Uint8Array<ArrayBuffer>) => void; close: () => void }
export interface PipeEvents { onOpen: () => void; onData: (bytes: Uint8Array) => void; onClose: () => void }

/** 从工具栏弹出的内容。`visit` 在每次打开时增加。 */
export type PanelName = 'environment' | 'menu' | 'quit';
export type ReminderMode = 'action' | 'all' | 'mute';
export interface Shown { name: PanelName; visit: number }
export type Command = 'newTab' | 'newClaude' | 'history' | 'downloads' | 'bookmarks' | 'extensions' | 'askToQuit' | 'quit';

/** 浏览器提供给页面的功能。正式版由 `chrome/browser/islet/ui/page_handler.cc` 实现，开发时用普通网页的功能代替。 */
export interface Browser {
  openPipe: (events: PipeEvents) => Pipe;
  /** 用系统窗口选择文件夹，取消时为 `null`。 */
  pickFolder: () => Promise<string | null>;
  /** 页面已经在别的标签页打开时切换过去，否则按 `newTab` 打开新标签页。返回 `false` 时由页面自己换。 */
  showPage: (page: string, newTab: boolean) => Promise<boolean>;
  /** 按聊天编号保存。即使会话移到后台，浏览器也能继续提醒。 */
  getReminder: (chat: string) => Promise<ReminderMode>;
  setReminder: (chat: string, mode: ReminderMode) => Promise<boolean>;
  /** 用户关闭标签页时先调用 `ask`，由页面决定关不关。为空时直接关闭。 */
  askBeforeClosing: (ask: (() => void) | null) => void;
  /** 关闭自己的标签页，并提示会话留在后台还是已经结束。 */
  closeTab: (kept: boolean) => void;
  /** 只有弹出的内容使用。 */
  panel: {
    current: () => Shown | null;
    watch: (changed: () => void) => () => void;
    /** 内容已经画好，尺寸变化时再调用一次。 */
    ready: (width: number, height: number) => void;
    close: () => void;
    run: (command: Command) => void;
  };
}

/** 正式版只能通过浏览器给的通道，普通网页里没有这个地址。 */
export const browser: Browser = location.protocol === 'chrome:'
  ? (await import('./app')).appBrowser() : (await import('./dev')).devBrowser();
