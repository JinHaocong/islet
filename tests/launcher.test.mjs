// 用真实的 Claude Code 跑完整流程。运行：node --test tests/launcher.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import test from 'node:test';
import { TEST_VERSION, home, upstream } from './fake.mjs';
import { pause } from './terminal.mjs';

/** 建好假环境，结束后清理。 */
const scene = (name, config, body) => test(name, { concurrency: true, timeout: 40_000 }, async () => {
  const proxy = await upstream(), user = home({ proxy: { kind: 'http', port: proxy.port }, ...config });
  try { await body(user, proxy); } finally { user.remove(); proxy.close(); }
});
const outcomes = report => Object.fromEntries(report.items.map(line => [line.item, line.outcome]));
const PASSED = Object.fromEntries(['network', 'device', 'osVersion', 'gitUser', 'locale', 'identity', 'shared', 'commands'].map(item => [item, 'pass']));
const ORCA = ['--output-format', 'stream-json', '--verbose', '--settings', '{"fastMode":false,"hooks":{"Stop":[{"hooks":[{"type":"command","command":"touch stop.out"}]}]}}', '--dangerously-skip-permissions'];

scene('完整流程：隔离的内容没有发出去，共用的内容都在', {}, async (user, proxy) => {
  const before = ['.claude.json', '.claude/CLAUDE.md', '.claude/settings.json'].map(file => readFileSync(user.at(file), 'utf8'));
  const command = 'echo $FROM_TERMINAL/$TZ/$CLAUDECODE/${HTTPS_PROXY:-none}/${CLAUDE_CONFIG_DIR:-none}; hostname; git config user.name';
  const result = await user.run([...ORCA, '-p', `MARK_FIRST RUN:${command}:END`]);
  assert.equal(result.code, 0, result.err + result.out.slice(-600));
  assert.match(result.out, /FAKE_REPLY/);
  assert.ok(proxy.requests.length >= 2 && proxy.requests.every(item => item.url.startsWith('http://api.islet.invalid')), '请求都从指定端口出去');
  console.log('其他想连的地址', JSON.stringify([...new Set(proxy.tunnels)]));
  const sent = proxy.requests.map(item => item.text).join('\n');
  for (const mark of ['MARK_GLOBAL', 'MARK_SKILL', 'MARK_FIRST', 'MARK_GIT_USER', 'Current branch', 'Darwin unknown']) assert.ok(sent.includes(mark), mark);
  const first = proxy.requests.find(item => item.text.includes('MARK_FIRST')).text;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati' }).format(new Date());
  assert.ok(first.includes(day), '日期按设置的时区');
  for (const mark of ['MARK_OUTER_DEVICE', 'MARK_OUTER_ENV', hostname()]) assert.ok(!first.includes(mark), `${mark} 不应发出`);
  const output = JSON.stringify(proxy.requests.at(-1).message.messages);
  assert.ok(output.includes('venv/Asia/Shanghai/1/none/none'), '命令沿用终端的环境 ' + output.slice(-500));
  assert.ok(output.includes(hostname()), '命令在受限区外执行');
  assert.equal(readFileSync(user.at('hook.out'), 'utf8').trim(), hostname(), '外部 hooks 在受限区外执行');
  assert.ok(existsSync(user.at('project/stop.out')), 'Orca 传来的 hooks 也执行');
  const [folder] = readdirSync(user.at('.claude/projects'));
  assert.ok(readdirSync(user.at('.claude/projects', folder)).some(file => file.endsWith('.jsonl')), '聊天记录存到外部的同一份');
  const own = JSON.parse(readFileSync(user.at('.islet/claude/.claude.json'), 'utf8'));
  assert.ok(own.userID && own.userID !== 'MARK_OUTER_DEVICE', '设备标识单独一份');
  assert.deepEqual(['.claude.json', '.claude/CLAUDE.md', '.claude/settings.json'].map(file => readFileSync(user.at(file), 'utf8')), before, '外部文件没变');
  await new Promise(done => setTimeout(done, 300));
  assert.deepEqual(readdirSync(user.at('.islet/run')).filter(file => file.startsWith('settings-')), [], '会话设置用完即删');
  const last = await user.ask({ op: 'lastCheck' });
  assert.deepEqual(outcomes(last), { ...PASSED, gitUser: 'off' }, '启动前逐项检查过');
  assert.equal(statSync(user.at('.islet/run/egress.json')).mode & 0o077, 0, '口令文件只有本人能读');
});

