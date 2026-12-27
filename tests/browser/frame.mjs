// 检查浏览器外框：地址栏、浮层、菜单、端口断开、关闭会话的提示、退出询问和首次设置。
// 会在后台打开几个窗口，不抢键盘和鼠标。运行：ORCA_CLI_COMMAND=… node tests/browser/frame.mjs [只运行名字里含这几个字的，用逗号隔开几个] [截图放在哪里]
import { mkdirSync } from 'node:fs';
import { pause } from './chromium.mjs';
import { openWindow } from './window.mjs';

const [only = '', folder] = process.argv.slice(2);
if (folder) mkdirSync(folder, { recursive: true });
const must = (ok, why) => { if (!ok) throw new Error(why); };
/** 地址栏里的文字，没有内容时为空。 */
const address = w => w.tree('地址和搜索栏').match(/地址和搜索栏, Value: ([^\n,]*)/)?.[1] ?? '';
const disabled = (w, name) => new RegExp(`button \\(disabled\\) ${name}`).test(w.tree(name));
const picture = async (w, name) => { if (folder) { await pause(400); await w.shot(`${folder}/${name}.png`); } };
const popup = w => w.windows().find(item => item.width < 500 && item.height < 500);
const clickText = (w, part, text) => w.run(part, text => { const found = [...document.querySelectorAll('button, [role=menuitem]')].find(item => item.textContent.includes(text)); if (!found) throw new Error('没有 ' + text); found.click(); }, text);

