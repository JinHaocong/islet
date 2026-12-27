// 在开发版更新页检查本机模拟版本源、离线错误、命令和退回保护。不会运行替换命令。
// node tests/browser/update.mjs [截图目录]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { TEST_VERSION, daemon } from '../fake.mjs';
import { sample } from '../sample.mjs';
import { pause } from './chromium.mjs';
import { openWindow } from './window.mjs';

const current = readFileSync(new URL('../../chromium/version', import.meta.url), 'utf8').trim();
const next = current.replace(/\d+$/, value => String(parseInt(value, 10) + 1));
const source = 'http://history.islet.invalid/versions', folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
let requests = 0;
const proxy = createServer((req, res) => {
  if (new URL(req.url).hostname !== 'history.islet.invalid') return res.writeHead(404).end();
  requests++;
  res.end(JSON.stringify({ versions: [current, next, next].map(version => ({ version })) }));
});
proxy.on('connect', (_, socket) => socket.on('error', () => {}).end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
await new Promise(done => proxy.listen(0, '127.0.0.1', done));
const shared = await sample({ config: { proxy: { kind: 'http', port: proxy.address().port } } });
const { user } = shared, service = await daemon(user, { ...shared.env, ISLET_TEST_BROWSER_HISTORY: source });
try {
  const installed = await user.ask({ op: 'addClaude', version: TEST_VERSION, file: user.env.ISLET_TEST_CLAUDE });
  assert.equal(installed.versions?.current, TEST_VERSION);
  const page = 'chrome://islet/settings/update';
  const w = await openWindow({ page, shared });
  try {
    const view = () => w.run('settings/update', () => document.body.innerText).catch(() => '');
    const show = text => w.until(async () => (await view()).includes(text), text);
    const click = async (text, selector = 'button') => {
      await w.until(() => w.run('settings/update', (text, selector) => {
        const button = [...document.querySelectorAll(selector)].find(b => !b.disabled && b.textContent.trim() === text);
        button?.click(); return Boolean(button);
      }, text, selector), text);
    };
    const picture = async name => { if (folder) { await pause(400); await w.shot(join(folder, name + '.png')); } };
    const close = async () => { await w.run('settings/update', () => document.querySelector('.nfc-v2-dialog-close').click()); await w.until(() => w.run('settings/update', () => !document.querySelector('.nfc-v2-sheet')), '关闭步骤'); };
    await show(current); await show(TEST_VERSION); assert.equal(requests, 0);
    await click('查看步骤'); await click('检查新版本', '.nfc-v2-sheet button');
    await show('落后 1 个版本'); await show(`scripts/update.sh build ${next}`); await show(`scripts/update.sh install out/update/${next}/Islet.app`);
    assert.equal(requests, 1); await picture('update-steps'); await close(); await picture('set-update');
    console.log('通过 更新页默认不联网，检查后去重计数和构建、检查、替换步骤正确');
    await click('退回步骤'); await show('scripts/rollback.sh /Applications/Islet.app'); await picture('rollback'); await close();
    console.log('通过 退回页说明退出、备份、替换和重新打开');
    proxy.closeAllConnections(); proxy.close();
    await click('查看步骤'); await click('检查新版本', '.nfc-v2-sheet button'); await show('未能检查版本');
    assert.ok(!(await view()).includes('落后 1 个版本') && !(await view()).includes('scripts/update.sh install'));
    console.log('通过 端口关闭后不显示缓存的版本差或替换命令');
    // 缺失的上一版不能切换，必须保留正在使用的程序。
    symlinkSync('0.0.1', user.at('.islet/versions/previous'));
    await w.run('settings/update', () => location.reload()); await show('上一版 Claude Code');
    await click('切换版本'); await show('切换到 Claude Code 0.0.1'); await click('取消', '.islet-dialog button');
    await w.until(() => w.run('settings/update', () => !document.querySelector('.islet-dialog')), '取消切换');
    await click('切换版本'); await click('切换版本', '.islet-dialog button'); await show('找不到上一版');
    assert.equal((await user.ask({ op: 'claudeVersions' })).versions.current, TEST_VERSION);
    console.log('通过 切换 Claude Code 先确认，缺失的版本不影响当前程序');
  } finally { await w.close(); }
} finally { service.kill(); shared.proxy.close(); proxy.closeAllConnections(); proxy.close(); user.remove(); }