scene('重新检查：设置和共用内容变化后，结果跟着变', { hide: { gitUser: true, osVersion: false } }, async user => {
  assert.equal((await user.run(['--version'])).code, 0, '后台已启动');
  const first = await user.ask({ op: 'check' });
  assert.deepEqual(outcomes(first), { ...PASSED, osVersion: 'off' });
  assert.ok(Math.abs(Date.now() - first.at) < 10_000);
  await user.ask({ op: 'changeConfig', patch: { hide: { gitUser: false, osVersion: true } } });
  assert.deepEqual(outcomes(await user.ask({ op: 'check' })), { ...PASSED, gitUser: 'off' });
  // 共用目录被换成别的内容时，不覆盖它，但也不能算通过。
  unlinkSync(user.at('.islet/claude/skills')); mkdirSync(user.at('.islet/claude/skills/other'), { recursive: true });
  assert.equal(outcomes(await user.ask({ op: 'check' })).shared, 'fail');
  assert.deepEqual((await user.ask({ op: 'sessions' })).sessions, [], '检查不算会话');
});

scene('接着外部的聊天，两边都能继续并看到对方新增的技能', {}, async (user, proxy) => {
  const id = '11111111-2222-4333-8444-555555555555';
  // 直接运行 Mac 上的 Claude，代表“外部”；同样只用假账号，接口指向本机。
  const env = { HOME: user.dir, PATH: user.env.PATH, USER: 'tester', SHELL: '/bin/zsh', ANTHROPIC_BASE_URL: `http://127.0.0.1:${proxy.port}`,
    ANTHROPIC_API_KEY: 'sk-test', CLAUDE_CODE_MAX_RETRIES: '0', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', NO_PROXY: '127.0.0.1' };
  const outside = (...args) => new Promise((done, fail) => {
    const child = spawn(user.env.ISLET_TEST_CLAUDE, ['-p', ...args], { cwd: user.at('project'), env, stdio: 'ignore', timeout: 20_000 });
    child.on('error', fail);
    child.on('close', code => code === 0 ? done() : fail(new Error(`外部的 Claude 没有正常结束：${code}`)));
  });
  const addSkill = (root, name) => {
    mkdirSync(user.at(root, 'skills', name));
    writeFileSync(user.at(root, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: SKILL_${name}\n---\n演示技能\n`);
  };
  await outside('--session-id', id, 'MARK_OUTSIDE');
  addSkill('.claude', 'outside');
  const outer = readFileSync(user.at('.claude.json'), 'utf8');
  const result = await user.run(['-p', '--resume', id, 'MARK_INSIDE']);
  assert.deepEqual([result.code, result.out, result.err], [0, 'FAKE_REPLY\n', '']);
  assert.equal(readFileSync(user.at('.claude.json'), 'utf8'), outer, 'Islet 不改外部账号');
  const inside = proxy.requests.findLast(item => item.text.includes('MARK_INSIDE')).text;
  assert.ok(inside.includes('MARK_OUTSIDE'), 'Islet 接上外部聊天');
  assert.ok(inside.includes('SKILL_outside'), 'Islet 看到外部新增的技能');

  addSkill('.islet/claude', 'inside');
  const own = readFileSync(user.at('.islet/claude/.claude.json'), 'utf8');
  await outside('--continue', 'MARK_BACK');
  assert.equal(readFileSync(user.at('.islet/claude/.claude.json'), 'utf8'), own, '外部不改 Islet 账号');
  const back = proxy.requests.findLast(item => item.text.includes('MARK_BACK')).text;
  assert.ok(back.includes('MARK_OUTSIDE') && back.includes('MARK_INSIDE'), '外部接上两边的历史消息');
  assert.ok(back.includes('SKILL_inside'), '外部看到 Islet 新增的技能');

  // 外部程序直接打开共用记录时不会向 isletd 登记。保持输入流打开，避免在进程已退出后才取样。
  const external = spawn(user.env.ISLET_TEST_CLAUDE, ['-p', '--resume', id, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
    { cwd: user.at('project'), env, stdio: ['pipe', 'pipe', 'ignore'], timeout: 12_000 });
  const ended = new Promise(done => external.once('close', done));
  let output = '';
  external.stdout.on('data', bytes => output += bytes);
  try {
    external.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: 'MARK_UNTRACKED' } }) + '\n');
    for (let i = 0; i < 160 && !output.includes('FAKE_REPLY') && external.exitCode === null; i++) await pause(50);
    assert.ok(output.includes('FAKE_REPLY') && proxy.requests.some(r => r.text.includes('MARK_UNTRACKED')), '外部正在使用该聊天');
    const { sessions } = await user.ask({ op: 'sessions' });
    assert.equal(external.exitCode, null);
    assert.equal(external.signalCode, null);
    assert.ok(!sessions.some(item => item.chat === id), '直接使用原版 claude 不会被误标为 Islet、终端或 Orca 会话');
  } finally { external.stdin.end(); await ended; }
});

scene('修改时区后重新打开同一聊天，Claude 使用新日期', {}, async (user, proxy) => {
  const id = '11111111-2222-4333-8444-555555555555';
  // 两地相差整整一天。历史消息里保留着旧日期，只检查最后一次日期提示。
  for (const [flag, timeZone] of [['--session-id', 'Pacific/Kiritimati'], ['--resume', 'Pacific/Honolulu']]) {
    if (flag === '--resume') await user.ask({ op: 'changeConfig', patch: { timezone: timeZone } });
    const clock = new Intl.DateTimeFormat('en-CA', { timeZone }), before = clock.format();
    const prompt = `MARK_DATE_${flag}`;
    const result = await user.run(['-p', flag, id, prompt]);
    assert.equal(result.code, 0, result.err);
    const sent = proxy.requests.findLast(item => item.text.includes(prompt)).text;
    const day = [...sent.matchAll(/Today's date is (?:now )?(\d{4}-\d{2}-\d{2})/g)].at(-1)?.[1];
    assert.ok(day === before || day === clock.format(), `${timeZone} 实际日期 ${day}`);
  }
});

scene('打开“隐藏 Git 用户名”后不再发送', { hide: { gitUser: true } }, async (user, proxy) => {
  const result = await user.run(['-p', 'hi']);
  assert.equal(result.code, 0, result.err);
  const sent = proxy.requests.map(item => item.text).join('');
  assert.ok(!sent.includes('MARK_GIT_USER') && sent.includes('Current branch'));
});

scene('端口连不上时不启动', {}, async (user, proxy) => {
  proxy.close();
  const began = Date.now(), result = await user.run(['-p', 'hi']);
  assert.deepEqual([result.code, result.out, result.err], [1, '', `端口 ${proxy.port} 连不上，Claude 没有启动。\n请确认代理软件正在运行，或在 Islet 的设置里修改端口。\n`]);
  assert.ok(Date.now() - began < 3000);
});

for (const [rule, name] of [['network', '只能通过指定端口上网'], ['device', '读不到真实主机名、序列号、硬件 UUID 和网卡'], ['os', '看不到系统版本']]) {
  scene(`限制失效时不启动：${name}`, {}, async (user, proxy) => {
    const result = await user.run(['-p', 'hi'], { ISLET_TEST_BREAK: rule });
    assert.deepEqual([result.code, result.err], [1, `隔离检查没有通过，Claude 没有启动。\n没有生效的项目：${name}。请先更新 Islet，再重新运行。\n`]);
    assert.equal(proxy.requests.length, 0);
    assert.equal(outcomes(await user.ask({ op: 'lastCheck' }))[{ network: 'network', device: 'device', os: 'osVersion' }[rule]], 'fail', '界面能看到是哪一项');
  });
}

scene('没有完成首次设置、没有登录、更新命令', { setupDone: false }, async user => {
  assert.match((await user.run(['-p', 'hi'])).err, /^还没有完成首次设置，Claude 没有启动。/);
  const update = await user.run(['update']);
  assert.deepEqual([update.code, update.err], [1, 'Claude Code 的版本由 Islet 管理，请在 Islet 设置的“更新”里操作。\n']);
  const version = await user.run(['--version']);
  assert.deepEqual([version.code, version.out], [0, `${TEST_VERSION} (Claude Code)\n`], '看版本不需要端口');
});

scene('没有登录时不启动，即使外部已登录', {}, async (user, proxy) => {
  const outer = JSON.stringify({ userID: 'MARK_OUTER_DEVICE', oauthAccount: { accountUuid: 'outer' } });
  writeFileSync(user.at('.claude.json'), outer);
  const result = await user.run(['-p', 'hi'], { ISLET_TEST_API: undefined });
  assert.deepEqual([result.code, result.err], [1, '还没有登录 Claude，Claude 没有启动。\n请先在 Islet 里登录，再重新运行。\n']);
  assert.equal(readFileSync(user.at('.claude.json'), 'utf8'), outer);
  assert.equal(proxy.requests.length, 0);
});
