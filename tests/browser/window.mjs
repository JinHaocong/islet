// 打开完整窗口，在后台点按按钮和截图，不移动鼠标，也不把窗口带到前面。点按通过 Orca 的 computer 命令完成，需要辅助功能权限。
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sample } from '../sample.mjs';
import { launch, pause } from './chromium.mjs';

const ORCA = process.env.ORCA_CLI_COMMAND ?? 'orca';
/** 被别的窗口挡住时照常画，截图才是最新的内容。 */
const HIDDEN = ['--disable-backgrounding-occluded-windows'];

/** `page` 是第一个标签页的地址，或者根据演示资料算出地址的函数，`size` 是窗口大小，`demo` 传给 `sample`。 */
export async function openWindow({ page = 'chrome://newtab', size = [1280, 800], demo = {}, args = [], shared, normal = false } = {}) {
  const made = shared ?? await sample(demo), place = 40 + process.pid % 6 * 20;
  if (!shared && demo.fresh) {
    mkdirSync(made.user.at('.islet'), { recursive: true });
    writeFileSync(made.user.at('.islet/config.json'), JSON.stringify({ proxy: { kind: 'http', port: made.proxy.port } }));
  }
  const url = typeof page === 'function' ? page(made) : page;
  const app = await launch({ user: made.user, service: made.env, reuseService: Boolean(shared), shown: true,
    startPage: normal ? url : undefined, args: [`--window-size=${size}`, `--window-position=${place},${place}`, ...HIDDEN, ...args] });
  const target = 'pid:' + app.child.pid;
  /** 命令失败时不报错，由调用的地方根据结果判断。 */
  const orca = (...options) => {
    try { return JSON.parse(execFileSync(ORCA, ['computer', ...options, '--app', target, '--json'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 })); }
    catch (error) { return JSON.parse(error.stdout?.toString() || '{"ok":false}'); }
  };
  if (!normal) await app.send('Target.createTarget', { url, newWindow: true, background: true });
  const windows = () => orca('list-windows').result?.windows ?? [];
  for (let i = 0; i < 40 && !windows().length; i++) await pause(100);
  await pause(800);
  const tree = query => orca('get-app-state', '--no-screenshot', ...query ? ['--query', query] : []).result?.snapshot?.treeText ?? '';
  /** 点按名称里含这几个字的按钮或菜单项。 */
  const press = async label => {
    for (let i = 0; i < 20; i++) {
      const line = tree(label).split('\n').find(text => text.includes(label) && /button|menu item/i.test(text)), index = line?.match(/\d+/)?.[0];
      if (index) return orca('click', '--no-screenshot', '--element-index', index);
      await pause(150);
    }
    throw new Error('没有找到按钮 ' + label);
  };
  /** 按快捷键，例如 `CmdOrCtrl+W`。 */
  const key = keys => orca('hotkey', '--no-screenshot', '--allow-system-shortcut', '--key', keys);
  /** 弹出的内容是单独的窗口，按实际位置叠在主窗口上，得到用户看到的样子。 */
  const shot = async file => {
    const list = windows().sort((a, b) => b.width * b.height - a.width * a.height), folder = mkdtempSync('/private/tmp/islet-shot.');
    const images = list.map((item, index) => { const path = join(folder, index + '.png'); execFileSync('/usr/sbin/screencapture', ['-x', '-o', '-a', '-l', String(item.id), path]); return path; });
    const layers = list.slice(1).map((item, index) => `[${index ? 'v' + index : '0'}][${index + 1}]overlay=${item.x - list[0].x}:${item.y - list[0].y}[v${index + 1}]`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...images.flatMap(path => ['-i', path]), ...layers.length ? ['-filter_complex', layers.join(';'), '-map', `[v${layers.length}]`] : [], file]);
    rmSync(folder, { recursive: true });
    return list.map(({ title, x, y, width, height }) => ({ title, x: x - list[0].x, y: y - list[0].y, width, height }));
  };
  /** 连上地址里含 `part` 的标签页或弹出内容，用完断开。 */
  const inside = async (part, use) => {
    const { targetInfos } = await app.send('Target.getTargets'), target = targetInfos.find(item => item.url.includes(part));
    if (!target) throw new Error('没有打开 ' + part);
    const { sessionId } = await app.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    try { return await use((method, params) => app.send(method, params, sessionId)); }
    finally { await app.send('Target.detachFromTarget', { sessionId }).catch(() => {}); }
  };
  /** 在页面里执行脚本。 */
  const run = (part, code, ...input) => inside(part, async send => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(${code})(...${JSON.stringify(input)})`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  });
  /** 等会话打开后说一句话。 */
  const say = async (part, text) => {
    await until(() => run(part, () => document.querySelector('[data-phase=live]') !== null && window.isletTerminal?.buffer.active.length > 0), '会话打开', 10_000);
    await pause(700);
    await run(part, () => document.querySelector('.xterm-helper-textarea').focus());
    await inside(part, async send => {
      await send('Input.insertText', { text }); await pause(300);
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
    });
  };
  /** 反复检查，直到成立。 */
  const until = async (check, why, time = 5000) => { for (const began = Date.now(); Date.now() - began < time;) { if (await check()) return; await pause(100); } throw new Error('等不到：' + why); };
  const close = async () => { try { await app.close(); } finally { if (!shared) made.proxy.close(); } };
  return { ...app, ...made, orca, windows, tree, press, key, shot, run, say, until, close };
}
