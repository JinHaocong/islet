// 只用临时资料和本机假接口。模拟钥匙串和测试开关一起启用，Chromium 消息中心接收低优先级通知，不弹到桌面。
// 点击由 Chromium 的真实通知委托处理，整个测试不审批任何命令。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { sample } from '../sample.mjs';
import { launch, pause } from './chromium.mjs';

async function until(check, title) {
  for (let i = 0; i < 160; i++) { if (await check()) return; await pause(100); }
  throw new Error('等不到' + title);
}
const made = await sample(), { user, chats } = made;
const preferences = user.at('.islet/reminders.json');
let app;
try {
  app = await launch({ user, service: made.env, args: ['--islet-test-reminders'] });
  const inbox = await app.open('chrome://islet/newtab?test-reminders', true);
  await until(() => inbox.run(() => typeof window.isletTestReminder === 'function'), '通知测试入口');
  const message = (click = false) => inbox.run(click => window.isletTestReminder(click), click);
  assert.equal((await message()).count, 0);
  for (const [chat, text, folder, muted] of [[chats.vite, '构建通过', 'shop-web', false], [chats.page, '从 0 开始计算', 'my-blog', true]]) {
    const tab = await app.open('chrome://islet/claude/' + chat, true);
    await until(() => tab.run(() => Boolean(document.querySelector('[data-phase=live] .xterm-helper-textarea'))), '会话打开');
    const terminal = user.attach(chat), watch = user.watch();
    try {
      await terminal.until(text);
      if (muted) {
        await tab.run(() => document.querySelector('.islet-bell').click());
        await until(() => tab.run(() => Boolean(document.querySelector('.islet-reminders'))), '提醒菜单');
        await tab.run(() => document.querySelector('.islet-reminders [role=radio]:last-child').click());
        await until(() => existsSync(preferences) && JSON.parse(readFileSync(preferences, 'utf8'))[chat] === 'mute', '保存偏好');
      }
      await app.send('Target.activateTarget', { targetId: inbox.targetId });
      await until(() => tab.run(() => document.hidden), '会话已在后台');
      terminal.type('RUN:echo REMINDER_PRIVATE > should-not-execute:END');
      await pause(300); terminal.type('\r');
      await watch.until(s => s.sessions.some(session => session.chat === chat && session.activity === 'waiting'), '待确认');
      if (!muted) {
        await until(async () => (await message()).count === 1, '收到提醒');
        await user.ask({ op: 'changeConfig', patch: { theme: 'dark' } });
        await pause(900);
        assert.deepEqual(await message(true), { count: 1, title: 'Claude 正在等你确认', body: '点按返回会话' });
        await until(() => tab.run(() => !document.hidden), '点击返回原会话');
        assert.equal(watch.all.at(-1).sessions.find(s => s.chat === chat)?.activity, 'waiting');
      } else {
        await pause(1200);
        assert.deepEqual(await message(), { count: 1, title: '', body: '' });
      }
      assert.equal(existsSync(user.at('MyProject', folder, 'should-not-execute')), false);
      console.log(muted ? '通过 静音偏好已保存且无后台通知' : '通过 匿名提醒只发一次，点击返回原会话，未自动确认');
    } finally { terminal.close(); watch.close(); }
    await user.ask({ op: 'endChat', chat });
  }
  const tab = await app.open('chrome://islet/claude/' + chats.dark, true);
  await until(() => tab.run(() => !!document.querySelector('[data-phase=live] .xterm-helper-textarea')), '打开完成提醒会话');
  const terminal = user.attach(chats.dark);
  try {
    await terminal.until('跟随系统切换');
    await tab.run(() => document.querySelector('.islet-bell').click());
    await until(() => tab.run(() => !!document.querySelector('.islet-reminders')), '显示提醒设置');
    await tab.run(() => document.querySelector('.islet-reminders [role=radio]:nth-child(2)').click());
    await until(() => JSON.parse(readFileSync(preferences, 'utf8'))[chats.dark] === 'all', '开启完成提醒');
    await app.send('Target.activateTarget', { targetId: inbox.targetId });
    await until(() => tab.run(() => document.hidden), '把会话放在后台');
    terminal.type('请检查深色模式');
    await pause(300); terminal.type('\r');
    await terminal.until('FAKE_REPLY');
    await until(async () => (await message()).count === 2, '任务完成提醒');
    assert.deepEqual(await message(true), { count: 2, title: 'Claude 已完成本轮任务', body: '点按返回会话' });
    await until(() => tab.run(() => !document.hidden), '完成后返回会话');
    console.log('通过 选择完成时也提醒后，任务结束收到一次匿名通知');
  } finally { terminal.close(); }
  await user.ask({ op: 'endChat', chat: chats.dark });
  // 模拟启动时发现本地端口已关闭。异常退出的会话从未创建标签页，仍应能提醒。
  await user.ask({ op: 'changeConfig', patch: { proxy: { port: 9 } } });
  const started = await user.ask({ op: 'newChat', folder: user.at('MyProject/api-server'), mode: 'default', prompt: '' });
  assert.equal(started.type, 'chatOpened');
  await until(async () => (await message()).count === 3, '后台会话意外退出提醒');
  assert.deepEqual(await message(), { count: 3, title: 'Claude 意外退出', body: '点按返回会话' });
  console.log('通过 未打开标签页的会话异常退出，收到匿名提醒');
} finally {
  try { if (app) await app.close(); else user.remove(); } finally { made.proxy.close(); }
}
