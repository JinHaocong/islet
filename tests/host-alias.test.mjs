// 仅使用临时资料、模拟账号和本机假接口。只比较随机别名，不输出本机设备信息。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { daemon, home, upstream } from './fake.mjs';
import { pause } from './terminal.mjs';

async function start(user) {
  const service = await daemon(user);
  for (let i = 0; i < 80; i++) {
    if (service.exitCode !== null) break;
    const reply = await user.ask({ op: 'readConfig' }).catch(() => null);
    if (reply?.type === 'config') return { service, alias: reply.config.hostAlias };
    await pause(30);
  }
  service.kill();
  throw Error('独立后台启动失败');
}

const read = user => JSON.parse(readFileSync(user.at('.islet/config.json'), 'utf8'));
const reset = (user, previous) => user.ask({ op: 'regenerateHostAlias', previous });
const valid = /^[A-Z][a-z]{2,15}$/;

async function stop(service) {
  if (!service || service.exitCode !== null || service.signalCode) return;
  const ended = once(service, 'exit');
  service.kill();
  await ended;
}

test('旧资料生成一次，设置、重启及重复确认均不改变别名，手动重置后持久化', async () => {
  const user = home({ customSetting: 'preserved' });
  let live;
  try {
    assert.equal(read(user).hostAlias, undefined);
    live = await start(user);
    const first = live.alias;
    assert.match(first, valid);
    assert.equal(read(user).hostAlias, first);
    assert.equal(read(user).customSetting, 'preserved');
    assert.equal(statSync(user.at('.islet/config.json')).mode & 0o777, 0o600);
    const apply = patch => user.ask({ op: 'changeConfig', patch });
    assert.equal((await apply({ theme: 'dark' })).config.hostAlias, first);
    for (const hostAlias of [null, 'Hazel', 'islet-0123456789abcdef', '', 'untrusted']) {
      assert.deepEqual(await apply({ hostAlias }), { type: 'failed', reason: 'host-alias' });
    }
    await stop(live.service);
    live = await start(user);
    assert.equal(live.alias, first);
    const before = read(user);
    const replies = await Promise.all([reset(user, first), reset(user, first)]);
    assert.deepEqual(replies.map(r => r.type).sort(), ['config', 'failed']);
    const second = replies.find(r => r.type === 'config').config.hostAlias;
    assert.match(second, valid);
    assert.notEqual(first, second);
    assert.deepEqual(read(user), { ...before, hostAlias: second });
    await stop(live.service);
    live = await start(user);
    assert.equal(live.alias, second);
  } finally { await stop(live?.service); user.remove(); }
});

test('升级保留旧版别名，只有确认更换才使用随机英文名', async () => {
  const previous = 'islet-0123456789abcdef';
  const user = home({ hostAlias: previous });
  let live;
  try {
    live = await start(user);
    assert.equal(live.alias, previous);
    const rotated = await reset(user, previous);
    assert.match(rotated.config.hostAlias, valid);
    await stop(live.service);
    live = await start(user);
    assert.equal(live.alias, rotated.config.hostAlias);
  } finally { await stop(live?.service); user.remove(); }
});

test('保存失败不会先换掉内存中的别名', async () => {
  const user = home({});
  const file = user.at('.islet/config.json'), saved = user.at('.islet/original.json');
  let live;
  try {
    live = await start(user);
    renameSync(file, saved);
    mkdirSync(file);
    try {
      assert.deepEqual(await reset(user, live.alias), { type: 'failed', reason: 'save' });
      assert.equal((await user.ask({ op: 'readConfig' })).config.hostAlias, live.alias);
    } finally { rmdirSync(file); renameSync(saved, file); }
    assert.equal(read(user).hostAlias, live.alias);
  } finally { await stop(live?.service); user.remove(); }
});

test('官方 CLI 的模拟对话只在命令隐藏开启后传入别名，轮换不影响 Claude 身份', { timeout: 50_000 }, async () => {
  const proxy = await upstream();
  const user = home({ proxy: { kind: 'http', port: proxy.port }, commands: { hideDevice: true } });
  // 去掉其他测试使用的主机名 hook。这个测试只要求回显虚构值。
  writeFileSync(user.at('.claude/settings.json'), '{}');
  const cliId = () => JSON.parse(readFileSync(user.at('.islet/claude/.claude.json'), 'utf8')).userID;
  const request = async expected => {
    const startAt = proxy.requests.length;
    const result = await user.run(['-p', '--allowedTools', 'Bash(printenv HOSTNAME)', '--', 'RUN:printenv HOSTNAME:END'],
      { HOSTNAME: 'mock-host', HOST: 'mock-host' });
    assert.equal(result.code, 0, '模拟会话没有正常结束');
    const sent = proxy.requests.slice(startAt);
    assert.ok(sent.length >= 2, '必须实际收到命令执行结果');
    assert.ok(!sent[0].text.includes('mock-host'), '调用方变量进入了主进程请求');
    const output = sent.at(-1).message.messages.at(-1).content.find(item => item.type === 'tool_result');
    assert.ok(output && !output.is_error && output.content.trim() === expected, '命令收到的主机名不符合设置');
  };
  let live;
  try {
    live = await start(user);
    await request(live.alias);
    const id = cliId();
    assert.ok(id);
    const changed = await reset(user, live.alias);
    assert.equal(changed.type, 'config');
    await request(changed.config.hostAlias);
    assert.equal(cliId(), id);
    await user.ask({ op: 'changeConfig', patch: { commands: { hideDevice: false } } });
    await request('mock-host');
    assert.equal(cliId(), id);
  } finally { await stop(live?.service); user.remove(); proxy.close(); }
});

test('本机模拟接口区分 Claude 资料标识、会话编号和主机别名', { timeout: 40_000 }, async () => {
  const proxy = await upstream();
  const user = home({ proxy: { kind: 'http', port: proxy.port } });
  writeFileSync(user.at('.claude/settings.json'), '{}');
  const readMetadata = async (marker, ...args) => {
    const startAt = proxy.requests.length;
    const result = await user.run(['-p', ...args, marker]);
    assert.equal(result.code, 0);
    const request = proxy.requests.slice(startAt).find(r => r.text.includes(marker));
    assert.ok(request, '模拟接口应收到当前会话的请求');
    const metadata = JSON.parse(request.message.metadata.user_id);
    const local = JSON.parse(readFileSync(user.at('.islet/claude/.claude.json'), 'utf8'));
    assert.ok(metadata.device_id && metadata.device_id === local.userID, '请求设备标识应与临时资料对应');
    assert.ok(metadata.session_id && request.headers['x-claude-code-session-id'] === metadata.session_id);
    return metadata;
  };
  let live;
  try {
    live = await start(user);
    const first = await readMetadata('LOCAL_ALIAS_FIRST');
    const change = await reset(user, live.alias);
    assert.equal(change.type, 'config');
    const next = await readMetadata('LOCAL_ALIAS_NEW');
    assert.ok(next.device_id === first.device_id && next.session_id !== first.session_id, '改名后设备标识保持，新的会话另有编号');
    const resumed = await readMetadata('LOCAL_ALIAS_RESUME', '--resume', first.session_id);
    assert.ok(resumed.session_id === first.session_id && resumed.device_id === first.device_id, '续聊保留会话和设备标识');
  } finally { await stop(live?.service); user.remove(); proxy.close(); }
});
