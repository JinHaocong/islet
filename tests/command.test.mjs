// 终端命令的添加、移除、冲突和测试启动。用真实的 shell 和假用户目录。运行：node --test tests/command.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { TEST_VERSION, LAUNCHER, daemon, home, upstream } from './fake.mjs';
import { terminal } from './terminal.mjs';

const LINE = 'export PATH="$HOME/.local/bin:$PATH"';

/** 直接启动后台服务，让它也用假接口和假账号。 */
const scene = (name, login, config, body) => test(name, { concurrency: true, timeout: 40_000 }, async () => {
  const proxy = await upstream(), user = home({ proxy: { kind: 'http', port: proxy.port }, ...config });
  const shell = typeof login === 'function' ? login(user) : login;
  const service = await daemon(user, { ISLET_TEST_SHELL: shell });
  const link = user.at('.local/bin/islet-claude');
  /** 像用户新开一个终端那样输入命令。不能同步等待，否则同一进程里的假接口无法回应。 */
  const type = text => new Promise(done => {
    const { HOME, USER, TERM, ISLET_TEST_API, ISLET_TEST_CLAUDE } = user.env;
    const child = spawn(shell, ['-l', '-i', '-c', text], { cwd: user.at('project'), timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'],
      env: { HOME, USER, TERM, ISLET_TEST_API, ISLET_TEST_CLAUDE, PATH: '/usr/bin:/bin' } });
    let out = '';
    child.stdout.on('data', part => out += part);
    child.on('close', code => done([code, out]));
  });
  const command = async () => (await user.ask({ op: 'terminalCommand' })).command;
  const change = patch => user.ask({ op: 'changeConfig', patch });
  try {
    await body({ user, proxy, link, type, command, change });
  } finally { service.kill(); user.remove(); proxy.close(); }
});

scene('打开、使用、关闭', '/bin/zsh', { setupDone: false }, async ({ user, link, type, command, change }) => {
  writeFileSync(user.at('.zshrc'), `echo 欢迎语\n${LINE}\n`);
  assert.deepEqual(await command(), { state: 'off' });
  assert.ok(!existsSync(user.at('.local')), '首次设置完成前不放任何东西');

  await change({ setupDone: true });
  assert.equal(readlinkSync(link), LAUNCHER, '默认打开，设置完成后自动添加');
  assert.deepEqual(await command(), { state: 'ready' });
  const [code, out] = await type('islet-claude --version');
  assert.deepEqual([code, out], [0, `欢迎语\n${TEST_VERSION} (Claude Code)\n`]);
  const [asked, answer] = await type('islet-claude -p "解释这个项目"');
  assert.deepEqual([asked, answer], [0, '欢迎语\nFAKE_REPLY\n'], '设置页里的写法能直接用');

  writeFileSync(user.at('.claude/settings.json'), '{}');
  const screen = terminal([link, '--dangerously-skip-permissions'], { cwd: user.at('project'), env: user.env });
  try {
    await screen.enter();
    await change({ terminalCommand: false });
    assert.ok(!existsSync(link), '关闭后移除');
    assert.deepEqual(await command(), { state: 'off' });
    await screen.type('MARK_STILL_HERE');
    await screen.until(() => screen.text().includes('FAKE_REPLY'), '关闭命令后，正在使用的会话不受影响');
  } finally { screen.kill(); }
  assert.equal((await type('islet-claude --version'))[0], 127, '新的终端里找不到命令');
  await change({ terminalCommand: true });
  assert.equal((await type('islet-claude --version'))[0], 0, '再打开时重新添加');
  assert.equal(readFileSync(user.at('.zshrc'), 'utf8'), `echo 欢迎语\n${LINE}\n`, '没有改终端配置');
});

scene('开关 islet-claude 不改变原来的 claude', '/bin/zsh', { setupDone: false }, async ({ user, link, type, change }) => {
  const original = user.at('bin/claude');
  writeFileSync(original, '#!/bin/sh\necho 原来的程序\n', { mode: 0o755 });
  writeFileSync(user.at('.zshrc'), `export PATH="$HOME/bin:$PATH"\n${LINE}\n`);
  for (const patch of [{ setupDone: true }, { terminalCommand: false }, { terminalCommand: true }]) {
    await change(patch);
    assert.equal(existsSync(link), patch.terminalCommand ?? true);
    assert.deepEqual(await type('command -v claude'), [0, `${original}\n`]);
    assert.deepEqual(await type('claude'), [0, '原来的程序\n']);
  }
});

