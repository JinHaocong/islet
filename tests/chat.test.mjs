// Islet 里的会话：新建、画面、状态、刷新后接上、换聊天、结束，以及从别处接回。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { LAUNCHER, daemon, home, upstream } from './fake.mjs';
import { pause, terminal } from './terminal.mjs';

const scene = (name, body, config) => test(name, { concurrency: true, timeout: 40_000 }, async () => {
  const proxy = await upstream({ open: true }), user = home({ proxy: { kind: 'http', port: proxy.port }, ...config });
  writeFileSync(user.at('.claude/settings.json'), '{}');
  writeFileSync(user.at('.zshrc'), 'echo 欢迎; export FROM_ZSHRC=1; ulimit -n 4096\n');
  await daemon(user);
  const state = user.watch(), screens = [];
  const open = chat => { const screen = user.attach(chat); screens.push(screen); return screen; };
  /** 确认框刚出现时 Claude 会忽略按键，所以等它稳定再回答。 */
  const answer = async (screen, chat, key) => { await activity(chat, 'waiting'); await pause(1000); screen.type(key); };
  /** 会话在界面上的状态，不在使用时为 `undefined`。 */
  const activity = (chat, wanted) => state.until(item => item.sessions.find(one => one.chat === chat)?.activity === wanted, `${wanted ?? '结束'}`);
  try { await body({ user, proxy, state, open, activity, answer }); }
  finally { for (const screen of screens) screen.close(); state.close(); user.remove(); proxy.close(); }
});
const start = (user, prompt = '', more = {}) => user.ask({ op: 'newChat', folder: user.at('project'), mode: 'default', prompt, ...more });

scene('新建、等确认、拒绝、允许、刷新后接上、结束', async ({ user, proxy, state, open, activity, answer }) => {
  const out = user.at('project/env.txt');
  const { type, chat } = await start(user, '-第一句 RUN:printenv FROM_ZSHRC SSH_AUTH_SOCK ISLET_PLACE LANG > env.txt; ulimit -n >> env.txt; echo "TZ=$TZ" >> env.txt:END');
  assert.equal(type, 'chatOpened');
  const screen = open(chat);
  screen.resize(100, 32);
  await screen.enter();
  await activity(chat, 'waiting');
  assert.ok(!existsSync(out), '确认之前不执行');
  assert.ok(proxy.requests.some(item => item.text.includes('-第一句')), '第一句话原样送到');

  // 刷新页面：新连接补发同样的画面，状态不变。
  const again = open(chat);
  await again.until('Do you want to proceed?');
  assert.match(again.seenBefore.replace(/\s+/g, ''), /Doyouwanttoproceed\?/, '看过的内容有标记，不会重复答复终端查询');
  assert.equal(screen.seenBefore, '', '第一次打开时没有看过的内容');
  screen.close();
  await answer(again, chat, '\x1b');
  await activity(chat, 'declined');

  again.type('/clear'); await pause(300); again.type('\r');
  const cleared = await state.until(item => item.sessions.length === 1 && item.sessions[0].chat !== chat, '换到新聊天');
  const next = cleared.sessions[0].chat;
  const third = open(next);
  await third.until('❯');
  third.type('RUN:printenv FROM_ZSHRC SSH_AUTH_SOCK ISLET_PLACE LANG > env.txt; ulimit -n >> env.txt; echo "TZ=$TZ" >> env.txt:END'); await pause(300); third.type('\r');
  await answer(third, next, '1');
  await third.until('FAKE_REPLY');
  await activity(next, 'done');
  const lines = readFileSync(out, 'utf8').trim().split('\n');
  assert.equal(lines[0], '1', '与新开的终端一样，读取了 ~/.zshrc');
  assert.deepEqual(lines.slice(-2), ['4096', 'TZ='], '上限沿用终端的，时区不受 Islet 影响');
  assert.ok(!lines.includes('ISLET_PLACE'));

  assert.deepEqual(await user.ask({ op: 'endChat', chat: next }), { type: 'done' });
  await third.until(() => third.ended !== undefined);
  await state.until(item => item.sessions.length === 0, '会话结束');
  assert.deepEqual(await user.ask({ op: 'attach', chat: next }), { type: 'failed', reason: 'not-open' });

  // 接着聊：回到原来的文件夹，沿用权限，历史还在。
  const saved = (await state.until(item => item.chats.some(one => one.chat === next), '出现在聊天记录里')).chats.find(one => one.chat === next);
  assert.deepEqual([realpathSync(saved.cwd), saved.mode], [realpathSync(user.at('project')), 'default']);
  assert.deepEqual(await user.ask({ op: 'openChat', chat: next }), { type: 'done' });
  await open(next).until('FAKE_REPLY');
  assert.deepEqual(await user.ask({ op: 'openChat', chat: next }), { type: 'done' }, '已经开着时不会再开一个');
  assert.equal((await user.ask({ op: 'sessions' })).sessions.length, 1);
});

scene('打不开时说明原因', async ({ user, open }) => {
  assert.deepEqual(await start(user, '', { folder: user.at('没有') }), { type: 'failed', reason: 'folder' });
  assert.ok(!existsSync(user.at('没有')), '不自动新建文件夹');
  assert.deepEqual(await user.ask({ op: 'openChat', chat: 'aaaaaaaa-1111-4111-8111-222222222222' }), { type: 'failed', reason: 'chat' });
  assert.deepEqual(await user.ask({ op: 'openChat', chat: '../../x' }), { type: 'failed', reason: 'chat' });
  // 启动器拒绝时，画面里有原因，随后结束。
  await user.ask({ op: 'changeConfig', patch: { proxy: { port: 9 } } });
  const { chat } = await start(user);
  const screen = open(chat);
  await screen.until(() => screen.ended !== undefined);
  assert.equal(screen.ended, 1);
  assert.match(screen.text(), /端口 9 连不上，Claude 没有启动。/);
});

scene('从终端接回，再从终端打开会被拒绝', async ({ user, open, activity }) => {
  const outside = terminal([LAUNCHER, '--dangerously-skip-permissions'], { cwd: user.at('project'), env: user.env });
  try {
    await outside.enter();
    await outside.type('MARK_CHAT');
    await outside.until(() => outside.text().includes('FAKE_REPLY'), '回复');
    const [{ chat, activity: unknown }] = (await user.ask({ op: 'sessions' })).sessions;
    assert.equal(unknown, undefined, '别处的会话不知道进行到哪里');
    assert.deepEqual(await user.ask({ op: 'take', chat }), { type: 'done' });
    assert.deepEqual(await user.ask({ op: 'openChat', chat }), { type: 'done' });
    const screen = open(chat);
    screen.resize(100, 32);
    await screen.until('MARK_CHAT');
    await activity(chat, 'done');
    const refused = await user.run(['-p', '--resume', chat, 'hi']);
    assert.match(refused.err, /这个会话正在 Islet 里使用，Claude 没有启动。/);
  } finally { outside.kill(); }
});
