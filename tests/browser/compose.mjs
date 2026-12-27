// 真实 WebUI 文件选取和 Mojo 分段传输。只使用仓库自带的图片和本机假接口。
// 运行 node tests/browser/compose.mjs [截图目录]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../fake.mjs';
import { openWindow } from './window.mjs';

const folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
const w = await openWindow({ size: [1360, 830], page: 'chrome://islet/newtab/claude' });
try {
  const info = (await w.send('Target.getTargets')).targetInfos.find(page => page.url.includes('islet/newtab/claude'));
  const { sessionId } = await w.send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
  const send = (method, params) => w.send(method, params, sessionId);
  const run = (fn, ...args) => w.run('islet/newtab', fn, ...args);
  const until = (fn, label) => w.until(() => run(fn), label, 8000);
  const shot = async name => {
    if (!folder) return;
    await w.run('islet/', async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished.catch(() => {})));
    });
    await w.shot(join(folder, name + '.png'));
  };
  await until(() => !!document.querySelector('.islet-compose textarea'), '新建页');
  const task = '对照这两张图，检查首页的显示效果。\n重点看灯塔附近的对比度。\n先列出问题，等我确认后再改。';
  await run(() => document.querySelector('.islet-compose textarea').focus());
  await send('Input.insertText', { text: task });
  const files = [join(ROOT, 'chromium/files/chrome/app/theme/chromium/product_logo_128.png'), join(ROOT, 'ui/src/assets/island.png')];
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '.islet-ask input[type=file]' });
  await send('DOM.setFileInputFiles', { nodeId, files });
  await until(() => document.querySelectorAll('.islet-files img').length === 2 || !!document.querySelector('.islet-file-hint[role=alert]'), '加载图片');
  const result = await run(() => ({ error: document.querySelector('.islet-file-hint')?.textContent, compressed: document.body.innerText.includes('已压缩'),
    sizes: Array.from(document.querySelectorAll('.islet-preview img'), image => atob(image.src.split(',')[1]).length) }));
  assert.ok(!result.error && result.compressed && result.sizes.length === 2, JSON.stringify(result));
  assert.equal(result.sizes[0], readFileSync(files[0]).length); assert.ok(result.sizes[1] <= 262144);
  await until(() => !document.querySelector('canvas[data-paused]'), '输入结束后恢复动画');
  await shot('compose');
  await run(() => document.querySelector('.islet-modes button').click());
  await run(() => document.querySelector('.islet-ask').requestSubmit());
  await until(() => document.activeElement.textContent === '回到 Claude', '安全的默认焦点');
  await shot('guard');
  await run(() => document.activeElement.click());
  await until(() => document.activeElement.tagName === 'TEXTAREA', '回到原文');
  assert.equal(await run(() => document.activeElement.value), task);
  await run(() => document.querySelector('.islet-ask').requestSubmit());
  const request = () => w.proxy.requests.find(r => r.message.messages.some(m => Array.isArray(m.content) && m.content.some(b => b.text?.includes(task))));
  await w.until(request, '发送完整的多行内容', 16000);
  const images = request().message.messages.flatMap(m => Array.isArray(m.content) ? m.content.filter(b => b.type === 'image').map(b => b.source) : []);
  assert.equal(images.length, 2);
  assert.ok(images.some(img => img.media_type === 'image/png' && Buffer.from(img.data, 'base64').equals(readFileSync(files[0]))));
  assert.ok(images.some(img => img.media_type === 'image/jpeg' && img.data.length > 200));
  await w.until(() => w.run('islet/claude/', () => !!document.querySelector('.islet-bell')).catch(() => false), '会话页');
  await w.run('islet/claude/', () => document.querySelector('.islet-bell').click());
  await w.until(() => w.run('islet/claude/', () => Boolean(document.querySelector('.islet-reminders'))), '提醒弹层');
  await shot('reminders');
  console.log('通过 原生窗口选图、多行原文、防误搜索、恢复草稿、图片送达本机接口及提醒菜单。发送前图片字节数', result.sizes);
} finally { await w.close(); }
