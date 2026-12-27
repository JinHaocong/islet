// 临时项目中验证引用和原生 Claude Code 解析。所有请求只能到本机假接口。
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { daemon, ROOT } from './fake.mjs';
import { sample } from './sample.mjs';
import { pause } from './terminal.mjs';

const prompt = '核对同名文件和附件。\n先说差异。';
const requestId = () => randomBytes(16).toString('hex');
function scene(title, run) {
  test(title, { timeout: 30_000 }, async () => {
    const { user, proxy } = await sample();
    const folder = user.at('project');
    const put = (name, text = 'demo') => {
      const path = join(folder, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    };
    const search = (query = '', root = folder) => user.ask({ op: 'projectFiles', folder: root, query });
    const start = (files, images = [], id = requestId()) => user.ask({
      op: 'startChat', requestId: id, folder, mode: 'default', prompt, files, images,
    });
    const child = await daemon(user);
    try { await run({ user, proxy, folder, put, search, start }); }
    finally { child.kill(); proxy.close(); user.remove(); }
  });
}

scene('搜索只返回项目下的文件名和大小，避开隐藏目录、依赖、符号链接和私钥', async ({ user, proxy, folder, put, search }) => {
  put('src/Posts.ts', '文章');
  put('archive/Posts.ts', '两篇文章');
  for (const name of [
    '.env', 'accounts/credentials.json', 'server/dev.PEM', 'lib/.keys/test', 'node_modules/package/index.js',
    'target/debug/main', 'weird".ts', 'src/Posts.ts#L2', 'src/Posts.ts ',
  ]) put(name);
  symlinkSync(user.at('bin'), join(folder, 'outside'));
  symlinkSync(user.at('account.json'), join(folder, 'pointer.json'));
  const result = await search();
  assert.deepEqual(result, {
    type: 'projectFiles', limited: false,
    files: [{ path: 'archive/Posts.ts', size: 12 }, { path: 'src/Posts.ts', size: 6 }],
  });
  assert.deepEqual((await search('SRC/post')).files, [{ path: 'src/Posts.ts', size: 6 }]);
  assert.deepEqual((await search('nofile')).files, []);
  for (const path of ['/', 'relative', join(folder, 'missing'), join(folder, 'outside')]) {
    assert.deepEqual(await search('', path), { type: 'failed', reason: 'folder' });
  }
  for (let n = 0; n < 85; n++) put(`lib/posts.ts${n}`);
  const many = await search('posts.ts');
  assert.equal(many.limited, true);
  assert.equal(many.files.length, 60);
  assert.deepEqual(many.files.slice(0, 2), result.files);
  assert.equal(proxy.requests.length, 0);
  assert.deepEqual((await user.ask({ op: 'sessions' })).sessions, []);
});

scene('提交前重新校验，拒绝越界、失效、改为链接和不安全的文件名', async ({ user, proxy, folder, put, search, start }) => {
  for (const name of ['good.ts', 'good.ts#L1', 'good.ts ', 'src/info.txt', 'gone.ts', '.env', 'private.key']) put(name);
  assert.equal((await search()).files.length, 3);
  unlinkSync(join(folder, 'gone.ts'));
  renameSync(join(folder, 'src'), join(folder, 'moved'));
  symlinkSync(join(folder, 'moved'), join(folder, 'src'));
  symlinkSync(user.at('account.json'), join(folder, 'gone.ts'));
  for (const name of [
    '../account.json', 'moved/../good.ts', '/tmp/file', 'gone.ts', 'src/info.txt', 'moved', '.env', 'private.key',
    'deleted.ts', 'a\n@"/tmp/other"', 'good.ts#L1', 'good.ts ',
  ]) {
    const id = requestId();
    assert.deepEqual(await start(['good.ts', name], [], id), { type: 'failed', reason: 'reference' }, name);
    assert.equal((await user.ask({ op: 'checkChat', requestId: id })).state, 'absent');
  }
  assert.deepEqual(await start(Array(9).fill('good.ts')), { type: 'failed', reason: 'reference' });
  assert.deepEqual((await user.ask({ op: 'sessions' })).sessions, []);
  assert.equal(proxy.requests.length, 0);
});

scene('CLI 能读到同名中文路径和图片，复用时只带回原提问', async ({ user, proxy, folder, put, start }) => {
  const selected = ['src/文章 记录.md', 'test/文章 记录.md'];
  put(selected[0], 'MARK_SELECTED_FIRST');
  put(selected[1], 'MARK_SELECTED_SECOND');
  put('other/文章 记录.md', 'MARK_UNSELECTED');
  const png = readFileSync(join(ROOT, 'chromium/files/chrome/app/theme/chromium/product_logo_128.png'));
  const image = { kind: 'png', data: png.toString('base64') };
  const { type, chat } = await start([...selected, selected[0]], [image]);
  assert.equal(type, 'chatOpened');
  const terminal = user.attach(chat);
  try {
    await terminal.until('FAKE_REPLY');
    const request = proxy.requests.find(r => r.message.messages.some(m =>
      Array.isArray(m.content) && m.content.some(b => b.text?.includes(prompt))));
    assert.ok(request, '多行提问未丢失');
    const blocks = request.message.messages.flatMap(m => Array.isArray(m.content) ? m.content : []);
    const question = blocks.find(b => b.text?.includes(prompt)).text;
    assert.ok(question.startsWith(`${prompt}\n@"./${selected[0]}"\n@"./${selected[1]}"`));
    assert.equal(question.split(selected[0]).length, 2, '相同文件去重');
    const text = blocks.map(b => b.text).join('\n');
    assert.ok(text.includes('MARK_SELECTED_FIRST') && text.includes('MARK_SELECTED_SECOND'));
    assert.ok(!text.includes('MARK_UNSELECTED'));
    assert.ok(blocks.some(b => b.type === 'image' && b.source.data === image.data));

    // 终端先显示回复，聊天记录稍后落盘，等到能取回本轮提问再检查。
    const peek = () => user.ask({ op: 'peekChat', chat });
    let preview = await peek();
    for (let i = 0; i < 100 && !preview.turn; i++) { await pause(50); preview = await peek(); }
    assert.equal(preview.question, prompt);
    assert.ok(preview.turn);
    assert.deepEqual(await user.ask({ op: 'reusePrompt', chat, turn: preview.turn }), { type: 'promptDraft', prompt, folder });
  } finally { terminal.close(); await user.ask({ op: 'endChat', chat }); }
});
