// 新标签页的装饰动画。只使用临时资料、模拟钥匙串和本机假接口。
// 运行 node tests/browser/sea.mjs，或用 ISLET_CHROMIUM 指向候选包内的可执行文件。
import assert from 'node:assert/strict';
import { pause } from './chromium.mjs';
import { openWindow } from './window.mjs';

const w = await openWindow({ page: 'chrome://islet/settings/appearance', size: [1440, 900] });
try {
  await w.until(() => w.run('islet/settings', () => !!document.querySelector('#islet-settings-panel')), '界面显示');
  assert.ok(await w.run('islet/settings', () => !document.querySelector('.islet-sea-motion')), '设置页不播放动画');
  const settings = (await w.send('Target.getTargets')).targetInfos.find(t => t.url.includes('islet/settings'));
  // 保持同一个调试会话，系统偏好只模拟在本次测试的标签页内。
  const home = await w.open('chrome://islet/newtab', true);
  const motion = value => home.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
  const canvas = '.islet-seascape canvas.islet-sea-motion';
  const ready = () => w.until(() => home.run(selector => {
    const el = document.querySelector(selector);
    return !document.hidden && el?.clientWidth > 0 && el.clientHeight > 0 && el.width > 0 && el.height > 0;
  }, canvas), '海面画布可见');

  // 比较实际像素，避免仅凭计时器在运行判定画面发生了变化。
  const changed = () => home.run(selector => {
    const el = document.querySelector(selector);
    const pixels = new Uint32Array(el.getContext('2d').getImageData(0, 0, el.width, el.height).data.buffer);
    const last = window.previousSeaFrame;
    window.previousSeaFrame = pixels;
    return last?.length === pixels.length && pixels.some((pixel, index) => pixel !== last[index]);
  }, canvas);
  async function moving(label) {
    await ready();
    await changed();
    await w.until(changed, label);
    console.log('通过', label);
  }

  await motion('no-preference');
  await moving('浅色首页画面变化');
  assert.ok(await home.run(selector => {
    const el = window.firstSeaCanvas = document.querySelector(selector);
    document.querySelector('.islet-ask input').focus();
    return getComputedStyle(el).pointerEvents === 'none' && el.tabIndex < 0;
  }, canvas), '装饰画布不接收鼠标或键盘焦点');
  const draft = '保留这段草稿';
  await home.send('Input.insertText', { text: draft });
  await home.run(() => document.querySelector('.islet-modes button:last-child').click());
  await w.until(() => home.run(() => location.pathname.endsWith('/claude') && !!document.querySelector('.islet-ask footer')), '新建 Claude 会话');
  await moving('切换模式后继续播放');
  assert.ok(await home.run((selector, text) => document.querySelector(selector) === window.firstSeaCanvas &&
    document.activeElement === document.querySelector('.islet-ask textarea') && document.activeElement.value === text, canvas, draft), '共用画布，保留焦点和草稿');

  await home.run(() => document.querySelector('.islet-appearance').click());
  await home.send('Emulation.setDeviceMetricsOverride', { width: 820, height: 670, deviceScaleFactor: 1, mobile: false });
  await w.until(() => home.run(() => document.documentElement.dataset.theme === 'dark' && innerWidth === 820), '深色窄窗');
  await moving('深色窄窗画面变化');
  assert.ok(await home.run(() => {
    const main = document.querySelector('main');
    return main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth;
  }), '窄窗无横向滚动');

  await w.send('Target.activateTarget', { targetId: settings.targetId });
  await w.until(() => home.run(() => document.hidden), '切换到后台');
  await changed(); await pause(450);
  assert.equal(await changed(), false, '后台画面应静止');
  await w.send('Target.activateTarget', { targetId: home.targetId });
  await moving('后台暂停，返回后恢复');

  const switchMotion = () => w.run('islet/settings', () => document.querySelector('input[aria-label="海豚动画"]').click());
  await switchMotion();
  await w.until(() => home.run(selector => !document.querySelector(selector), canvas), '关闭开关时同步停止');
  await switchMotion();
  await moving('在另一个标签页修改开关后实时生效');
  await motion('reduce');
  await w.until(() => home.run(selector => !document.querySelector(selector) && document.querySelector('.islet-seascape img')?.naturalWidth > 0, canvas), '减少动态效果时仅保留小岛插画');
  await motion('no-preference');
  await moving('关闭减少动态效果后无需刷新即可恢复');
  assert.equal(await home.run(() => document.querySelector('.islet-ask textarea').value), draft);
} finally { await w.close(); }
