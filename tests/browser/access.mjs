// 普通网页碰不到 Islet 自己的页面和接口：不能打开、嵌入、读取，也没有通往后台的对象。运行：node tests/browser/access.mjs
import { createServer } from 'node:http';
import { launch, pause } from './chromium.mjs';

const server = createServer((request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>web</title><a id="link">x</a>'));
const port = await new Promise(done => server.listen(0, '127.0.0.1', () => done(server.address().port)));
const home = `http://localhost:${port}/`, INSIDE = ['chrome://islet/settings', 'chrome://islet/panel', 'chrome://newtab/', 'islet://settings'];
const app = await launch();
let failed = false;
const check = (name, ok, more = '') => { failed ||= !ok; console.log(ok ? '通过' : '未通过', name, ok ? '' : JSON.stringify(more)); };
const inside = async () => (await app.send('Target.getTargets')).targetInfos.map(item => item.url).filter(url => /^(chrome:\/\/(islet|newtab)|islet:)/.test(url));
try {
  const page = await app.open(home, true), before = (await inside()).length;
  const found = await page.run(() => ['Mojo', 'MojoInterfaceInterceptor', 'certificateErrorPageController', 'isletPipe', 'isletTerminal'].filter(name => name in window).concat(window.chrome?.send ? ['chrome.send'] : []));
  check('没有内部接口', !found.length, found);
  const read = await page.run(async list => (await Promise.all(list.map(async url => { try { await fetch(url); return url; } catch { /* 读不到才对 */ } try { await import(url); return url; } catch { return ''; } }))).filter(Boolean), [...INSIDE, 'chrome://islet/app.js']);
  check('不能读取文件', !read.length, read);
  await page.run(list => { for (const src of list) document.body.append(Object.assign(document.createElement('iframe'), { src })); }, INSIDE); await pause(800);
  const { frameTree } = await page.send('Page.getFrameTree');
  const frames = (frameTree.childFrames ?? []).map(item => item.frame.url).filter(url => /^(chrome:\/\/(islet|newtab)|islet:)/.test(url));
  check('不能嵌入', !frames.length && (await inside()).length === before, frames);
  for (const [way, act] of [['跳转', url => { location.href = url; }], ['新窗口', url => { window.open(url); }], ['链接', url => { const link = document.querySelector('#link'); link.href = url; link.click(); }]]) {
    for (const url of INSIDE) { await page.run(act, url); await pause(200); }
    check(`不能用${way}打开`, (await inside()).length === before && await page.run(() => location.href) === home, await inside());
  }
} finally { await app.close(); server.close(); }
process.exit(failed ? 1 : 0);
