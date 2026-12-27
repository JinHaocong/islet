// 登录：真实的 Claude 给出官方登录页，并在本机等结果；其余步骤用假的登录程序，不碰真实账号。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import test from 'node:test';
import { LAUNCHER, daemon, home, upstream } from './fake.mjs';
import { pause, terminal } from './terminal.mjs';

/** 假的登录程序：像 Claude 一样通过 `BROWSER` 打开网页，等到 `allow` 或 `deny` 文件出现。 */
const FAKE_LOGIN = `#!/bin/sh
echo $$ > "$HOME/login.pid"
"$BROWSER" "https://claude.invalid/login" || exit 1
while [ ! -e "$HOME/allow" ] && [ ! -e "$HOME/deny" ]; do sleep 0.05; done
[ -e "$HOME/deny" ] && exit 1
echo '{"hasCompletedOnboarding":true,"oauthAccount":{"accountUuid":"x"}}' > "$CLAUDE_CONFIG_DIR/.claude.json"
`;
const scene = (name, body, { fake = true, opens = true } = {}) => test(name, { concurrency: true, timeout: 40_000 }, async () => {
  const proxy = await upstream(), user = home({ proxy: { kind: 'http', port: proxy.port } });
  writeFileSync(user.at('.claude/settings.json'), '{}');
  const script = (file, text) => { writeFileSync(user.at(file), text); chmodSync(user.at(file), 0o755); return user.at(file); };
  const env = { ...user.env, ISLET_TEST_OPEN: script('bin/open', `#!/bin/sh\necho "$@" >> ${user.at('opened')}\nexit ${opens ? 0 : 1}\n`) };
  // 不设假接口时，启动器才会真的检查有没有登录。
  delete env.ISLET_TEST_API;
  if (fake) env.ISLET_TEST_LOGIN = script('bin/login', FAKE_LOGIN);
  Object.assign(user.env, env); delete user.env.ISLET_TEST_API;
  const service = await daemon(user);
  const opened = () => existsSync(user.at('opened')) ? readFileSync(user.at('opened'), 'utf8').trim().split('\n') : [];
  try { await body({ user, opened, service }); } finally { user.remove(); proxy.close(); }
});
const LOGIN = '-b app.islet.browser https://claude.invalid/login';
const NOT_SIGNED_IN = '还没有登录 Claude，Claude 没有启动。';
const inShell = user => terminal(['/bin/zsh', '-f', '-c', `"${LAUNCHER}" --version >/dev/null; "${LAUNCHER}"; echo "NEXT_PROMPT $?"`], { cwd: user.at('project'), env: user.env });

scene('官方登录页由 Claude 给出，结果只回到本机', async ({ user, opened }) => {
  const outer = readFileSync(user.at('.claude.json'), 'utf8');
  const page = new URL(await new Promise((done, fail) => {
    const stop = user.signIn(reply => { stop(); reply.type === 'signInPage' ? done(reply.url) : fail(new Error(JSON.stringify(reply))); });
  }));
  assert.equal(page.protocol, 'https:');
  assert.match(page.hostname, /(^|\.)(claude\.com|claude\.ai|anthropic\.com)$/);
  const back = new URL(page.searchParams.get('redirect_uri'));
  assert.equal(back.hostname, 'localhost');
  await new Promise((done, fail) => connect(Number(back.port), 'localhost', function () { this.destroy(); done(); }).on('error', fail));
  assert.deepEqual(opened(), [], '由界面打开，后台不再打开一次');
  assert.equal(readFileSync(user.at('.claude.json'), 'utf8'), outer, '不改 Mac 上原来的登录');
}, { fake: false });

scene('在终端里：打开登录页，登录后自动继续', async ({ user, opened }) => {
  const screen = inShell(user);
  try {
    await screen.until(() => screen.text().includes('这里会自动继续'), '登录提示');
    assert.match(screen.text(), /还没有登录 Claude，已在 Islet 中打开登录页。\s+登录完成后，这里会自动继续。/);
    assert.deepEqual(opened(), [LOGIN], '指明用 Islet 打开，不用默认浏览器');
    writeFileSync(user.at('allow'), '');
    await screen.until(() => screen.text().includes('Trust') || screen.text().includes('信任'), '进入 Claude');
    assert.match(screen.text(), /登录完成。/);
    assert.ok(!screen.text().includes('NEXT_PROMPT'));
  } finally { screen.kill(); }
});

