// 使用真实的 Claude Code，但所有内容都在本机假接口与临时主目录内。
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { daemon, ROOT } from './fake.mjs';
import { sample } from './sample.mjs';
import { pause } from './terminal.mjs';

const png = readFileSync(join(ROOT, 'chromium/files/chrome/app/theme/chromium/product_logo_128.png'));
const image = { kind: 'png', data: png.toString('base64') };
const prompt = '核对这两张图。\n请先看第二张。';
const start = (user, images, folder = user.at('project')) => user.ask({
  op: 'startChat', requestId: randomBytes(16).toString('hex'), folder, mode: 'default', images, prompt,
});

test('多行任务和图片通过原生引用一起送达，关闭后回收私有副本', { timeout: 30_000 }, async () => {
  const { user, proxy } = await sample();
  let screen, state, child;
  try {
    // 真实主目录可能含空格。给临时目录另起一个带空格的名字，复用同一个套接字。
    const root = user.at('Islet 临时资料');
    symlinkSync(user.at('.islet'), root);
    child = await daemon(user, { ISLET_HOME: root });
    state = user.watch();
    const gif = { kind: 'gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' };
    const { type, chat } = await start(user, [image, gif]);
    assert.equal(type, 'chatOpened');
    const dir = user.at('.islet/run/images-' + chat);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(join(dir, '1.png')).mode & 0o777, 0o600);
    screen = user.attach(chat);
    await screen.until('FAKE_REPLY');
    const request = proxy.requests.find(item => item.message.messages.some(m => m.role === 'user' &&
      Array.isArray(m.content) && m.content.some(b => b.text?.includes(prompt))));
    assert.ok(request, '原样保留多行任务');
    const got = request.message.messages.flatMap(m => m.role === 'user' && Array.isArray(m.content)
      ? m.content.filter(b => b.type === 'image').map(b => b.source) : []);
    assert.equal(got.length, 2);
    for (const expected of [image, gif]) {
      assert.ok(got.some(b => b.type === 'base64' && b.media_type === 'image/' + expected.kind && b.data === expected.data), expected.kind);
    }
    assert.deepEqual(await user.ask({ op: 'endChat', chat }), { type: 'done' });
    await screen.until(() => screen.ended !== undefined);
    for (let i = 0; i < 40 && existsSync(dir); i++) await pause(25);
    assert.ok(!existsSync(dir));
    assert.ok(state.all.every(item => !item.recentFailures.some(f => f.chat === chat)), '主动结束不发失败提醒');
  } finally { screen?.close(); state?.close(); child?.kill(); user.remove(); proxy.close(); }
});

test('拒绝损坏、超限和伪造类型，部分写入、启动失败和上次异常退出均回收', async () => {
  const { user, proxy } = await sample();
  try {
    const run = user.at('.islet/run');
    mkdirSync(join(run, 'images-00000000-0000-4000-8000-000000000000'), { recursive: true });
    await daemon(user);
    const invalid = [
      [image, { kind: 'jpeg', data: 'bad' }], [{ ...image, kind: '../png' }], [{ ...image, kind: 'jpeg' }],
      Array(9).fill(image), [{ ...image, data: Buffer.concat([png, Buffer.alloc(262145 - png.length)]).toString('base64') }],
    ];
    for (const batch of invalid) assert.deepEqual(await start(user, batch), { type: 'failed', reason: 'attachment' });
    assert.deepEqual(await start(user, [image], user.at('missing')), { type: 'failed', reason: 'folder' });
    assert.deepEqual(readdirSync(run).filter(item => item.startsWith('images-')), []);
    assert.deepEqual((await user.ask({ op: 'sessions' })).sessions, []);
    assert.equal(proxy.requests.length, 0);
  } finally { user.remove(); proxy.close(); }
});

test('终端意外退出时仅记录一次失败，提醒不带目录或任务内容', async () => {
  const { user, proxy } = await sample({ config: { proxy: { kind: 'http', port: 9 } } });
  let state;
  try {
    await daemon(user);
    state = user.watch();
    const { chat } = await start(user, []);
    const snapshot = await state.until(item => item.recentFailures.some(f => f.chat === chat), '会话启动失败');
    assert.equal(snapshot.recentFailures.length, 1);
    const [failure] = snapshot.recentFailures;
    assert.deepEqual(Object.keys(failure).sort(), ['chat', 'id']);
    assert.match(failure.id, /^[0-9a-f]{32}$/);
  } finally { state?.close(); user.remove(); proxy.close(); }
});
