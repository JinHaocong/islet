// 在模拟终端里使用真实的 Claude Code：输入、回复、执行命令、中断、退出，以及被 Islet 接走。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { LAUNCHER, home, upstream } from './fake.mjs';
import { pause, terminal } from './terminal.mjs';

/** 准备假环境并打开模拟终端，结束后清理。 */
const scene = (name, command, body) => test(name, { concurrency: true, timeout: 40_000 }, async () => {
  const proxy = await upstream({ open: true }), user = home({ proxy: { kind: 'http', port: proxy.port } });
  writeFileSync(user.at('.claude/settings.json'), '{}');
  const screen = terminal(command, { cwd: user.at('project'), env: user.env });
  try { await body(screen, user, proxy); } finally { screen.kill(); user.remove(); proxy.close(); }
});
const running = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

scene('对话、执行命令、中断和退出', [LAUNCHER, '--dangerously-skip-permissions'], async (screen, user, proxy) => {
  await screen.enter();
  assert.match(execFileSync('ps', ['-o', 'comm=', '-p', screen.pid()], { encoding: 'utf8' }), /claude/, '启动器已经变成 Claude');

  await screen.type('你好 中文输入');
  await screen.until(() => screen.text().includes('FAKE_REPLY'), '回复');
  assert.ok(proxy.requests.some(item => item.text.includes('你好 中文输入')));

  const file = user.at('project/pid.txt');
  await screen.type('RUN:echo $$ > pid.txt; sleep 60:END');
  await screen.until(() => existsSync(file) && readFileSync(file, 'utf8').trim(), '命令开始');
  const command = Number(readFileSync(file, 'utf8'));
  assert.ok(running(command));
  await pause(500);
  screen.press('\x1b');
  await screen.until(() => !running(command), '按 Esc 后命令停止');

  await screen.type('/exit');
  assert.equal(await Promise.race([screen.closed, pause(8000).then(() => '没有退出')]), 0);
  assert.ok(!existsSync(user.at('Applications')), '没有登记 claude-cli:// 链接');
});

// 外面套一层 shell，用来核对说明显示在命令行提示符之前。
const IN_SHELL = ['/bin/zsh', '-f', '-c', `"${LAUNCHER}" --dangerously-skip-permissions; echo "NEXT_PROMPT $?"`];

scene('端口断开后原会话继续使用', IN_SHELL, async (screen, user, proxy) => {
  await screen.enter();
  const state = user.watch();
  const change = port => user.ask({ op: 'changeConfig', patch: { proxy: { port } } });
  try {
    await screen.type('MARK_BEFORE_OFFLINE');
    await screen.until(() => screen.text().includes('FAKE_REPLY'), '第一次回复');
    const [before] = (await user.ask({ op: 'sessions' })).sessions;
    await change(9);
    await state.until(s => s.config.proxy.port === 9 && !s.online, '端口断开');
    await screen.type('MARK_DURING_OFFLINE');
    await screen.until(() => screen.text().includes('502'), '断开后请求失败');
    assert.ok(!proxy.requests.some(item => item.text.includes('MARK_DURING_OFFLINE')), '不能沿用旧端口');
    assert.deepEqual((await user.ask({ op: 'sessions' })).sessions, [before]);
    await change(proxy.port);
    await state.until(s => s.online && s.config.proxy.port === proxy.port, '端口恢复');
    await screen.type('MARK_AFTER_OFFLINE');
    await screen.until(() => proxy.requests.some(item => item.text.includes('MARK_AFTER_OFFLINE') &&
      item.text.includes('MARK_BEFORE_OFFLINE')), '同一聊天带着旧历史收到新问题');
    await screen.until(() => screen.text().split('FAKE_REPLY').length > 2, '恢复后收到回复');
    assert.deepEqual((await user.ask({ op: 'sessions' })).sessions, [before]);
  } finally { state.close(); }
});

scene('在 Islet 里接着用时，终端里的退出并说明', IN_SHELL, async (screen, user) => {
  await screen.enter();
  await screen.type('MARK_CHAT');
  await screen.until(() => screen.text().includes('FAKE_REPLY'), '回复');
  const { sessions: [session], ...more } = await user.ask({ op: 'sessions' });
  assert.deepEqual([more, session.place, session.cwd], [{ type: 'sessions' }, { kind: 'terminal' }, user.at('project')]);
  assert.match(session.chat, /^[0-9a-f-]{36}$/);
  assert.ok(Math.abs(Date.now() - session.started) < 60_000);

  // 正在终端里使用时，从别处按编号打开不会启动，也不影响终端里的。
  const second = await user.run(['-p', '--resume', session.chat, 'hi'], { ORCA_AGENT_SESSION_ID: 'x' });
  assert.deepEqual([second.code, second.err], [1, '这个会话正在终端里使用，Claude 没有启动。\n同一时间只能在一处使用，请先在那边退出，再重新运行。\n']);
  assert.equal((await user.ask({ op: 'sessions' })).sessions.length, 1);

  assert.deepEqual(await user.ask({ op: 'take', chat: session.chat, session: session.session }), { type: 'done' });
  const next = (await user.ask({op:'sessions'})).sessions;
  assert.deepEqual(next.map(s=>[s.chat,s.place.kind]),[[session.chat,'islet']], '答复时本地已接回');
  await screen.until(() => screen.text().includes('NEXT_PROMPT'), '回到命令行');
  assert.match(screen.text(), /正在转到 Islet。\s+NEXT_PROMPT 143/, '说明在命令行提示符前面');

  assert.deepEqual(await user.ask({op:'endChat',chat:session.chat}), {type:'done'});
  const resumed = await user.run(['-p', '--resume', session.chat, 'hi'], { ISLET_PLACE: '1' });
  assert.equal(resumed.code, 0, resumed.err);
});

scene('从列表里选到别处正在用的聊天时，后来的退出', IN_SHELL, async (screen, user) => {
  await screen.enter();
  await screen.type('MARK_CHAT');
  await screen.until(() => screen.text().includes('FAKE_REPLY'), '回复');
  const [session] = (await user.ask({ op: 'sessions' })).sessions;
  const later = terminal(['/bin/zsh', '-f', '-c', `"${LAUNCHER}" --continue --dangerously-skip-permissions; echo "NEXT_PROMPT $?"`],
    { cwd: user.at('project'), env: { ...user.env, ISLET_PLACE: '1' } });
  try {
    await later.until(() => later.text().includes('NEXT_PROMPT'), '后来的退出');
    assert.match(later.text(), /这个会话正在终端里使用，已退出。\s+同一时间只能在一处使用，请先在那边退出，再重新运行。\s+NEXT_PROMPT 143/);
  } finally { later.kill(); }
  assert.deepEqual((await user.ask({ op: 'sessions' })).sessions, [session], '原来的不受影响');
  await screen.type('MARK_AGAIN');
  await screen.until(() => screen.text().split('FAKE_REPLY').length > 2, '还能继续对话');
});
