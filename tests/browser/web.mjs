// 新标签页、文件传输、断开与切换端口。代理只应答测试地址，不转发请求。
// 运行：node tests/browser/web.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { launch, pause } from './chromium.mjs';

const site = 'http://page.islet.invalid/', content = 'Islet 上传下载\n';
async function proxy(name) {
  const server = createServer(async (req, res) => {
    if (!req.url.startsWith(site)) return res.writeHead(403).end();
    res.setHeader('Cache-Control', 'no-store');
    if (req.url === site + 'upload') {
      const parts = [];
      for await (const part of req) parts.push(part);
      return res.end(Buffer.concat(parts));
    }
    if (req.url === site + 'download') {
      return res.writeHead(200, { 'Content-Disposition': 'attachment; filename=received.txt' }).end(content);
    }
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><title>${name}</title><input type=file><a href="/download">download</a>`);
  });
  server.on('connect', (_, socket) => socket.on('error', () => {}).end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { port: server.address().port, stop: () => { server.close(); server.closeAllConnections(); } };
}

async function until(check, name) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await pause(80);
  }
  throw new Error(`等不到${name}`);
}

const first = await proxy('first'), second = await proxy('second');
const app = await launch({ shown: true, config: { proxy: { kind: 'http', port: first.port } } });
try {
  const page = await app.open('chrome://islet/newtab', true);
  const submit = async text => {
    await until(() => page.run(() => !!document.querySelector('.islet-ask input')).catch(() => false), '新标签页');
    await page.run(() => document.querySelector('.islet-ask input').focus());
    await page.send('Input.insertText', { text });
    await page.run(() => document.querySelector('.islet-ask').requestSubmit());
  };
  const title = () => page.run(() => document.title).catch(() => '');
  await submit(site);
  await until(async () => await title() === 'first', '通过第一个端口加载网址');
  console.log('通过 新标签页输入网址');

  const file = app.user.at('send.txt'), received = app.user.at('received.txt');
  writeFileSync(file, content);
  const { root } = await page.send('DOM.getDocument');
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
  await page.send('DOM.setFileInputFiles', { nodeId, files: [file] });
  const sent = await page.run(async () => (await fetch('/upload', { method: 'POST', body: document.querySelector('input').files[0] })).text());
  assert.equal(sent, content);
  await app.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: app.user.dir });
  await page.run(() => document.querySelector('a').click());
  await until(() => existsSync(received), '下载完成');
  assert.equal(readFileSync(received, 'utf8'), content);
  console.log('通过 临时文件上传、下载和内容核对');

  await page.run(() => { window.marker = 'retained'; });
  first.stop();
  const fetchPage = () => page.run(() => fetch('/check', { cache: 'no-store' }).then(r => r.text(), () => 'offline'));
  assert.equal(await fetchPage(), 'offline');
  assert.equal(await page.run(() => window.marker), 'retained');
  await app.user.ask({ op: 'changeConfig', patch: { proxy: { port: second.port } } });
  await until(async () => (await fetchPage()).includes('<title>second</title>'), '新端口响应');
  assert.equal(await page.run(() => window.marker), 'retained');
  console.log('通过 断开时保留页面，换端口后同一页面恢复');

  // 只核对导航请求和编码，整个搜索响应由本地提供。
  await page.go('chrome://islet/newtab');
  let requested;
  app.on(({ method, sessionId, params }) => {
    if (method !== 'Fetch.requestPaused' || sessionId !== page.sessionId) return;
    requested = params.request.url;
    void page.send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: Buffer.from('<title>search</title>').toString('base64') });
  });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: 'https://www.google.com/search*', resourceType: 'Document' }] });
  await submit('中文 a&b');
  await until(async () => await title() === 'search', '搜索请求');
  assert.equal(new URL(requested).searchParams.get('q'), '中文 a&b');
  console.log('通过 新标签页搜索词编码及导航（模拟响应）');
} finally { first.stop(); second.stop(); await app.close(); }
