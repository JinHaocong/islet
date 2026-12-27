import type { Browser, Command, PanelName, ReminderMode } from '.';
import { Command as CommandId, PageCallbackRouter, PageHandlerFactory, PageHandlerRemote, Panel, PipeClientCallbackRouter, PipeRemote, Reminder } from './page.mojom-webui';
import { panelStore } from './panel';
import { pipeWriter } from './pipeWriter';

const REMINDERS: Record<ReminderMode, Reminder> = { action: Reminder.kAction, all: Reminder.kAll, mute: Reminder.kMute };
const PANELS: Record<number, PanelName> = { [Panel.kEnvironment]: 'environment', [Panel.kMenu]: 'menu', [Panel.kQuit]: 'quit' };
const COMMANDS: Record<Command, number> = { newTab: CommandId.kNewTab, newClaude: CommandId.kNewClaude, history: CommandId.kHistory, downloads: CommandId.kDownloads,
  bookmarks: CommandId.kBookmarks, extensions: CommandId.kExtensions, askToQuit: CommandId.kAskToQuit, quit: CommandId.kQuit };

/** 接到 Chromium 里的 `page_handler.cc`。 */
export function appBrowser(): Browser {
  const page = new PageCallbackRouter(), handler = new PageHandlerRemote();
  let ask: (() => void) | null = null;
  page.askBeforeClosing.addListener(() => ask?.());
  const panel = panelStore();
  page.showPanel.addListener((next: number) => panel.show(PANELS[next]));
  PageHandlerFactory.getRemote().createPageHandler(page.$.bindNewPipeAndPassRemote(), handler.$.bindNewPipeAndPassReceiver());
  if (location.search === '?test-reminders') {
    Object.assign(window, { isletTestReminder: (click = false) => handler.testReminder(click) });
  }
  return {
    openPipe: events => {
      const pipe = new PipeRemote(), client = new PipeClientCallbackRouter();
      let closed = false;
      const writer = pipeWriter(bytes => pipe.send(bytes), () => close());
      const close = () => {
        if (closed) return;
        closed = true;
        writer.stop();
        pipe.$.close(); client.$.close();
        events.onClose();
      };
      client.onOpen.addListener(events.onOpen);
      // 必须返回 Promise 作为答复，没有答复时通信库会断开这条通道。
      client.onData.addListener(async (bytes: number[]) => events.onData(Uint8Array.from(bytes)));
      client.onConnectionError.addListener(close);
      handler.openPipe(pipe.$.bindNewPipeAndPassReceiver(), client.$.bindNewPipeAndPassRemote());
      return { send: writer.send, close };
    },
    pickFolder: async () => (await handler.pickFolder()).folder,
    showPage: async (page, newTab) => (await handler.showPage(page, newTab)).shown,
    getReminder: async chat => {
      const { mode } = await handler.getReminder(chat);
      return mode === Reminder.kAll ? 'all' : mode === Reminder.kMute ? 'mute' : 'action';
    },
    setReminder: async (chat, mode) => (await handler.setReminder(chat, REMINDERS[mode])).saved,
    askBeforeClosing: next => { ask = next; handler.setAsksBeforeClosing(next !== null); },
    closeTab: kept => handler.closeTab(kept),
    panel: { ...panel, ready: (width, height) => handler.setPanelSize(width, height), close: () => handler.closePanel(), run: command => handler.runCommand(COMMANDS[command]) },
  };
}
