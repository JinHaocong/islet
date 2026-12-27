// 复拍 V8 的六个场景，核对真实窗口的工具栏和主题切换。全部数据来自 sample，审批停在询问处。
// 运行 node tests/browser/v8.mjs [截图目录]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pause } from './chromium.mjs';
import { openWindow } from './window.mjs';

const folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
const chat = 'islet/claude/', home = 'newtab', settings = 'islet/settings';
const w = await openWindow({ size: [1440, 900], page: made => `chrome://islet/claude/${made.chats.page}` });

/** 等待界面、字体和插画就绪，防止把切换中的一帧记作验收结果。 */
async function picture(name, part, selector, theme = 'light') {
  await w.until(() => w.run(part, (selector, theme) => document.visibilityState === 'visible' &&
    document.documentElement.dataset.theme === theme && Boolean(document.querySelector(selector)), selector, theme).catch(() => false), name);
  const state = await w.run(part, async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
    const page = document.querySelector('main');
    return { overflow: page.scrollWidth - page.clientWidth, branded: !!document.querySelector('.islet-wordmark') };
  });
  assert.equal(state.overflow, 0, name);
  assert.ok(state.branded, name);
  if (folder) { await pause(400); await w.shot(join(folder, name + '.png')); }
  console.log('通过', name);
}

try {
  await w.say(chat, 'RUN:pnpm test -- posts:END');
  await w.until(() => w.run(chat, () => document.body.innerText.includes('等你确认')), '等待审批', 10_000);
  await picture('claude-ask', chat, '.islet-terminal.is-live');
  await w.press('设置');
  await picture('set-network', settings, '#settings-tab-network[aria-selected=true]');
  const tabs = async () => (await w.send('Target.getTargets')).targetInfos.filter(tab => tab.type === 'page' && tab.url.includes(settings));
  const [first] = await tabs();
  w.key('CmdOrCtrl+T');
  await picture('newtab', home, '.islet-recent button');
  await w.press('当前环境');
  // 系统会把外框投影也算进窗口大小，以 WebUI 上报的内容宽度核对。
  await w.until(() => w.windows().some(item => item.width < 500 && item.height < 500), '环境面板');
  assert.equal(await w.run('islet/panel', () => document.querySelector('.islet-panel').offsetWidth), 310);
  await picture('env', home, '.islet-links');
  await w.press('当前环境');
  await w.until(() => w.windows().length === 1, '关闭浮层');
  await w.run(home, () => document.querySelector('.islet-appearance').click());
  await picture('dark-newtab', home, '.islet-ask', 'dark');
  await w.press('设置');
  await picture('dark-network', settings, '#islet-settings-panel', 'dark');
  assert.deepEqual((await tabs()).map(tab => tab.targetId), [first.targetId], '齿轮应切换到原有设置页');
  const current = (await w.send('Target.getTargets')).targetInfos.find(tab => tab.url.includes(home));
  await w.send('Target.activateTarget', { targetId: current.targetId });
  await w.run(home, () => {
    document.querySelector('.islet-appearance').click();
    document.querySelector('.islet-modes button:last-child').click();
  });
  await picture('claude-new', home, '.islet-ask footer');
  assert.ok(await w.run(home, () => document.activeElement === document.querySelector('.islet-ask textarea')), '切换到 Claude 后可以直接输入');
} finally { await w.close(); }
