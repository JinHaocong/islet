// 界面用到的状态推送和操作。运行：node --test tests/state.test.mjs
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import test from 'node:test';
import { LAUNCHER, daemon, home, upstream } from './fake.mjs';

const scene = (name, options, body) => test(name, { concurrency: true, timeout: 40_000 }, async () => {
  const proxy = await upstream(options), user = home({ proxy: { kind: 'http', port: proxy.port } });
  const service = await daemon(user, { ISLET_TEST_OPEN: user.at('bin/open') }), page = user.watch();
  try { await body({ user, proxy, page }); } finally { page.close(); service.kill(); user.remove(); proxy.close(); }
});
const listen = (port, reply) => new Promise(done => {
  const server = createServer(socket => socket.on('error', () => {}).once('data', () => socket.end(reply)));
  server.listen(port, '127.0.0.1', () => done(server));
});

scene('打开界面就有完整状态，之后只在变化时推送', {}, async ({ user, proxy, page }) => {
  const first = await page.until(() => true, '第一份');
  assert.equal(first.launcher, LAUNCHER);
  assert.deepEqual([first.online, first.signedIn, first.sessions, first.checked, first.home, first.version], [true, false, [], [], user.dir, '0.1.0']);
  assert.ok(first.macTimezone.includes('/'), first.macTimezone);
  await new Promise(done => setTimeout(done, 2500));
  assert.equal(page.all.length, 1, '没有变化时不重复发送');

  await user.ask({ op: 'changeConfig', patch: { theme: 'dark' } });
  await page.until(state => state.config.theme === 'dark', '别处改了设置');
  await user.ask({ op: 'check' });
  assert.equal((await page.until(state => state.checked.length, '检查结果')).checked.length, 8);
  proxy.close();
  await page.until(state => !state.online, '端口断开');
  const back = await listen(proxy.port, '');
  await page.until(state => state.online && page.all.some(item => !item.online), '端口恢复');
  back.close();
  assert.ok(!JSON.stringify(page.all).includes(JSON.parse(readFileSync(user.at('.islet/run/egress.json'))).token), '出口口令不给界面');
});

scene('测试连接：能用、类型不对、连不上', { open: true }, async ({ user, proxy }) => {
  const usable = async () => (await user.ask({ op: 'testProxy' })).usable;
  assert.equal(await usable(), true);
  assert.deepEqual(proxy.tunnels, ['api.anthropic.com:443'], '域名交给代理解析');
  await user.ask({ op: 'changeConfig', patch: { proxy: { kind: 'socks5' } } });
  assert.equal(await usable(), false, '把 HTTP 端口当成 SOCKS5');
  const other = await listen(0, 'SSH-2.0-other\r\n\r\n');
  await user.ask({ op: 'changeConfig', patch: { proxy: { kind: 'http', port: other.address().port } } });
  assert.equal(await usable(), false, '端口上是别的程序');
  other.close();
  assert.equal(await usable(), false, '没有程序');
});

