// 正常启动的进程必须真的退出。跨两次启动共用临时后台和假账号，Orca 只模拟启动标识。
// 运行：node tests/browser/quit.mjs [接回前的截图文件]
import assert from 'node:assert/strict';
import { daemon, LAUNCHER } from '../fake.mjs';
import { sample } from '../sample.mjs';
import { terminal } from '../terminal.mjs';
import { openWindow } from './window.mjs';

const shared = await sample(), { user, chats } = shared;
const service = await daemon(user, shared.env);
const sessions = async () => (await user.ask({ op: 'sessions' })).sessions;
const outside = (chat, env = {}) => terminal([LAUNCHER, '--resume', chat], {
  cwd: user.at('MyProject/shop-web'), env: { ...user.env, ...env },
});
const term = outside(chats.vite), orca = outside(chats.cart, { ORCA_AGENT_SESSION_ID: 'test-owner' });

async function quit(w, label) {
  w.key('CmdOrCtrl+Q');
  await w.until(() => w.run('islet/panel', () => document.body.innerText.includes('还有 1 个 Claude 会话在运行')).catch(() => false), '只询问 Islet 的一个会话');
  const began = Date.now();
  // 确认时弹窗会销毁，不能用调试连接是否还在判断退出是否成功。
  const clicked = w.run('islet/panel', label => {
    const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === label);
    if (!button || button.disabled) throw new Error(`不能点击 ${label}`);
    button.click();
  }, label);
  await Promise.race([clicked, w.ended]);
  await w.until(() => w.child.exitCode !== null || w.child.signalCode !== null, label);
  assert.equal(await w.ended, 0, label);
  console.log('通过', label, Date.now() - began, 'ms');
}

try {
  const open = () => openWindow({ normal: true, shared });
  const resume = async w => {
    // 网页模式只显示两个，刚打开的两个外部会话也会排在前面。
    await w.until(() => w.run('newtab', () => document.querySelectorAll('.islet-recent button').length === 2), '最近两条聊天');
    await w.run('newtab', () => document.querySelector('.nfc-file-workspace-segment button:last-child').click());
    await w.until(() => w.run('newtab', () => {
      const found = [...document.querySelectorAll('.islet-active-card,.islet-recent button')].find(item => item.innerText.includes('修复文章列表分页'));
      found?.click();
      return Boolean(found);
    }), '最近的会话');
    await w.until(() => w.run('islet/claude/', () => Boolean(document.querySelector('[data-phase=live]'))).catch(() => false), '接回会话');
  };
  const w = await open();
  let before;
  try {
    await resume(w);
    await w.say('islet/claude/', 'RUN:touch done:END');
    const state = user.watch();
    try {
      const ready = await state.until(({ sessions }) =>
        sessions.some(s => s.chat === chats.page && s.activity === 'waiting') &&
        sessions.some(s => s.chat === chats.vite && s.place.kind === 'terminal') &&
        sessions.some(s => s.chat === chats.cart && s.place.kind === 'orca'), '三个会话各在一处');
      before = ready.sessions;
    } finally { state.close(); }
    await quit(w, '后台继续并退出');
  } finally { await w.close(); }

  const again = await open();
  try {
    await resume(again);
    await again.until(() => again.run('islet/claude/', () => document.querySelector('[data-phase=live]') &&
      document.querySelector('link[rel=icon]').href.includes('circle')).catch(() => false), '重新打开后还在等确认');
    const active = before.find(s => s.chat === chats.page);
    assert.ok((await sessions()).some(s => s.session === active.session && s.chat === active.chat));
    console.log('通过 重开后从最近会话接回同一进程');
    await quit(again, '结束会话并退出');
  } finally { await again.close(); }
  const remaining = await sessions();
  assert.equal(remaining.length, 2);
  for (const session of before.filter(s => s.place.kind !== 'islet')) {
    assert.ok(remaining.some(s => s.session === session.session && s.chat === session.chat));
  }
  for (const [screen, text] of [[term, '终端退出后还能聊'], [orca, '模拟端退出后还能聊']]) {
    await screen.type(text);
    await screen.until(() => screen.text().includes('FAKE_REPLY'), '外部会话仍能收到回复');
  }
  console.log('通过 终端和模拟 Orca 会话不受影响');

  const takeover = await openWindow({ shared, page: `chrome://islet/claude/${chats.cart}` });
  try {
    const run = fn => takeover.run('islet/claude/', fn);
    await takeover.until(() => run(() => document.body.innerText.includes('这个会话正在 Orca 里使用')), '模拟 Orca 使用中');
    if (process.argv[2]) await takeover.shot(process.argv[2]);
    await run(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '在这里接着用').click());
    await takeover.until(async () => (await sessions()).some(s => s.chat === chats.cart && s.place.kind === 'islet'), 'Islet 接回会话');
    await orca.until(() => orca.text().includes('正在转到 Islet'), '原进程退出提示');
    await takeover.until(() => run(() => {
      const lines = window.isletTerminal?.buffer.active;
      const text = Array.from({ length: lines?.length ?? 0 }, (_, i) => lines.getLine(i).translateToString(true)).join('').replace(/\s+/g, '');
      return text.includes('小数精度问题') && text.includes('模拟端退出后还能聊') && text.includes('FAKE_REPLY');
    }), '接回前后的历史消息');
    console.log('通过 模拟 Orca 交还会话后历史消息完整');
  } finally { await takeover.close(); }
} finally {
  term.kill(); orca.kill(); service.kill(); user.remove(); shared.proxy.close();
}