scene('登录没有完成、取消、打不开 Islet 时都回到命令行', async ({ user, opened }) => {
  const first = inShell(user);
  try {
    await first.until(() => first.text().includes('这里会自动继续'), '登录提示');
    first.press('\x03');
    await first.until(() => first.text().includes('NEXT_PROMPT 130') || first.text().includes('^C'), '取消');
  } finally { first.kill(); }
  // 登录页还开着，再次运行时接着用同一次登录。
  const second = inShell(user);
  try {
    await second.until(() => second.text().includes('这里会自动继续'), '登录提示');
    assert.deepEqual(opened(), [LOGIN, LOGIN]);
    writeFileSync(user.at('deny'), '');
    await second.until(() => second.text().includes('NEXT_PROMPT'), '回到命令行');
    assert.match(second.text(), new RegExp(`${NOT_SIGNED_IN}\\s+NEXT_PROMPT 1`));
  } finally { second.kill(); }
});

scene('打不开 Islet 时说明', async ({ user }) => {
  const screen = inShell(user);
  try {
    await screen.until(() => screen.text().includes('NEXT_PROMPT'), '回到命令行');
    assert.match(screen.text(), new RegExp(`${NOT_SIGNED_IN}\\s+没能打开 Islet，请先打开它，再重新运行。\\s+NEXT_PROMPT 1`));
    assert.ok(!screen.text().includes('已在 Islet 中打开'));
  } finally { screen.kill(); }
}, { opens: false });

scene('用 -p 或在脚本里时不等待', async ({ user, opened }) => {
  for (const args of [['-p', 'hi'], []]) {
    const result = await user.run(args);
    assert.deepEqual([result.code, result.out, result.err], [1, '', `${NOT_SIGNED_IN}\n请先在 Islet 里登录，再重新运行。\n`]);
  }
  assert.deepEqual(opened(), []);
});

scene('界面里登录：几处一起等，完成后状态更新', async ({ user }) => {
  const state = user.watch(), replies = [[], []];
  const stops = replies.map(list => user.signIn(reply => list.push(reply)));
  try {
    for (let i = 0; i < 100 && !replies.every(list => list.length); i++) await pause(50);
    assert.deepEqual(replies, [[{ type: 'signInPage', url: 'https://claude.invalid/login' }], [{ type: 'signInPage', url: 'https://claude.invalid/login' }]]);
    writeFileSync(user.at('allow'), '');
    await state.until(item => item.signedIn, '已登录');
    for (let i = 0; i < 100 && !replies.every(list => list.length === 2); i++) await pause(20);
    assert.deepEqual(replies.map(list => list[1]), [{ type: 'done' }, { type: 'done' }]);
  } finally { for (const stop of stops) stop(); state.close(); }
});

scene('后台重启后，不留下正在等的登录程序', async ({ user, service }) => {
  await new Promise(done => { const stop = user.signIn(() => { stop(); done(); }); });
  // 只跟踪本次假登录的原进程，避免把还没 exec 的临时子进程也算成一次登录。
  const [pid] = JSON.parse(readFileSync(user.at('.islet/run/sign-in.json'), 'utf8'));
  assert.equal(String(pid), readFileSync(user.at('login.pid'), 'utf8').trim());
  const running = () => {
    try { process.kill(pid, 0); return true; }
    catch (error) { if (error.code === 'ESRCH') return false; throw error; }
  };
  assert.ok(running());
  const stopped = once(service, 'exit');
  service.kill('SIGKILL');
  await stopped;
  assert.ok(running(), '后台意外退出时还在');
  const next = await daemon(user);
  for (let i = 0; i < 160 && running(); i++) await pause(25);
  assert.equal(next.exitCode, null);
  assert.ok(!running(), '重启后回收原登录进程');
  assert.ok(!existsSync(user.at('.islet/run/sign-in.json')));
});

scene('界面通道不能假冒会话助手打开网页', async ({ user, opened }) => {
  mkdirSync(user.at('x'));
  for (const url of ['file:///etc/passwd', 'islet://settings', '-R', 'https://a.invalid\n/x']) {
    assert.deepEqual(await user.ask({ op: 'openPage', session: 'x', url }), { type: 'failed', reason: 'forbidden' });
  }
  assert.deepEqual(await user.ask({ op: 'openPage', session: 'x', url: 'https://a.invalid/x?a=1&b=2' }), { type: 'failed', reason: 'forbidden' });
  assert.deepEqual(opened(), []);
});

scene('旧账号记录不能把本次失败的登录变成成功', async ({ user }) => {
  mkdirSync(user.at('.islet/claude'), { recursive: true });
  writeFileSync(user.at('.islet/claude/.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'previous' } }));
  writeFileSync(user.at('deny'), '');
  const result = await new Promise(resolve => {
    const stop = user.signIn(reply => {
      if (reply.type === 'signInPage') return;
      stop(); resolve(reply);
    });
  });
  assert.equal(result.type, 'failed');
});
