// 同一临时资料和聊天，四次独立启动 Islet。只用本机假接口与模拟钥匙串。
// 运行 node tests/browser/remember-width.mjs
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { daemon } from '../fake.mjs';
import { sample } from '../sample.mjs';
import { launch, pause } from './chromium.mjs';

const { user, chats, proxy, env } = await sample();
const profile = user.at('width-profile'), dir = user.at('width-browser');
const viewport = { width: 1360, height: 740, deviceScaleFactor: 1, mobile: false };

/** 对照 xterm 真实行列与两边面板，排除启动期间 PTY 回放上次尺寸造成的误判。 */
async function layout(tab, expected) {
  let last;
  for (let i = 0; i < 150; i++) {
    last = await tab.run(() => {
      const term = window.isletTerminal;
      if (!term || !document.querySelector('[data-phase=live]') || document.fonts.status !== 'loaded') return null;
      const lines = term.buffer.active;
      const text = Array.from({ length: lines.length }, (_, i) => lines.getLine(i).translateToString(true)).join('');
      if (!text.replace(/\s+/g, '').includes('从0开始计算')) return null;
      if (document.querySelector('.islet-dimension')?.textContent !== `${term.cols} 列 × ${term.rows} 行`) return null;
      return {
        cols: term.cols, left: document.querySelector('#islet-sessions')?.clientWidth,
        right: document.querySelector('#islet-details')?.clientWidth,
      };
    });
    if (last?.left && last.right && (!expected || last.cols === expected)) return last;
    await pause(80);
  }
  throw new Error(`终端尺寸未稳定，预期 ${expected ?? '默认布局'}，实际 ${JSON.stringify(last)}`);
}

async function choose(tab, label) {
  await tab.run(() => document.querySelector('.islet-dimension').click());
  await tab.run(label => {
    const option = [...document.querySelectorAll('.islet-widths button')].find(b => b.textContent.trim() === label);
    if (!option || option.disabled) throw new Error(`找不到可用的「${label}」`);
    option.click();
  }, label);
}

async function run(check) {
  // launch.close() 删除传入的目录。传入临时链接，保留真实目录，最后由 user.remove() 一起回收。
  // 启动器通过文件发现新进程，不能沿用已退出进程的调试端口。
  rmSync(join(profile, 'DevToolsActivePort'), { force: true });
  symlinkSync(profile, dir, 'dir');
  const app = await launch({ user, reuseService: true, dir });
  try {
    const tab = await app.open('about:blank', true);
    await tab.send('Emulation.setDeviceMetricsOverride', viewport);
    await tab.go(`chrome://islet/claude/${chats.page}`);
    await check(tab);
  } finally { await app.close(); }
  // 每轮关闭模拟终端，重新打开时不能靠上一进程的 PTY 恰好保持 100 列通过。
  assert.equal((await user.ask({ op: 'endChat', chat: chats.page })).type, 'done');
}

let service, initial, saved;
try {
  service = await daemon(user, env);
  mkdirSync(profile, { mode: 0o700 });
  await run(async tab => {
    initial = await layout(tab);
    assert.notEqual(initial.cols, 100, '测试窗口的默认列数应与选定值不同');
    await choose(tab, '100 列');
    saved = await layout(tab, 100);
  });
  await run(async tab => {
    assert.deepEqual(await layout(tab, 100), saved);
    console.log('通过 完全退出并重新打开后，100 列和左右分栏宽度都已恢复');
    await choose(tab, '恢复默认布局');
    assert.deepEqual(await layout(tab, initial.cols), initial);
  });
  await run(async tab => {
    assert.deepEqual(await layout(tab, initial.cols), initial);
    console.log('通过 恢复默认布局并重启后不再套用旧宽度');
    const handle = await tab.run(() => {
      const rect = document.querySelector('.islet-divider.left').getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    const mouse = (type, delta, buttons) => tab.send('Input.dispatchMouseEvent', {
      type, x: handle.x + delta, y: handle.y, button: 'left', buttons, clickCount: 1,
    });
    await mouse('mousePressed', 0, 1);
    await mouse('mouseMoved', 46, 1);
    await mouse('mouseReleased', 46, 0);
    saved = await layout(tab);
    assert.equal(saved.left, initial.left + 46);
    assert.equal(saved.right, initial.right);
  });
  await run(async tab => {
    assert.deepEqual(await layout(tab, saved.cols), saved);
    console.log('通过 拖动后退出再启动，左右分栏恢复到手动指定的像素宽度');
  });
} finally { service?.kill(); proxy.close(); user.remove(); }