scene('退出登录只影响 Islet', {}, async ({ user, page }) => {
  mkdirSync(user.at('.islet/claude'), { recursive: true });
  const outer = readFileSync(user.at('.claude.json'), 'utf8');
  writeFileSync(user.at('.islet/claude/.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, oauthAccount: { accountUuid: 'x', emailAddress: 't@example.invalid' } }));
  await page.until(state => state.signedIn, '已登录');
  assert.deepEqual(await user.ask({ op: 'signOut' }), { type: 'done' });
  await page.until(state => !state.signedIn && page.all.some(item => item.signedIn), '已退出');
  assert.equal(readFileSync(user.at('.claude.json'), 'utf8'), outer);
  assert.ok(page.all.every(state => state.sessions.length === 0), '退出登录不算会话');
});

scene('在访达中显示：只选中，不打开', {}, async ({ user }) => {
  writeFileSync(user.at('bin/open'), `#!/bin/sh\necho "$@" > ${user.at('opened')}\n`); chmodSync(user.at('bin/open'), 0o755);
  const file = user.at('.claude/CLAUDE.md');
  assert.deepEqual(await user.ask({ op: 'reveal', file }), { type: 'done' });
  assert.equal(readFileSync(user.at('opened'), 'utf8'), `-R ${file}\n`);
  assert.deepEqual(await user.ask({ op: 'reveal', file: user.at('gone') }), { type: 'failed', reason: 'file' });
  assert.ok(existsSync(file));
});

scene('隔离结果只适用于检查时的配置，未登记的检查报告无法改写状态', { open: true }, async ({ user, page }) => {
  const first = await user.ask({ op: 'check' });
  assert.equal(first.items.length, 8);
  assert.equal((await user.ask({ op: 'report', items: first.items })).type, 'failed');
  await user.ask({ op: 'changeConfig', patch: { hide: { gitUser: true } } });
  const newState = await page.until(state => state.config.hide.gitUser, '新配置');
  assert.deepEqual([newState.checked, newState.checkedAt], [[], 0]);
  const checked = await user.ask({ op: 'check' });
  assert.equal(checked.items.find(row => row.item === 'gitUser').outcome, 'pass');
  assert.equal((await user.ask({ op: 'testProxy' })).usable, true);
  const tested = await page.until(state => state.proxyTestedAt > 0, '代理测试时间');
  assert.equal(tested.proxyUsable, true);
  await user.ask({ op: 'changeConfig', patch: { proxy: { kind: 'socks5' } } });
  const next = await page.until(state => state.config.proxy.kind === 'socks5', '协议变更');
  assert.equal(next.proxyUsable, undefined);
  assert.equal(next.checked.length, 0);
});

scene('复检子进程未完成时清空旧结果，恢复后八项重新校验', {}, async ({user, page}) => {
  const { renameSync, unlinkSync } = await import('node:fs');
  const check = () => user.ask({ op: 'check' });
  assert.equal((await check()).items.length, 8);
  const folder=user.at('.islet/claude'), backup=user.at('.islet/temp-config');
  renameSync(folder, backup);
  writeFileSync(folder, 'temporary');
  assert.deepEqual(await check(), {type:'failed', reason:'check'});
  const failed = await page.until(s => s.checkError, '检查异常');
  assert.deepEqual([failed.checked,failed.checkedAt], [[],0]);
  unlinkSync(folder); renameSync(backup, folder);
  const again=await check();
  assert.equal(again.items.length, 8);
  await page.until(s => !s.checkError && s.checkedAt === again.at, '恢复');
});

scene('语言不受本机支持时不会把回落语言算作设置一致', {}, async ({ user }) => {
  const reply = await user.ask({ op: 'changeConfig', patch: { language: 'zz-ZZ' } });
  assert.equal(reply.type, 'config');
  const check = await user.ask({ op: 'check' });
  assert.equal(check.items.find(item => item.item === 'locale').outcome, 'fail');
});

scene('两个页面同时检查同一端口，各自收到实际的握手结论', {}, async ({user}) => {
  const { createServer } = await import('node:http');
  const waiting = [];
  const server = createServer();
  server.on('connect', (_req, socket) => {
    waiting.push(socket);
    if (waiting.length === 2) for (const client of waiting.reverse()) client.end('HTTP/1.1 200 Connection Established\r\n\r\n');
  });
  await new Promise(ok => server.listen(0, '127.0.0.1',ok));
  try {
    await user.ask({ op: 'changeConfig', patch: { proxy: { port: server.address().port } } });
    const results = await Promise.all([user.ask({ op:'testProxy' }), user.ask({ op:'testProxy' })]);
    assert.deepEqual(results.map(r=>r.usable),[true,true]);
  } finally {
    for (const socket of waiting) socket.destroy();
    server.close();
  }
});
