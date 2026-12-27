// 在 macOS 原生面板中选择公共目录，再取消第二次选择。只核对返回路径，不启动会话。
// 运行：node tests/browser/folder.mjs [截图目录]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openWindow } from './window.mjs';

const folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
const w = await openWindow({ page: 'chrome://islet/newtab/claude' });
const main = w.windows().map(window => window.id);
const sheet = () => w.windows().find(window => !main.includes(window.id));
const selected = () => w.run('newtab/claude', () => {
  const field = document.querySelector('select[aria-label="项目"]');
  return [field.value, field.closest('label').title];
});

async function choose(cancel) {
  await w.run('newtab/claude', () => {
    const field = document.querySelector('select[aria-label="项目"]');
    field.value = 'other';
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.ok(w.orca('wait', '--text', 'button 取消', '--timeout', '6000').ok, '原生面板没有显示');
  const panel = sheet();
  assert.ok(panel);
  const act = (...args) => {
    const reply = w.orca(...args, '--window-id', String(panel.id), '--no-screenshot');
    // 切换目录时系统可能重建列表。不要重发动作，下面直接回读当前位置。
    if (reply.error?.code === 'accessibility_error' && args[0] === 'perform-secondary-action') return;
    assert.ok(reply.ok, reply.error?.code);
    // 关闭系统面板时，macOS 有时会把焦点还给所属的临时窗口。
    if (reply.result.action?.delivery === 'foreground') console.log('系统面板操作后临时窗口进入前台');
    return reply.result.snapshot.treeText;
  };
  const query = name => act('get-app-state', '--query', name);
  if (!cancel) {
    const tree = query('应用程序');
    assert.match(tree, /sheet 打开/);
    assert.match(tree, /outline 边栏/);
    const cell = tree.match(/^\s*(\d+) cell (?:\(selected\) )?应用程序, Secondary Actions: open/m)?.[1];
    assert.ok(cell, '没有找到公共目录');
    if (!tree.includes('outline row (selected) 应用程序')) act('perform-secondary-action', '--element-index', cell, '--action', 'open');
    // 读取系统面板中的当前位置，点击确认前避免误选其他目录。
    const here = query('应用程序');
    assert.match(here, /outline row \(selected\) 应用程序/);
    assert.match(here, /pop up button 位置：, Value: 应用程序$/m);
  }
  const label = cancel ? '取消' : '选择';
  const button = query(label).match(new RegExp(`^\\s*(\\d+) button ${label}$`, 'm'))?.[1];
  assert.ok(button, `未找到可用的${label}按钮`);
  act('click', '--element-index', button);
  await w.until(() => !sheet(), '原生面板关闭');
}

try {
  assert.notEqual((await selected())[0], '/Applications');
  await choose(false);
  await w.until(async () => (await selected())[0] === '/Applications', '项目选项更新');
  assert.deepEqual(await selected(), ['/Applications', '/Applications']);
  console.log('通过 原生面板选择应用程序，项目值及完整路径均为 /Applications');
  await choose(true);
  assert.deepEqual(await selected(), ['/Applications', '/Applications']);
  assert.deepEqual((await w.user.ask({ op: 'sessions' })).sessions, []);
  assert.equal(w.proxy.requests.length, 0);
  console.log('通过 再次打开并取消后保留原选择，未启动会话或发送模型请求');
  if (folder) await w.shot(join(folder, 'chosen.png'));
} finally {
  if (sheet() && w.tree('取消').includes('button 取消')) await w.press('取消');
  await w.close();
}
