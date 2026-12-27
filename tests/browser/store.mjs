// 从 Chrome 应用商店安装一个扩展，再确认它在运行。会真的联网，走给出的端口。
// 安装确认框是系统窗口，用 Orca 的后台界面操作点击，不抢键盘和鼠标。运行：node tests/browser/store.mjs <HTTP 端口>
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, pause } from './chromium.mjs';

const ID = 'ddkjiahejlhfcafbddmgiahcphecmpfh'; // uBlock Origin Lite
const browser = await launch({ shown: true, config: { proxy: { kind: 'http', port: Number(process.argv[2]) } } });
let done = false;
try {
  const page = await browser.open(`https://chromewebstore.google.com/detail/${ID}`);
  console.log('商店页面', page.error ?? await page.run(() => document.title));
  const button = () => page.run(() => { const found = [...document.querySelectorAll('button')].find(item => /Chrome|Chromium/.test(item.innerText) && /添加|添至|Add/.test(item.innerText)); return found && { text: found.innerText, disabled: found.disabled }; });
  let found; for (let i = 0; i < 60 && !((found = await button()) && !found.disabled); i++) await pause(250);
  console.log('安装按钮', JSON.stringify(found ?? await page.run(() => document.body.innerText.slice(0, 300))));
  if (found?.disabled) console.log(await page.run(() => document.body.innerText.slice(0, 700)));
  // 商店只认真实的点击。
  const at = await page.run(() => { const box = [...document.querySelectorAll('button')].find(item => /Chrome|Chromium/.test(item.innerText) && /添加|添至|Add/.test(item.innerText)).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; });
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  const computer = (...args) => JSON.parse(execFileSync(process.env.ORCA_CLI_COMMAND ?? 'orca', ['computer', args[0], '--app', `pid:${browser.child.pid}`, ...args.slice(1), '--json'], { encoding: 'utf8' })).result;
  const { treeText } = computer('wait', '--text', '添加扩展程序', '--timeout', '15000').snapshot;
  computer('click', '--element-index', treeText.match(/(\d+) button 添加扩展程序/)[1]);
  const folder = join(browser.dir, 'Default/Extensions', ID);
  for (let i = 0; i < 32 && !(existsSync(folder) && readdirSync(folder).length); i++) await pause(250);
  if (!existsSync(folder)) console.log('商店接口', JSON.stringify(await page.run(() => ({ api: typeof chrome?.webstorePrivate, install: typeof chrome?.webstorePrivate?.beginInstallWithManifest3, brands: navigator.userAgentData?.brands.map(item => item.brand), agent: navigator.userAgent }))));
  if (!existsSync(folder)) console.log('点击后', JSON.stringify(await page.run(() => document.body.innerText.slice(0, 500))));
  if (existsSync(folder)) {
    const version = readdirSync(folder)[0], { name, manifest_version: manifest } = JSON.parse(readFileSync(join(folder, version, 'manifest.json'), 'utf8'));
    for (let i = 0; i < 40 && !done; i++) { done = (await browser.send('Target.getTargets')).targetInfos.some(target => target.url.startsWith(`chrome-extension://${ID}/`)); await pause(250); }
    console.log('已安装', name, version, 'MV' + manifest, done ? '正在运行' : '没有运行');
  }
} finally { await browser.close(); }
console.log(done ? '通过' : '未通过');
process.exit(done ? 0 : 1);