scene('已有同名文件时不覆盖，处理后恢复', '/bin/zsh', { setupDone: false }, async ({ user, link, type, command, change }) => {
  writeFileSync(user.at('.zshrc'), `${LINE}\n`);
  mkdirSync(user.at('.local/bin'), { recursive: true });
  writeFileSync(link, '#!/bin/sh\necho 别人的程序\n'); chmodSync(link, 0o755);
  assert.equal((await change({ setupDone: true })).config.setupDone, true, '同名冲突不打断首次设置');
  assert.deepEqual(await command(), { state: 'taken', file: link });
  await change({ terminalCommand: false });
  assert.deepEqual(await type('islet-claude'), [0, '别人的程序\n'], '打开和关闭都不动它');
  await change({ terminalCommand: true });
  rmSync(link);
  assert.deepEqual(await command(), { state: 'ready' }, '删掉后再看一次就好了');
});

scene('用户自建的同目标软链接可直接使用，关闭开关也不会删除', '/bin/zsh', { setupDone: false }, async ({ user, link, type, command, change }) => {
  writeFileSync(user.at('.zshrc'), `${LINE}\n`);
  mkdirSync(user.at('.local/bin'), { recursive: true });
  symlinkSync(LAUNCHER, link);
  await change({ setupDone: true });
  assert.deepEqual(await command(), { state: 'ready' });
  assert.ok(!existsSync(user.at('.islet/command.identity')), '不能认领已有链接');
  await change({ terminalCommand: false });
  assert.deepEqual(await command(), { state: 'taken', file: link });
  assert.equal(readlinkSync(link), LAUNCHER);
  assert.deepEqual(await type('command -v islet-claude'), [0, `${link}\n`]);
});

scene('搜索路径前面的同名文件可执行时才提示冲突', '/bin/zsh', {}, async ({ user, link, type, command }) => {
  const file = user.at('bin/islet-claude');
  writeFileSync(file, '#!/bin/sh\necho 另一个程序\n', { mode: 0o755 });
  writeFileSync(user.at('.zshrc'), `${LINE}\nexport PATH="$HOME/bin:$PATH"\n`);
  assert.deepEqual(await type('islet-claude'), [0, '另一个程序\n']);
  assert.deepEqual(await command(), { state: 'taken', file });
  chmodSync(file, 0o644);
  assert.deepEqual(await type('command -v islet-claude'), [0, `${link}\n`]);
  assert.deepEqual(await command(), { state: 'ready' });
});

scene('读不到终端搜索路径时不提示，恢复后重新检查', '/bin/zsh', {}, async ({ user, link, type, command }) => {
  writeFileSync(user.at('.zshrc'), 'unset PATH\n');
  assert.deepEqual(await type('[[ -z ${PATH+x} ]]'), [0, '']);
  assert.deepEqual(await command(), { state: 'ready' });
  assert.equal(readlinkSync(link), LAUNCHER);
  writeFileSync(user.at('.zshrc'), 'export PATH="/usr/bin:/bin"\n');
  assert.deepEqual(await command(), { state: 'notFound', file: '~/.zshrc', line: LINE });
});

for (const [shell, file] of [['/bin/zsh', '.zshrc'], ['/bin/bash', '.bash_profile']]) {
  scene(`终端找不到命令时给出要添加的一行：${shell}`, shell, {}, async ({ user, link, type, command }) => {
    const advice = await command();
    assert.deepEqual(advice, { state: 'notFound', file: `~/${file}`, line: LINE });
    assert.ok(existsSync(link) && !existsSync(user.at(file)), '命令已添加，但不自动改配置');
    writeFileSync(user.at(file), `${advice.line}\n`);
    assert.deepEqual(await command(), { state: 'ready' }, '照做之后就能用');
    assert.equal((await type('islet-claude --version'))[0], 0);
  });
}

// 用 zsh 提供环境，只检查按 shell 文件名选择的提示，不执行 fish 语法。
const mockFish = user => {
  const shell = user.at('bin/fish');
  symlinkSync('/bin/zsh', shell);
  return shell;
};
scene('fish 的配置文件和建议命令（模拟 shell 名称）', mockFish, {}, async ({ user, command }) => {
  assert.deepEqual(await command(), { state: 'notFound', file: '~/.config/fish/config.fish', line: 'fish_add_path ~/.local/bin' });
  assert.ok(!existsSync(user.at('.config/fish/config.fish')));
});

scene('测试启动：能启动时没有说明，不能启动时给出终端里的说明', '/bin/zsh', {}, async ({ user, proxy, change }) => {
  const problem = async () => (await user.ask({ op: 'testLaunch' })).problem;
  assert.deepEqual(await problem(), []);
  assert.equal(proxy.requests.length, 0, '不发送对话');
  await change({ setupDone: false });
  assert.deepEqual(await problem(), ['还没有完成首次设置，Claude 没有启动。', '请先打开 Islet，确认上网端口。']);
  await change({ setupDone: true });
  proxy.close();
  assert.deepEqual(await problem(), [`端口 ${proxy.port} 连不上，Claude 没有启动。`, '请确认代理软件正在运行，或在 Islet 的设置里修改端口。']);
});
