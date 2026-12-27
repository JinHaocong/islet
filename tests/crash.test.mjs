// 后台服务由 launchd 管理，被强制结束后自动恢复。用临时名字登记，结束后取消。运行：node --test tests/crash.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { LAUNCHER, home, upstream } from './fake.mjs';
import { pause, terminal } from './terminal.mjs';

const label = `app.islet.test.${process.pid}`, target = `gui/${process.getuid()}/${label}`;
const daemon = () => Number(spawnSync('/bin/launchctl', ['print', target], { encoding: 'utf8' }).stdout.match(/\n\tpid = (\d+)/)?.[1]);

test('后台服务被强制结束后自动恢复，会话还在，并说明原因', async () => {
  const proxy = await upstream({ open: true }), user = home({ proxy: { kind: 'http', port: proxy.port } });
  writeFileSync(user.at('.claude/settings.json'), '{}');
  user.env.ISLET_TEST_LABEL = label;
  const orphan = user.at('.islet/run', `settings-${'f'.repeat(32)}.json`);
  mkdirSync(user.at('.islet/run'), { recursive: true });
  writeFileSync(orphan, '{}');
  const screen = terminal(['/bin/zsh', '-f', '-c', `"${LAUNCHER}" --dangerously-skip-permissions; echo "NEXT_PROMPT $?"`], { cwd: user.at('project'), env: user.env });
  const sessions = async () => (await user.ask({ op: 'sessions' })).sessions;
  const replies = () => screen.text().split('FAKE_REPLY').length - 1;
  const say = async text => { const count = replies(); await screen.type(text); await screen.until(() => replies() > count, `“${text}”的回复`); };
  try {
    await screen.enter();
    await say('MARK_BEFORE');
    const first = daemon(), [session] = await sessions();
    assert.ok(first > 0, '由 launchd 启动');
    assert.ok(session.chat);
    const active = user.at('.islet/run', `settings-${session.session}.json`);
    assert.ok(!existsSync(orphan) && existsSync(active), '无索引首次启动清掉空白占位文件');
    const saved = readFileSync(user.at('.islet/run/sessions.json'), 'utf8');
    assert.ok(saved.includes(session.chat) && !saved.includes('FROM_TERMINAL'), '不保存环境变量');

    writeFileSync(orphan, '{}');
    process.kill(first, 'SIGKILL');
    const began = Date.now();
    await screen.until(() => daemon() > 0 && daemon() !== first, '自动恢复');
    let restored;
    for (let i = 0; i < 100 && !restored; i++) { restored = await sessions().catch(() => null); if (!restored) await pause(50); }
    console.log(`恢复用了 ${Date.now() - began} 毫秒`);
    assert.deepEqual(restored, [session], '认回原来的会话');
    assert.ok(!existsSync(orphan) && existsSync(active), '恢复保留真实会话的设置，清理无主空白设置');

    await say('MARK_AFTER');
    assert.ok(proxy.requests.some(item => item.text.includes('MARK_AFTER')), '原来的会话能继续上网');
    await say('RUN:echo MARK_COMMAND_OUTPUT_$((1+1)):END');
    const last = JSON.stringify(proxy.requests.at(-1).message.messages.at(-1));
    assert.ok(last.includes('后台服务意外退出后重启过，这个会话不能再执行命令。请重新打开会话，聊天记录都在。') && !last.includes('MARK_COMMAND_OUTPUT_2'), last.slice(0, 600));

    assert.deepEqual(await user.ask({ op: 'take', chat: session.chat, session: session.session }), { type: 'done' });
    await screen.until(() => screen.text().includes('NEXT_PROMPT'), '回到命令行');
    assert.deepEqual((await sessions()).map(s=>[s.chat,s.place.kind]),[[session.chat,'islet']]);
    assert.deepEqual(await user.ask({op:'endChat',chat:session.chat}), {type:'done'});
    const count = proxy.requests.length;
    const reopened = await user.run(['-p', '--dangerously-skip-permissions', '--resume', session.chat, 'hello']);
    assert.equal(reopened.code, 0, reopened.err);
    assert.ok(proxy.requests.slice(count).some(item => item.text.includes('MARK_AFTER')), '重新打开后聊天记录完整');
  } finally {
    screen.kill();
    spawnSync('/bin/launchctl', ['bootout', target]);
    user.remove(); proxy.close();
  }
  assert.ok(!execFileSync('/bin/launchctl', ['list'], { encoding: 'utf8' }).includes(label), '不留登记');
});
