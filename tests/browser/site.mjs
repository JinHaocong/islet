// V7 的普通网页示例，文档和样式由本机响应，读数由实际网页脚本提供。
// 运行：node tests/browser/site.mjs [截图目录]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pause } from './chromium.mjs';
import { openWindow } from './window.mjs';

const folder = process.argv[2], url = 'https://whoami.example/';
const mac = readlinkSync('/etc/localtime');
const files = new Map([
  [url, ['text/html', readFileSync(new URL('./site.html', import.meta.url))]],
  [url + 'islet.css', ['text/css', readFileSync(new URL('../../ui/src/islet.css', import.meta.url))]],
]);
if (folder) mkdirSync(folder, { recursive: true });
const w = await openWindow({ page: made => 'chrome://islet/claude/' + made.chats.page });
try {
  await w.say('islet/claude/', 'RUN:touch done:END');
  await w.until(() => w.run('islet/claude/', () => document.body.innerText.includes('等你确认')), '第一个标签页等待确认');
  const page = await w.open('about:blank', true);
  w.on(({ method, sessionId, params }) => {
    if (method !== 'Fetch.requestPaused' || sessionId !== page.sessionId) return;
    const [type, data] = files.get(params.request.url) ?? ['text/plain', Buffer.alloc(0)];
    void page.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: data.length ? 200 : 404,
      responseHeaders: [{ name: 'Content-Type', value: type + '; charset=utf-8' }], body: data.toString('base64') });
  });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: url + '*' }] });

  async function verify(name, zone, language, gpu) {
    await w.until(() => page.run(expected => document.querySelector('#zone')?.textContent === expected &&
      Boolean(document.querySelector('#local')?.textContent), zone).catch(() => false), '示例网页加载');
    const result = await page.run(() => ({
      url: location.href, internal: 'isletPipe' in window || 'Mojo' in window,
      rows: [...document.querySelectorAll('dl dd')].map(item => item.textContent),
      width: document.querySelector('dl').clientWidth, fits: document.documentElement.scrollHeight <= innerHeight,
    }));
    assert.equal(result.url, url);
    assert.equal(result.internal, false);
    assert.equal(result.width, 640);
    assert.ok(result.fits);
    const [time, tz, lang, exit, local, permission, renderer, device] = result.rows;
    assert.ok(time && lang.startsWith(language + '，') && exit.includes('模拟'));
    assert.deepEqual([tz, local, permission, renderer, device], [zone, '读不到', '已拒绝', gpu, '能看到，与普通浏览器一样']);
    assert.equal(readlinkSync('/etc/localtime'), mac);
    if (folder) { await pause(350); await w.shot(join(folder, name + '.png')); }
    console.log('通过', name, ...result.rows, '普通网页无内部接口');
  }

  assert.equal(await page.go(url), undefined);
  await verify('web', 'America/Los_Angeles', 'en-US', '只有通用名称');
  await w.user.ask({ op: 'changeConfig', patch: { timezone: 'Asia/Tokyo', language: 'ja-JP', hide: { gpu: false } } });
  await w.until(() => page.run(() => Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Tokyo' && navigator.language === 'ja-JP'), '网页读到新设置');
  assert.equal(await page.run(() => document.querySelector('#zone').textContent), 'America/Los_Angeles');
  await page.send('Page.reload');
  await verify('web-refresh', 'Asia/Tokyo', 'ja-JP', '显示具体型号');
} finally { await w.close(); }
