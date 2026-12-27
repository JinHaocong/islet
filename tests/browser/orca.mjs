// 在独立的 Orca 运行时用真实聊天通道测试。只启动临时用户和本机接口，不打开日常 Orca 的项目。
// node tests/browser/orca.mjs [截图目录]
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { daemon, LAUNCHER } from '../fake.mjs';
import { sample } from '../sample.mjs';
import { pause } from '../terminal.mjs';
import { openWindow } from './window.mjs';

const shared = await sample(), { user, env: more, proxy } = shared, service = await daemon(user, more);
const root = user.at('orca'), cwd = user.at('project'), cli = process.env.ORCA_CLI_COMMAND ?? 'orca';
const args = { cwd, env: {
  ...user.env, USER: process.env.USER, LOGNAME: process.env.USER, LANG: 'en_US.UTF-8',
  ORCA_SERVE_RUNTIME: 'orcad', ORCA_USER_DATA_PATH: root, CI: '1', GIT_CONFIG_NOSYSTEM: '1',
  PATH: `${user.at('bin')}:/usr/bin:/bin:/usr/sbin:/sbin:${dirname(process.execPath)}`,
  ANTHROPIC_API_KEY: 'sk-test', ANTHROPIC_BASE_URL: `http://127.0.0.1:${proxy.port}`,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CONFIG_DIR: user.at('.claude'),
} };
mkdirSync(root, { mode: 0o700 });
// 只在临时登录 shell 中切换命令。第一轮使用原版，重启测试运行时后换为 Islet。
const enabled = user.at('use-islet');
for (const file of ['.zshrc', '.zprofile', '.zshenv', '.bash_profile']) writeFileSync(user.at(file), 'export PATH="$HOME/bin:$HOME/.local/bin:$PATH"\n');
// 只在测试入口选择 default，避免接回时要求确认完全访问。Orca 自己的工具授权策略另行验证。
const escapedProgram = "'" + user.env.ISLET_TEST_CLAUDE.replaceAll("'", "'\\''") + "'";
const wrapper = `#!/bin/bash
args=()
for arg in "$@"; do [[ $arg == --dangerously-skip-permissions ]] || args+=("$arg"); done
set -- "\${args[@]}"
export HOME='${user.dir}' ISLET_TEST_API=http://api.islet.invalid ISLET_TEST_CLAUDE=${escapedProgram}
if [ -e '${enabled}' ]; then exec '${LAUNCHER}' "$@" --permission-mode default; fi
export ANTHROPIC_BASE_URL=http://127.0.0.1:${proxy.port} ANTHROPIC_API_KEY=sk-test CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
exec ${escapedProgram} "$@" --permission-mode default
`;
for (const dir of ['bin', '.local/bin']) {
  mkdirSync(user.at(dir), { recursive: true });
  writeFileSync(user.at(dir, 'claude'), wrapper, { mode: 0o700 });
}
function call(...command) {
  let output;
  try { output = execFileSync(cli, [...command, '--json'], { ...args, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000, encoding: 'utf8' }); }
  catch (error) { output = error.stdout || '{}'; }
  const reply = JSON.parse(output);
  if (!reply.ok) throw new Error(`${command.slice(0, 2).join(' ')} ${reply.error?.code ?? '请求失败'}`);
  return reply.result;
}
async function until(check, why, attempts = 80) {
  for (let i = 0; i < attempts; i++) { if (await check()) return; await pause(150); }
  throw new Error(`等不到${why}`);
}
async function serve(test) {
  const child = spawn(cli, ['serve', '--project-root', cwd, '--bind', '127.0.0.1', '--no-pairing', '--refuse-public', '--json'], {
    ...args, stdio: ['ignore', 'pipe', 'ignore'], detached: true,
  });
  const ended = new Promise(done => child.once('exit', done));
  let ready = false;
  child.stdout.on('data', chunk => { if (chunk.toString().includes('orca_server_ready')) ready = true; });
  try {
    await until(() => {
      if (child.exitCode !== null || child.signalCode) throw Error(`独立 Orca 提前结束 ${child.exitCode ?? child.signalCode}`);
      return ready;
    }, '独立 Orca 服务', 300);
    // 确认 CLI 指向本次进程组，绝不向日常实例发送命令。
    const { app } = call('status');
    const group = execFileSync('/bin/ps', ['-p', String(app.pid), '-o', 'pgid='], { encoding: 'utf8' }).trim();
    assert.equal(group, String(child.pid));
    await test();
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGINT');
    const timer = setTimeout(() => child.kill('SIGTERM'), 4500);
    await ended; clearTimeout(timer);
  }
}
async function say(id, text, count) {
  const handle = 'orca_session_id:' + id;
  call('agent', 'send', handle, text);
  await until(() => proxy.requests.some(r => r.text.includes(text)), '本机接口收到消息');
  await until(() => call('agent', 'read', handle).entries.filter(e => e.role === 'assistant' && e.text?.includes('FAKE_REPLY')).length >= count, 'Orca 收到模拟回复');
}
const sessions = async () => (await user.ask({ op: 'sessions' })).sessions;
function startChat() {
  const started = call('agent', 'launch', '--worktree', 'path:' + cwd, '--agent', 'claude', '--surface', 'chat');
  assert.equal(started.outcome.kind, 'structured');
  return started.outcome.sessionId;
}
try {
  let id;
  await serve(async () => {
    call('repo', 'add', '--path', cwd);
    id = startChat();
    await say(id, 'MARK_ORCA_ORIGINAL', 1);
    assert.equal((await sessions()).length, 0);
    console.log('通过 原版 Claude 在临时 Orca 聊天中收到回复');
  });
  writeFileSync(enabled, '');
  await serve(async () => {
    assert.ok(JSON.stringify(call('repo', 'list')).includes(cwd), '临时项目保留');
    await say(id, 'MARK_ORCA_RESUMED', 2);
    const last = proxy.requests.findLast(r => r.text.includes('MARK_ORCA_RESUMED'));
    assert.ok(last.url.startsWith('http://api.islet.invalid') && last.text.includes('MARK_ORCA_ORIGINAL'), '新请求经过 Islet 并附带原消息');
    const current = (await sessions()).find(s => s.place.kind === 'orca');
    assert.ok(current?.chat, 'Orca 的会话已登记');
    console.log('通过 无 Islet 窗口时在 Orca 重开旧聊天，指定端口收到两轮内容');
    const fresh = startChat();
    await say(fresh, 'MARK_ORCA_FRESH', 1);
    const initial = (await sessions()).find(s => s.place.kind === 'orca' && s.chat !== current.chat);
    assert.ok(initial?.chat);
    await say(fresh, 'RUN:touch approval.islet:END', 2);
    assert.ok(existsSync(user.at('project/approval.islet')));
    const another = (await sessions()).find(s => s.place.kind === 'orca' && s.chat !== current.chat);
    assert.equal(another?.chat, initial.chat, '发送第二轮保留聊天编号');
    console.log('Orca 第二轮发送后', initial.session === another.session ? '沿用启动记录' : '更换了启动记录', '，聊天编号不变');
    console.log('通过 Orca 新建会话，临时项目内的 touch 由运行时放行，未验证交互审批');
    const w = await openWindow({ shared, page: `chrome://islet/claude/${current.chat}` });
    try {
      const run = fn => w.run('islet/claude/', fn);
      await w.until(() => run(() => document.body.innerText.includes('这个会话正在 Orca 里使用')), 'Orca 占用提示');
      if (process.argv[2]) { mkdirSync(process.argv[2], { recursive: true }); await w.shot(join(process.argv[2], 'orca-live.png')); }
      await w.until(() => run(() => {
        const take = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '在这里接着用' && !b.disabled);
        take?.click(); return !!take;
      }), '本次隔离检查完成，可以接回');
      await w.until(async () => {
        const same = (await sessions()).filter(s => s.chat === current.chat);
        return same.length === 1 && same[0].place.kind === 'islet' && same[0].session !== current.session;
      }, '原会话断开并由 Islet 独占');
      await w.until(() => run(() => {
        const lines = window.isletTerminal?.buffer.active;
        const text = Array.from({ length: lines?.length ?? 0 }, (_, i) => lines.getLine(i).translateToString(true)).join('').replace(/\s+/g, '');
        return text.includes('MARK_ORCA_ORIGINAL') && text.includes('MARK_ORCA_RESUMED') && text.split('FAKE_REPLY').length >= 3;
      }), '两轮历史和回复', 12_000);
      await w.say('islet/claude/', 'MARK_ISLET_TAKEN');
      await w.until(() => proxy.requests.some(r => ['MARK_ORCA_ORIGINAL', 'MARK_ORCA_RESUMED', 'MARK_ISLET_TAKEN'].every(t => r.text.includes(t))), '接回后带着历史发送');
      // Orca 在发送下一轮时可能更换进程，按聊天编号和消息历史判断能否继续。
      await say(fresh, 'MARK_ORCA_STILL_ACTIVE', 3);
      const sent = proxy.requests.findLast(r => r.text.includes('MARK_ORCA_STILL_ACTIVE'));
      assert.ok(sent.text.includes('MARK_ORCA_FRESH') && !sent.text.includes('MARK_ISLET_TAKEN'));
      assert.ok((await sessions()).some(s => s.chat === another.chat && s.place.kind === 'orca'), '另一个聊天仍由 Orca 使用');
      console.log('通过 另一聊天在 Orca 保留编号并带着自己的历史继续，未混入已接回聊天的消息');
      console.log('通过 真实 Orca 运行时交还同一聊天，Islet 收到两轮历史并继续发送');
    } catch (error) {
      if (process.argv[2]) await w.shot(join(process.argv[2], 'take-error.png')).catch(() => {});
      throw error;
    } finally { await w.close(); }
  });
} finally { service.kill(); user.remove(); proxy.close(); }
