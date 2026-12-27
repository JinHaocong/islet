// 本机创建请求只启动一次。测试使用独立临时目录和假接口，不需要真实账号。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { daemon, home, upstream } from './fake.mjs';

const requestId = '0123456789abcdef0123456789abcdef';
const start = (user, extra = {}) => ({ op: 'startChat', requestId, folder: user.at('project'), mode: 'default', prompt: '测试回执\n第二行', images: [], ...extra });
const receipt = (state, chat = null) => ({ type: 'chatReceipt', state, chat });
const check = (user, id = requestId) => user.ask({ op: 'checkChat', requestId: id });
const record = user => user.at('.islet/receipts', requestId);
const scene = (name, run) => test(name, { timeout: 30_000 }, async () => {
  const proxy = await upstream(), user = home({ proxy: { kind: 'http', port: proxy.port } });
  writeFileSync(user.at('.claude/settings.json'), '{}');
  user.env.ISLET_TEST_SHELL = '/bin/zsh';
  let child = await daemon(user);
  const restart = async () => {
    child.kill('SIGKILL'); await once(child, 'exit');
    unlinkSync(user.at('.islet/run/sessions.json'));
    child = await daemon(user);
  };
  try { await run(user, restart); }
  finally { child.kill(); user.remove(); proxy.close(); }
});

scene('核对先到则封存编号，迟到、重发及重启都不创建', async (user, restart) => {
  const page = user.watch();
  try {
    const data = await page.until(() => true, '状态');
    assert.equal(data.chatReceipts, true);
    assert.deepEqual(data.recentFailures, []);
  } finally { page.close(); }
  assert.deepEqual(await check(user), receipt('absent'));
  assert.deepEqual(await user.ask(start(user)), { type: 'failed', reason: 'cancelled' });
  await restart();
  assert.deepEqual(await check(user), receipt('absent'));
  assert.deepEqual(await user.ask(start(user)), { type: 'failed', reason: 'cancelled' });
  assert.deepEqual((await user.ask({ op: 'sessions' })).sessions, []);
});

scene('启动中断开，核对和重复请求只认原会话，后台重启后仍可核对', async (user, restart) => {
  // 在读取模拟终端环境时暂时停住，确保断开早于启动答复。
  writeFileSync(user.at('.zshrc'), 'echo x >> ~/entered\nfor n in {1..100}; do [[ -e ~/go ]] && break; sleep 0.05; done\n');
  const socket = connect(user.at('.islet/run/isletd.sock'));
  try {
    const payload = Buffer.from(JSON.stringify(start(user))), length = Buffer.alloc(4);
    length.writeUInt32BE(payload.length);
    socket.write(Buffer.concat([length, payload]));
    for (let i = 0; i < 200 && !existsSync(user.at('entered')); i++) await pause(15);
    assert.ok(existsSync(user.at('entered')));
  } finally { socket.destroy(); }
  assert.deepEqual(await check(user), receipt('pending'));
  const pending = await Promise.all(Array.from({ length: 4 }, () => user.ask(start(user))));
  for (const reply of pending) assert.deepEqual(reply, { type: 'failed', reason: 'pending' });
  writeFileSync(user.at('go'), '');
  let result;
  for (let i = 0; i < 200; i++) {
    result = await check(user);
    if (result.state !== 'pending') break;
    await pause(20);
  }
  assert.deepEqual(result, receipt('opened', result.chat));
  assert.match(result.chat, /^[a-f0-9-]{36}$/);
  const original = { type: 'chatOpened', chat: result.chat };
  assert.deepEqual(await user.ask(start(user)), original);
  assert.equal(readFileSync(user.at('entered'), 'utf8'), 'x\n');
  assert.equal(readFileSync(record(user), 'utf8'), `${result.chat}\nopened`);
  assert.equal(statSync(record(user)).mode & 0o777, 0o600);
  assert.equal(statSync(user.at('.islet/receipts')).mode & 0o777, 0o700);
  assert.deepEqual(await user.ask({ op: 'endChat', chat: result.chat }), { type: 'done' });
  await restart();
  assert.deepEqual(await check(user), result);
  assert.deepEqual(await user.ask(start(user)), original);
});

scene('只有明确未启动的请求返回 absent，损坏和无法确认时不重发', async user => {
  for (const id of ['../not-a-request', 'A'.repeat(32), 'f'.repeat(33), '']) {
    assert.deepEqual(await check(user, id), { type: 'failed', reason: 'request' });
    assert.deepEqual(await user.ask(start(user, { requestId: id })), { type: 'failed', reason: 'request' });
  }
  assert.deepEqual(await user.ask(start(user, { folder: user.at('missing') })), { type: 'failed', reason: 'folder' });
  assert.deepEqual(await check(user), receipt('absent'));
  assert.deepEqual(await user.ask(start(user)), { type: 'failed', reason: 'cancelled' });
  for (const text of ['', 'incomplete', 'aaaaaaaa-1111-4111-8111-222222222222']) {
    writeFileSync(record(user), text);
    assert.deepEqual(await check(user), receipt('unknown'));
    assert.deepEqual(await user.ask(start(user)), { type: 'failed', reason: 'unknown' });
  }
});
