// 和系统 Terminal 的可重复用例一样，粘贴临时 PNG 文件路径。使用受控粘贴事件，不读写系统剪贴板。
// node tests/browser/image.mjs [截图目录]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openWindow } from './window.mjs';
const folder = process.argv[2], part = 'islet/claude/';
const w = await openWindow({ page: made => 'chrome://islet/claude/' + made.chats.page });
try {
  const png = readFileSync(new URL('../../chromium/files/chrome/app/theme/chromium/product_logo_128.png', import.meta.url));
  const path = w.user.at('MyProject/my-blog/logo.png');
  writeFileSync(path, png);
  const screen = () => w.run(part, () => {
    const lines = window.isletTerminal?.buffer.active;
    return Array.from({ length: lines?.length ?? 0 }, (_, i) => lines.getLine(i).translateToString(true)).join('').replace(/\s+/g, '');
  });
  await w.until(async () => (await screen()).includes('从0开始计算'), '打开原会话');
  await w.run(part, path => {
    const el = document.querySelector('.xterm-helper-textarea'); el.focus();
    const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', path);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, path);
  await w.until(async () => (await screen()).includes('[Image#1]'), '图片附件');
  if (folder) { mkdirSync(folder, { recursive: true }); await w.shot(join(folder, 'image.png')); }
  const prompt = '检查这张测试图';
  await w.say(part, prompt);
  await w.until(async () => (await screen()).includes('FAKE_REPLY'), '图片消息回复');
  assert.ok(w.proxy.requests.some(r => r.message.messages.some(m => m.role === 'user' && Array.isArray(m.content) &&
    m.content.some(b => b.text?.includes(prompt)) && m.content.some(b => b.type === 'image' && b.source?.media_type === 'image/png' &&
      b.source.type === 'base64' && Buffer.from(b.source.data, 'base64').equals(png)))), '附件与原文件一致');
  console.log(`通过 实际会话页粘贴图片路径，本机模拟接口收到 ${png.length} 字节 PNG，原文件和中文消息均已核对`);
} finally { await w.close(); }