const tests = {
  '地址栏跟着页面变': [{ page: 'chrome://newtab' }, async w => {
    must(address(w) === '' && disabled(w, '重新加载'), '新标签页');
    await picture(w, 'newtab');
    await clickText(w, 'newtab', 'Claude'); await clickText(w, 'newtab/claude', '升级构建工具');
    await w.until(() => address(w) === 'islet://claude/shop-web', '聊天的地址');
    await w.run('islet/claude/', () => history.back()); await w.until(() => address(w) === '', '后退');
  }],
  '首次设置': [{ page: 'chrome://newtab', demo: { fresh: true } }, async w => {
    await w.until(() => address(w) === 'islet://welcome', '首次设置的地址');
    const tree = w.tree(''); must(!/当前环境|button 菜单|扩展程序/.test(tree), '不该有右边的按钮'); must(disabled(w, '首页') && disabled(w, '重新加载'), '首页和重新加载应该不可用');
    const step = async (name, text) => {
      await w.until(() => w.run('welcome', text => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === text && !b.disabled), text), name);
      await picture(w, name);
      await clickText(w, 'welcome', text);
    };
    await w.user.ask({ op: 'changeConfig', patch: { proxy: { port: 9 } } });
    await w.until(() => w.run('welcome', () => document.body.innerText.includes('连不上这个端口')), '断开后停留在首次设置');
    await picture(w, 'setup-port-error');
    await w.user.ask({ op: 'changeConfig', patch: { proxy: { port: w.proxy.port } } });
    await step('setup-port', '下一步');
    await w.until(() => w.run('welcome', () => !!document.querySelector('select[aria-label=时区]')), '选择时区');
    await step('setup-locale', '下一步');
    await step('setup-login', '先跳过');
    await step('setup-check', '开始使用');
    await w.until(() => w.run('newtab', () => !!document.querySelector('.islet-ask')).catch(() => false), '跳过登录后可以浏览');
  }],
  '环境浮层和主菜单': [{}, async w => {
    await w.press('当前环境'); await w.until(() => popup(w), '环境浮层'); await picture(w, 'env');
    await w.press('当前环境'); await w.until(() => !popup(w), '再点一次关上');
    await w.press('菜单'); await w.until(() => popup(w), '主菜单'); await picture(w, 'menu');
    await clickText(w, 'islet/panel', '设置'); await w.until(() => address(w) === 'islet://settings/network', '打开设置'); must(!popup(w), '菜单没有关上');
  }],
  '主菜单打开内置页面': [{}, async w => {
    for (const [title, host] of [['历史记录', 'history'], ['下载', 'downloads'], ['书签', 'bookmarks'], ['扩展程序', 'extensions']]) {
      await w.press('菜单'); await w.until(() => popup(w), '主菜单');
      await clickText(w, 'islet/panel', title);
      await w.until(async () => (await w.send('Target.getTargets')).targetInfos.some(t => t.url.startsWith(`chrome://${host}/`)), title);
      await w.until(() => !popup(w), '菜单关闭');
    }
  }],
  '端口断开': [{}, async w => {
    w.proxy.close();
    await w.send('Target.createTarget', { url: 'https://whoami.example/' }); await w.until(() => /端口断开/.test(w.tree('端口')), '环境按钮变成断开', 15_000);
    await w.until(() => /连不上/.test(w.tree('连不上')), '断开页'); await picture(w, 'offline');
    await clickText(w, 'whoami.example', '重试'); await pause(800); must(/连不上/.test(w.tree('连不上')), '重试后应该还在这一页');
    await clickText(w, 'whoami.example', '修改端口'); await w.until(() => address(w) === 'islet://settings/network', '打开端口设置');
    await w.until(() => w.run('islet/settings/network', () => {
      const field = document.querySelector('.islet-port input');
      return field && field === document.activeElement && field.selectionStart === 0 && field.selectionEnd === field.value.length && !location.search;
    }).catch(() => false), '直接选中端口');
    await picture(w, 'offline-port');
  }],
  '关闭会话后的提示': [{ page: made => 'chrome://islet/claude/' + made.chats.page, demo: { config: { onClose: 'keep' } } }, async w => {
    await w.send('Target.createTarget', { url: 'chrome://islet/settings', background: true });
    await w.say('islet/claude/', 'RUN:touch done:END'); await w.until(() => w.run('islet/claude/', () => document.querySelector('link[rel=icon]').href.includes('circle')), '等你确认', 10_000); await picture(w, 'waiting');
    w.key('CmdOrCtrl+W'); await w.until(() => popup(w), '右下角的提示'); await picture(w, 'notice');
    must(address(w).startsWith('islet://settings'), '会话的标签页没有关上');
  }],
  '关闭会话的询问': [{ page: made => 'chrome://islet/claude/' + made.chats.page }, async w => {
    const question = () => w.run('islet/claude/', () => document.body.innerText.includes('这个会话还没有结束'));
    await w.say('islet/claude/', 'RUN:touch done:END'); await w.until(() => w.run('islet/claude/', () => document.querySelector('link[rel=icon]').href.includes('circle')), '等你确认', 10_000);
    w.key('CmdOrCtrl+W'); await w.until(question, '询问'); await picture(w, 'close'); must(w.windows().length === 1, '标签页不该先关上');
  }],
  '快捷键': [{}, async w => {
    // 窗口先于初始状态出现，等待工具栏和新标签都就绪后，再发送一次快捷键。
    await w.until(async () => w.tree('当前环境').includes('当前环境') && await w.run('newtab', () =>
      document.visibilityState === 'visible' && !!document.querySelector('.islet-start')).catch(() => false), '新标签和原生工具栏可用');
    must(w.key('CmdOrCtrl+,').ok, '未能发送打开设置的快捷键');
    await w.until(() => address(w).startsWith('islet://settings'), '⌘, 打开设置');
    w.key('CmdOrCtrl+Shift+C'); await w.until(() => w.run('newtab/claude', () => document.visibilityState === 'visible').catch(() => false), '⇧⌘C 新建 Claude 会话');
    w.key('CmdOrCtrl+T'); await w.until(() => (w.tree('新标签页').match(/tab \(.*新标签页/g) ?? []).length >= 2, '⌘T 新建标签页');
    w.key('CmdOrCtrl+Q'); await w.until(() => w.run('islet/panel', () => document.body.innerText.includes('退出 Islet？')), '⌘Q 先询问'); must(w.child.exitCode === null, '⌘Q 不该直接退出');
  }],
  '退出询问': [{ page: made => 'chrome://islet/claude/' + made.chats.page }, async w => {
    await w.press('菜单'); await w.until(() => popup(w), '主菜单'); await clickText(w, 'islet/panel', '退出');
    await w.until(() => w.run('islet/panel', () => document.body.innerText.includes('没有正在运行的会话')), '询问'); await picture(w, 'quit-idle');
    await clickText(w, 'islet/panel', '取消'); await pause(500); must(w.child.exitCode === null, '取消后不该退出');
    await w.say('islet/claude/', 'RUN:touch done:END');
    await w.until(() => w.run('islet/claude/', () => document.body.innerText.includes('等你确认')), '等你确认');
    w.key('CmdOrCtrl+Q');
    await w.until(() => w.run('islet/panel', () => document.body.innerText.includes('后台继续并退出')), '有会话时的选项');
    await picture(w, 'quit');
    await w.run('islet/panel', () => document.querySelector('button[aria-label="关闭确认窗口"]').click());
    await w.until(() => w.windows().length === 1, '询问已关闭');
    must((await w.user.ask({ op: 'sessions' })).sessions.some(s => s.chat === w.chats.page), '取消后应保留会话');
  }],
};

let failed = 0;
const wanted = Object.entries(tests).filter(([name]) => only.split(',').some(part => name.includes(part)));
for (const [name, [options, check]] of wanted) {
  const w = await openWindow({ page: 'chrome://islet/newtab', ...options });
  try { await check(w); must(w.child.exitCode === null && w.child.signalCode === null, '应用意外退出 ' + w.child.signalCode); console.log('通过', name); }
  catch (error) { failed++; console.log('未通过', name, error.message); await picture(w, '失败-' + name).catch(() => {}); }
  await w.close();
}
console.log(`通过 ${wanted.length - failed}/${wanted.length}`);
process.exit(failed ? 1 : 0);
