// 网页脚本可以立即读到新设置，刷新后页面显示、框架、后台脚本及请求头应一致。
// 运行：node tests/browser/identity.mjs [时区] [语言] [--shown]
import { createServer } from 'node:http';
import { launch, pause } from './chromium.mjs';
import { gpuResult } from './network-observation.mjs';

const [timezone = 'Asia/Tokyo', language = 'ja-JP'] = process.argv.slice(2).filter(arg => arg !== '--shown');
const first = { timezone, language }, second = { timezone: 'America/New_York', language: 'en-US' };
const READ = `const read = () => { const { timeZone, locale } = Intl.DateTimeFormat().resolvedOptions(), date = new Date(Date.UTC(2026, 11, 26, 12));
  return { timeZone, offset: date.getTimezoneOffset(), text: String(date), local: date.toLocaleString(), locale, number: (1234.5).toLocaleString(), language: navigator.language, languages: [...navigator.languages].join() }; };`;
const files = {
  '/': ['text/html', `<!doctype html><title>x</title><output></output><script>${READ}
    document.querySelector('output').textContent = read().timeZone + ' ' + read().language;</script><iframe src="/frame"></iframe>`],
  '/frame': ['text/html', `<!doctype html><script>${READ} onmessage = event => event.source.postMessage(read(), '*')</script>`],
  '/worker.js': ['text/javascript', `${READ} postMessage(read())`],
  '/shared.js': ['text/javascript', `${READ} onconnect = event => event.ports[0].postMessage(read())`],
  '/service.js': ['text/javascript', `${READ} onmessage = event => event.source.postMessage(read()); onactivate = event => event.waitUntil(clients.claim())`],
};
let headers = {}, brands;
const server = createServer((request, response) => {
  headers[request.url] = request.headers['accept-language']; brands = request.headers['sec-ch-ua'];
  const [type, body] = files[request.url] ?? ['text/plain', ''];
  response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
});
const port = await new Promise(done => server.listen(0, '127.0.0.1', () => done(server.address().port)));

/** 打开网页读一遍，五处的结果和请求头都符合 `want` 才算通过。 */
async function look(page, want, name) {
  headers = {}; await page.go(`http://localhost:${port}/`);
  const seen = await page.run(async () => {
    const wait = (target, start) => Promise.race([new Promise(done => { target.onmessage = event => done(event.data); start?.(); }), new Promise(done => setTimeout(done, 4000, '没有答复'))]);
    const shared = new SharedWorker('/shared.js').port;
    await navigator.serviceWorker.register('/service.js');
    const service = (await navigator.serviceWorker.ready).active;
    await fetch('/fetch');
    return { page: read(), frame: await wait(window, () => frames[0].postMessage('', '*')), worker: await wait(new Worker('/worker.js')), shared: await wait(shared), service: await wait(navigator.serviceWorker, () => { service.postMessage(''); navigator.serviceWorker.startMessages(); }) };
  });
  const same = Object.values(seen).every(value => JSON.stringify(value) === JSON.stringify(seen.page));
  const right = same && seen.page.timeZone === want.timezone && [seen.page.locale, seen.page.language].every(value => value === want.language) && Object.values(headers).every(value => value?.startsWith(want.language));
  console.log(right ? '通过' : '未通过', name, JSON.stringify(same ? { 五处一致: seen.page } : seen));
  if (!right) console.log('  请求头', headers);
  return right;
}

const browser = await launch({ config: first, shown: process.argv.includes('--shown') });
let failed = false;
const check = (condition, name) => { failed ||= !condition; console.log(condition ? '通过' : '未通过', name); };
try {
  const page = await browser.open();
  failed = !await look(page, first, '启动时的设置');
  const permission = await page.run(async () => (await navigator.permissions.query({ name: 'geolocation' })).state);
  check(permission === 'denied', `网站定位默认权限 ${permission}`);
  const { targetInfos } = await browser.send('Target.getTargets', { filter: [{}] });
  check(!targetInfos.some(t => t.url.startsWith('chrome-extension://admccjkmockfdflocgggjfgdacdodkdf/')), '没有 Gemini 后台扩展');
  const gpu = () => page.run(async () => {
    const gl = canvas => { const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl'); if (!context) return '没有'; const more = context.getExtension('WEBGL_debug_renderer_info');
      return [context.getParameter(context.VENDOR), context.getParameter(context.RENDERER), more && context.getParameter(more.UNMASKED_VENDOR_WEBGL), more && context.getParameter(more.UNMASKED_RENDERER_WEBGL)]; };
    const adapter = await Promise.race([navigator.gpu?.requestAdapter().catch(() => null),
      new Promise(resolve => setTimeout(resolve, 4000, null))]);
    const info = adapter?.info;
    return { webgl: gl(document.createElement('canvas')), offscreen: gl(new OffscreenCanvas(1, 1)), webgpu: info ? { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description } : null };
  });
  const hiddenGpu = await gpu();
  check([hiddenGpu.webgl, hiddenGpu.offscreen].every(gl => gl[3]?.includes('Apple GPU')), 'WebGL 默认隐藏显卡型号');
  const webgpu = gpuResult(hiddenGpu.webgpu);
  if (webgpu === null) console.log('未验证 WebGPU 无可读取的适配器信息或请求超时');
  else check(webgpu, 'WebGPU 默认隐藏显卡型号');
  const agent = await page.run(async () => ({ text: navigator.userAgent, brands: navigator.userAgentData.brands, more: await navigator.userAgentData.getHighEntropyValues(['platformVersion', 'model', 'architecture', 'fullVersionList']) }));
  // 应用名会让网站认出这不是普通浏览器，哪里都不能出现。
  const hidden = !/islet/i.test(JSON.stringify(agent) + brands); failed ||= !hidden;
  console.log(hidden ? '通过' : '未通过', '浏览器标识', JSON.stringify(agent), brands);
  const website = () => page.run(() => [navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone, matchMedia('(prefers-color-scheme: dark)').matches]);
  const before = await website();
  await browser.user.ask({ op: 'changeConfig', patch: { theme: before[2] ? 'light' : 'dark', uiLanguage: 'en' } });
  await pause(500);
  check(JSON.stringify(before) === JSON.stringify(await website()), '切换 Islet 语言和主题不改变网页设置');
  const display = () => page.run(() => document.querySelector('output').textContent);
  const original = await display();
  await browser.user.ask({ op: 'changeConfig', patch: { ...second, hide: { gpu: false } } });
  // 只等后台通知送达，不重新导航。静态文字不会因脚本读到新值而自动重画。
  let current;
  for (let i = 0; i < 50; i++) {
    current = await website();
    if (current[0] === second.language && current[1] === second.timezone) break;
    await pause(50);
  }
  check(current[0] === second.language && current[1] === second.timezone && await display() === original, '刷新前脚本已读到新语言和时区，原文字保留');
  const visible = info => [info.webgl, info.offscreen].every(gl => gl[3] && !gl[3].includes('Apple GPU'));
  check(visible(await gpu()), '刷新前新建的 WebGL 上下文已使用新的显卡设置');
  failed = !await look(page, second, '改设置后刷新') || failed;
  check(await display() === `${second.timezone} ${second.language}` && visible(await gpu()), '刷新后页面文字和显卡设置均已更新');
} finally { await browser.close(); server.close(); }
process.exit(failed ? 1 : 0);
