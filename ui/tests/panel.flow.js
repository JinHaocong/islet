// 从工具栏弹出的内容：环境浮层、主菜单和退出询问。窗口本身在 tests/browser/frame.mjs 里检查。运行：scripts/test-ui.sh panel
const open = async name => { await visit('newtab'); await page.goto(BASE + 'panel'); await until(() => page.evaluate(() => Boolean(window.isletBrowser)), '页面'); await page.evaluate(name => window.isletBrowser.showPanel(name), name); };
const did = () => page.evaluate(() => window.isletBrowser.did.filter(item => !/^\d/.test(item)));
const size = () => page.evaluate(() => window.isletBrowser.did.findLast(item => /^\d/.test(item)));
/** 记下要打开的页面，不真的打开。 */
const pages = () => page.evaluate(() => { window.opened = []; window.isletBrowser.showPage = page => { window.opened.push(page); return Promise.resolve(true); }; });
const rows = () => page.evaluate(() => [...document.querySelectorAll('.islet-env-row')].map(row => row.innerText.replace(/\s+/g, ' ').trim()));

const tests = {
  '环境浮层：内容与设置一致，每一行都能点进设置': async () => {
    await open('environment'); await see('当前环境'); await see('隔离检查通过'); await pages();
    const shown = await rows(), time = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' }).format(Date.now());
    must(shown[0] === `网络 ${PROXY} · 端口有监听，代理未测试`, shown[0]); must(shown[1].startsWith('时区 洛杉矶 ') && /\d\d:\d\d$/.test(shown[1]), shown[1] + ' 现在是 ' + time);
    must(shown[2] === '语言 英语（美国）' && shown[3] === '设备信息 部分隐藏' && shown[4] === 'Claude 已登录，单独保存', shown.join('；'));
    must((await size()).startsWith('310x'), await size());
    for (const name of ['网络', '时区', '语言', '设备信息', 'Claude']) await page.evaluate(name => [...document.querySelectorAll('.islet-env-row')].find(row => row.innerText.startsWith(name)).click(), name);
    await click('.islet-popover button', '设置');
    await click('.islet-popover button', '重新检查');
    must(String(await page.evaluate(() => window.opened)) === 'settings/network?focus=port,settings/locale?focus=timezone,settings/locale?focus=language,settings/isolation,settings/claude,settings/network,settings/isolation/recheck', String(await page.evaluate(() => window.opened)));
    await patch({ hide: { gpu: false }, language: 'ja-JP', timezone: 'Asia/Tokyo' }); await see('部分隐藏'); await see('日语'); await see('东京');
    await page.keyboard.press('Escape'); must(String(await did()) === 'close', String(await did()));
  },
  '主菜单：命令、方向键和快捷键': async () => {
    await open('menu'); await see('新建 Claude 会话'); await pages(); must((await size()).startsWith('236x'), await size());
    const items = await page.evaluate(() => [...document.querySelectorAll('[role=menuitem]')].map(item => item.innerText.replace(/\s+/g, ' ').trim()));
    must(items.join() === '新建标签页 ⌘T,新建 Claude 会话 ⇧⌘C,历史记录 ⌘Y,下载,书签,扩展程序,设置 ⌘,,退出 Islet ⌘Q', items.join());
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
    for (const name of ['历史记录', '下载', '书签', '扩展程序', '设置']) await page.evaluate(name => [...document.querySelectorAll('[role=menuitem]')].find(item => item.innerText.startsWith(name)).click(), name);
    must(String(await did()) === 'newClaude,askToQuit,history,downloads,bookmarks,extensions', String(await did())); must(String(await page.evaluate(() => window.opened)) === 'settings/network', '设置');
  },
  '退出：没有会话时只问一句，取消后关上': async () => {
    await open('quit'); await see('退出 Islet？'); await see('没有正在运行的会话。Orca 和终端里的会话不受影响。');
    await click('.islet-dialog button', '取消'); await until(async () => String(await did()) === 'close', '关上');
    await open('quit'); await click('.islet-dialog button', '退出'); must(String(await did()) === 'quit', String(await did()));
  },
  '退出：有会话时可以留在后台，也可以结束': async () => {
    await visit('newtab/claude'); await see('最近的会话'); await page.fill("textarea[aria-label='要做的事']", 'RUN:sleep 40:END'); await page.keyboard.press('Enter');
    await until(async () => (await place()).startsWith('claude/'), '打开会话'); await state('运行中');
    await open('quit'); await see('还有 1 个 Claude 会话在运行。'); await click('.islet-dialog button', '后台继续并退出'); must(String(await did()) === 'quit', String(await did()));
    await open('quit'); await click('.islet-dialog button', '结束会话并退出'); await until(async () => String(await did()) === 'quit', '退出');
    await open('quit'); await see('没有正在运行的会话');
  },
  '端口断开时改为重试': async () => {
    await patch({ proxy: { port: 9 } }); await open('environment'); await see('端口断开，已停止上网'); await gone('重新检查');
    await click('.islet-popover button', '重试连接'); await pause(500); await see('端口断开，已停止上网');
    await patch({ proxy: { port: PROXY } }); await see(`${PROXY} · 端口有监听，代理未测试`, 10_000); await see('重新检查');
  },
};
await runAll(tests);
