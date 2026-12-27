import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { attach, type Attachment } from '../backend/connection';

/** Claude 用这几个编号订阅和查询深浅色，xterm.js 还不支持，在这里补上。 */
const SCHEME_UPDATES = 2031, SCHEME_QUERY = 996;

/** 会话两侧跟随界面，中央终端保持深底，调色板与 Claude 收到的底色通知一致。 */
function theme(place: HTMLElement): ITheme {
  const style = getComputedStyle(place);
  const background = style.getPropertyValue('--islet-terminal-bg').trim();
  const foreground = style.getPropertyValue('--islet-terminal-ink').trim();
  return {
    background, foreground, cursor: foreground, cursorAccent: background, selectionBackground: '#50504b',
    black: '#353532', red: '#f09c92', green: '#8ad0a7', yellow: '#f2cc8c', blue: '#a4bbf9', magenta: '#d9b3ea', cyan: '#9dd3d9', white: '#d5d5d0',
    brightBlack: '#aaa9a2', brightRed: '#ffc2c6', brightGreen: '#c2e8cc', brightYellow: '#ffe0ad', brightBlue: '#bfdcff', brightMagenta: '#ebcdf8', brightCyan: '#b6ecec', brightWhite: '#f7f8f3',
  };
}

const openLink = (_: MouseEvent, url: string) => { if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener'); };

/** 方块和框线按整格绘制，行距放大后也不会断开。显卡不可用时自动改用普通方式。 */
function drawWithGpu(term: Terminal) {
  try {
    const gpu = new WebglAddon();
    gpu.onContextLoss(() => gpu.dispose());
    term.loadAddon(gpu);
  } catch { /* 用普通方式显示 */ }
}

export interface Grid { cols: number; rows: number; cell: number; gutter: number }
export interface ScreenEvents {
  onFirstOutput: () => void;
  onLive: () => void;
  onEnded: (code: number) => void;
  onLost: () => void;
  onGrid: (grid: Grid) => void;
}

/** 在 `place` 里显示一个会话。返回收尾函数，只断开画面，不结束会话。 */
export function showScreen(place: HTMLElement, chat: string, { onFirstOutput, onLive, onEnded, onLost, onGrid }: ScreenEvents) {
  const term = new Terminal({
    allowProposedApi: true, fontFamily: getComputedStyle(place).fontFamily, fontSize: 13, lineHeight: 1.4, theme: theme(place),
    linkHandler: { activate: openLink }, macOptionClickForcesSelection: true, cursorBlink: true, scrollback: 5000,
  });
  const fit = new FitAddon();
  term.loadAddon(fit); term.loadAddon(new Unicode11Addon()); term.loadAddon(new WebLinksAddon(openLink));
  term.unicode.activeVersion = '11';
  term.open(place);
  drawWithGpu(term);
  // 画面画在画布上，页面里没有文字，自动检查时从这里读取。
  Object.assign(window, { isletTerminal: term });

  let wantsScheme = false, stopped = false;
  const type = (text: string) => { if (!replaying && !stopped) connection.send({ type: 'type', text }); };
  const sendScheme = () => type('\x1b[?997;1n');
  const scheme = (on: boolean) => (params: (number | number[])[]) => { if (params.includes(SCHEME_UPDATES)) wantsScheme = on; return false; };
  term.parser.registerCsiHandler({ prefix: '?', final: 'h' }, scheme(true));
  term.parser.registerCsiHandler({ prefix: '?', final: 'l' }, scheme(false));
  // 补发之前的画面时也会经过这里，那时的询问已经答复过。
  let replaying = true;
  term.parser.registerCsiHandler({ prefix: '?', final: 'n' }, params => { if (params[0] !== SCHEME_QUERY) return false; if (!replaying) sendScheme(); return true; });
  // Claude 用 OSC 52 复制文字。只允许写，不让终端里的程序读取剪贴板。
  term.parser.registerOscHandler(52, data => {
    // 重放不能改写用户后来复制的内容。先限长再解码，损坏的数据不影响后续终端输出。
    if (replaying || stopped || data.length > 1024 * 1024) return true;
    const delimiter = data.indexOf(';');
    if (delimiter < 0) return true;
    const text = data.slice(delimiter + 1);
    if (!text || text === '?') return true;
    try {
      const bytes = Uint8Array.from(atob(text), char => char.charCodeAt(0));
      const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (value) void navigator.clipboard.writeText(value).catch(() => {});
    } catch { /* 不支持剪贴板或内容损坏时跳过这一条。 */ }
    return true;
  });

  let blank = true;
  const connection: Attachment = attach(chat, {
    onOutput: bytes => {
      if (blank && bytes.length) { blank = false; onFirstOutput(); }
      term.write(bytes);
    },
    onEvent: event => {
      // 尺寸变化要等前面的内容显示完，否则换行会错位。
      term.write('', () => {
        if (stopped) return;
        if (event.type === 'reset') { replaying = true; term.reset(); term.resize(event.cols, event.rows); }
        else if (event.type === 'resized') {
          // 在历史区阅读时，让 xterm 的标记跟随整行重排；底部和全屏程序交给 xterm 自己处理。
          const buf = term.buffer.active;
          const anchor = buf.type === 'normal' && buf.viewportY < buf.baseY
            ? term.registerMarker(buf.viewportY - buf.baseY - buf.cursorY) : undefined;
          term.resize(event.cols, event.rows);
          if (anchor && !anchor.isDisposed) { term.scrollToLine(anchor.line); anchor.dispose(); }
        }
        // 接回的会话可能曾使用别处的浅色终端，重放结束后同步当前底色。
        else if (event.type === 'live') { replaying = false; if (wantsScheme) sendScheme(); resize(); onLive(); }
        else { term.options.disableStdin = true; term.write('\x1b[?25l'); onEnded(event.code); }
      });
    },
    onLost: () => { term.options.disableStdin = true; onLost(); },
  });
  // 补发的内容里有以前的询问（例如查底色），xterm.js 会再答复一次，这些不能发给 Claude。
  term.onData(type);
  term.attachCustomKeyEventHandler(event => {
    if (event.key !== 'Enter' || !event.shiftKey || event.isComposing) return true;
    // Shift+回车换行，与 Claude 给其他终端配置的一样。
    if (event.type === 'keydown') type('\x1b\r');
    event.preventDefault();
    return false;
  });
  /** 剪贴板里只有图片时，按 Ctrl+V 的效果处理，由 Claude 自己读取图片。 */
  const paste = (event: ClipboardEvent) => {
    const data = event.clipboardData;
    if (!data || data.getData('text/plain') || ![...data.items].some(item => item.type.startsWith('image/'))) return;
    event.preventDefault(); event.stopPropagation(); type('\x16');
  };
  place.addEventListener('paste', paste, true);

  // 与 FitAddon 采用相同的滚动条占位。用渲染网格读实际等宽字宽，不依赖 xterm 私有对象。
  const grid = place.querySelector<HTMLElement>('.xterm-screen')!;
  const scrollbar = term.options.overviewRuler?.width || 14;
  const style = getComputedStyle(place);
  const gutter = scrollbar + parseFloat(style.getPropertyValue('--inset-start')) + parseFloat(style.getPropertyValue('--inset-end'));
  let timer = 0, dragging = false;
  const resize = (commit = true) => {
    if (commit) clearTimeout(timer);
    const size = fit.proposeDimensions();
    if (!size || size.cols <= 1 || size.rows <= 1 || !grid.offsetWidth || stopped) return;
    onGrid({ ...size, cell: grid.offsetWidth / term.cols, gutter });
    // 拖动中只更新预估行列，松手时再让 PTY 和 xterm 同步，避免反复重排和刷屏。
    if (dragging || !commit || replaying) return;
    timer = window.setTimeout(() => {
      // 取消拖动时 React 可能在下一帧才恢复面板宽度。不要把取消前的预估尺寸交给后台。
      if (stopped || dragging) return;
      const actual = fit.proposeDimensions();
      if (!actual || actual.cols <= 1 || actual.rows <= 1 || (actual.cols === term.cols && actual.rows === term.rows)) return;
      connection.send({ type: 'resize', cols: actual.cols, rows: actual.rows });
    }, 80);
  };
  // 其他标签页也可能改变同一 PTY。只有本页容器变化才发 resize，收到回放只读网格。
  const watchSize = new ResizeObserver(entries => resize(entries.some(entry => entry.target === place)));
  watchSize.observe(place);
  watchSize.observe(grid);
  // 等宽字体第一次用到时才加载，量好尺寸再告诉 Claude。
  void document.fonts.ready.then(() => { if (!stopped) resize(); });

  return {
    focus: () => term.focus(),
    drag: (active: boolean) => { dragging = active; resize(); },
    stop: () => {
      stopped = true; clearTimeout(timer); watchSize.disconnect();
      place.removeEventListener('paste', paste, true); connection.close(); term.dispose();
      Object.assign(window, { isletTerminal: undefined });
    },
  };
}
