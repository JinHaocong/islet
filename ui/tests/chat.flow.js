const { testClaude } = await import(ROOT + '/tests/fake.mjs');
// 真实的 Claude Code 运行在会话页里，接口是假的。运行：scripts/test-ui.sh chat
const open = async chat => { await visit('claude/' + CHATS[chat]); await page.waitForSelector('.islet-claude', { timeout: 6000 }); };
const rail = title => click(`.nfc-file-workspace-rail button[title='${title}']`);
const dot = title => page.evaluate(title => [...document.querySelectorAll('.nfc-file-workspace-rail button')].find(item => item.title === title)?.querySelector('i')?.dataset.state, title);
const icon = () => page.evaluate(() => decodeURIComponent(document.querySelector('link[rel=icon]').href));
const allow = async () => { await state('等你确认'); await pause(1000); await focus(); await page.keyboard.press('1'); };

const tests = {
  '窄窗可以直接从详情切回项目列表，收起分组后能再展开': async () => {
    const resize = width => page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 710, deviceScaleFactor: 1, mobile: false });
    await resize(820);
    try {
      await open('vite'); await show('构建通过');
      await click('button', '会话详情'); await see('设备信息');
      await click('button', '显示会话列表'); await gone('设备信息');
      await click('.islet-library summary', 'my-blog'); await gone('给首页加暗色模式');
      await click('.islet-library summary', 'my-blog'); await see('给首页加暗色模式');
      await show('构建通过');
    } finally { await resize(1280); }
  },
  '纯图片粘贴只向终端发一次 Ctrl+V': async () => {
    await open('vite'); await show('构建通过');
    const result = await page.evaluate(() => {
      const data = new DataTransfer(), canvas = document.createElement('canvas');
      const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), ch => ch.charCodeAt(0));
      data.items.add(new File([bytes], 'fixture.png', { type: 'image/png' }));
      const sent = [], original = WebSocket.prototype.send;
      // 只在这次同步事件内记录输入，不把 Ctrl+V 送给实际进程，避免读取用户剪贴板。
      WebSocket.prototype.send = function (frame) {
        if (this.url.endsWith('/islet-bridge') && frame instanceof Uint8Array) {
          const message = JSON.parse(new TextDecoder().decode(frame.subarray(4)));
          if (message.type === 'type') { sent.push(message.text); return; }
        }
        return original.call(this, frame);
      };
      try {
        const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
        document.querySelector('.xterm-helper-textarea').dispatchEvent(event);
        return { prevented: event.defaultPrevented, sent };
      } finally { WebSocket.prototype.send = original; }
    });
    must(result.prevented && result.sent.length === 1 && result.sent[0] === '\x16', '没有正确转交图片粘贴');
  },
  '接着聊：历史、中文、确认、完成': async () => {
    await open('vite'); await show('构建通过'); await state('已完成');
    must(await page.evaluate(() => document.title) === '升级构建工具', '标签页标题不对');
    await say('你好，RUN:pwd > where.txt; echo $ISLET_PLACE$BROWSER >> where.txt:END');
    await state('等你确认'); must(await dot('升级构建工具') === 'waiting' && (await icon()).includes('#d35421'), '没有橙色圆点');
    must(!existsSync(at('MyProject/shop-web/where.txt')), '确认之前就执行了');
    await allow(); await show('FAKE_REPLY'); await state('已完成'); must(!await dot('升级构建工具'), '完成后还有圆点');
    const [folder, more] = readFileSync(at('MyProject/shop-web/where.txt'), 'utf8').split('\n');
    must(folder.endsWith('/MyProject/shop-web') && more === '', '命令的环境不对：' + more);
  },
  '拒绝后等你回复，斜杠命令、换行': async () => {
    await open('dark'); await show('跟随系统切换'); await see('自动接受编辑');
    await say('RUN:python3 -c 1:END'); await state('等你确认'); await pause(1000); await focus(); await page.keyboard.press('Escape'); await state('等你回复');
    await focus(); await page.cdp('Input.insertText', { text: '第一行' });
    await page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 });
    await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 8 });
    await page.cdp('Input.insertText', { text: '第二行' }); await pause(400);
    must(/第一行\s*\n\s*第二行/.test(await screen()), 'Shift+回车没有换行'); must(await badge() === '等你回复', 'Shift+回车被当成发送');
    await page.keyboard.press('Control+c'); await pause(300);
    await page.cdp('Input.insertText', { text: '/hel' }); await show('/help');
  },
  '切换会话不中断，刷新后画面还在': async () => {
    const file = at('MyProject/shop-web/late.txt');
    await open('cart'); await show('已经修好');
    await say('RUN:python3 -c "import time; time.sleep(4); open(\'late.txt\', \'w\')":END'); await allow(); await state('运行中'); must(await dot('购物车金额算错') === 'running', '列表里没有运行中');
    await rail('补订单接口的测试'); await show('先列一个计划'); must(await place() === 'claude/' + CHATS.test, '地址没变');
    must(!existsSync(file) && await dot('购物车金额算错') === 'running', '切走后停了');
    await until(() => existsSync(file), '命令继续执行'); await until(async () => !await dot('购物车金额算错'), '圆点消失');
    await page.evaluate(() => history.back()); await show('FAKE_REPLY'); await show('已经修好');
    await page.evaluate(() => location.reload()); await pause(300); await show('FAKE_REPLY'); await state('已完成');
  },
  '/clear 换聊天时，地址和标题跟着换': async () => {
    await open('cart'); await show('已经修好'); await say('/clear');
    await until(async () => await place() !== 'claude/' + CHATS.cart, '地址更新'); await see('新会话');
    await say('第二个聊天'); await show('FAKE_REPLY'); await until(() => page.evaluate(() => document.title === '第二个聊天'), '新标题');
    const updated = await place();
    await page.evaluate(() => { window.kept = window.isletTerminal; });
    await patch({ uiLanguage: 'en' }); await page.waitForSelector('html[lang=en]');
    must(await place() === updated && await page.evaluate(() => window.kept === window.isletTerminal), '切换语言重挂终端或恢复旧聊天');
    await patch({ uiLanguage: 'zh' }); await page.waitForSelector('html[lang=zh-CN]');
    await rail('购物车金额算错'); await show('已经修好');
  },
  '结束会话，再重新打开': async () => {
    await open('test'); await show('先列一个计划'); await see('只做计划');
    await say('RUN:sleep 30:END'); await state('运行中');
    await click('button', '结束会话'); await see('会话已结束，聊天记录还在'); await see('聊天记录还在，可以接着聊。'); await state('可以继续');
    await click('button', '重新打开'); await show('先列一个计划'); await gone('可以接着聊'); await state('已完成');
    await say('/exit'); await see('聊天记录还在，可以接着聊。');
    await patch({ uiLanguage: 'en' }); await page.waitForSelector('html[lang=en]');
    must(await page.evaluate(() => !!document.querySelector('[data-phase=ended]')), '换语言自动重启了已结束的会话');
    await patch({ uiLanguage: 'zh' }); await page.waitForSelector('html[lang=zh-CN]');
    rmSync(at('opened'), { force: true }); await click('button', '在访达中显示'); await until(() => existsSync(at('opened')) && readFileSync(at('opened'), 'utf8').includes('-R ' + at('MyProject/api-server')), '访达');
  },
  '在终端里使用时接回': async () => {
    const { terminal } = await import(ROOT + '/tests/terminal.mjs');
    await open('test'); await show('先列一个计划'); await say('/exit'); await see('会话已结束');
    await visit('newtab');
    const outside = terminal([ROOT + '/target/debug/islet-claude', '--resume', CHATS.test, '--permission-mode', 'default'], { cwd: at('MyProject/api-server'), env: { HOME, PATH: process.env.PATH ?? '/usr/bin:/bin', TERM: 'xterm-256color', SHELL: '/bin/zsh', USER: 'tester', ISLET_TEST_API: 'http://api.islet.invalid', ISLET_TEST_CLAUDE: testClaude() } });
    try {
      await outside.until(() => outside.text().includes('先列一个计划'), '终端里打开');
      await open('test'); await see('这个会话正在终端里使用'); await see('接回后显示完整内容。'); await state('终端使用中');
      await patch({ proxy:{ port:9 } }); await see('端口 9 断开');
      must(await disabled('在这里接着用'), '离线时允许结束原会话');
      await patch({ proxy:{ port:PROXY } }); await gone('端口 9 断开');
      await click('button', '在这里接着用'); await see('已接回，终端里的已退出'); await show('先列一个计划'); await state('已完成');
      must(outside.text().includes('正在转到 Islet。'), '终端里没有说明');
    } finally { outside.kill(); }
  },
  '端口断开时会话保留，恢复后继续': async () => {
    const { port } = config().proxy;
    await open('vite'); await show('构建通过');
    const change = value => patch({ proxy: { port: value } });
    await change(9);
    try {
      await see('端口 9 断开，Claude 暂时连不上'); await see('已停止'); await click('button', '重试'); await see('端口 9 连不上，请检查代理软件');
      await say('断开时说的话'); await show('断开时说的话');
      // 没打开的会话不会在断开时启动。
      await rail('修复文章列表分页'); await see('端口 9 断开'); await pause(700); must(await screen() === '' || !(await screen()).includes('Claude Code'), '断开时仍然启动了');
    } finally { await change(port); }
    await gone('断开，Claude 暂时连不上'); await show('从 0 开始计算');
    await rail('升级构建工具'); await show('断开时说的话'); await say('/clear'); await pause(500); await say('恢复后说的话'); await show('FAKE_REPLY');
  },
  '会话详情沿用启动时的时区和语言，设置改变时提示下次生效': async () => {
    await open('vite'); await show('构建通过');
    const details = () => page.evaluate(() => document.querySelector('#islet-details')?.innerText);
    await until(async () => (await details())?.includes('洛杉矶'), '启动时区');
    try {
      await patch({ timezone:'Asia/Tokyo',language:'ja-JP' }); await see('请先结束当前会话');
      const info = await details();
      must(info.includes('洛杉矶') && info.includes('英语（美国）') && !info.includes('东京'), '详情沿用了新全局设置');
    } finally { await patch({timezone:'America/Los_Angeles',language:'en-US'}); }
  },
  '主题切换和重新接入后，侧栏跟随界面，原生终端保持深色': async () => {
    /** 自己说的那句话有底色，读它的亮度。 */
    const shade = () => page.evaluate(() => { const lines = window.isletTerminal?.buffer.active; if (!lines) return;
      for (let i = 0; i < lines.length; i++) { const line = lines.getLine(i); if (!line.translateToString(true).includes('购物车金额算错了')) continue; const cell = line.getCell(4); if (cell.isBgRGB()) return ((cell.getBgColor() >> 8) & 255) > 128 ? '浅' : '深'; } });
    const verify = async theme => {
      await until(() => page.evaluate(current => document.documentElement.dataset.theme === current &&
        window.isletTerminal?.options.theme.background === '#191918' &&
        getComputedStyle(document.querySelector('#islet-sessions')).backgroundColor === (current === 'dark' ? 'rgb(20, 20, 19)' : 'rgb(245, 244, 239)'), theme), '外壳主题 ' + theme);
      await until(async () => await shade() === '深', 'Claude Code 的输入背景保持深色');
    };
    await visit('newtab'); await patch({ theme: 'light' }); await open('cart'); await verify('light');
    try {
      await visit('newtab'); await patch({ theme: 'dark' }); await open('cart'); await verify('dark');
    } finally { await patch({ theme: 'light' }); }
    await verify('light');
  },
  '后台意外退出后说明原因，可以重新打开': async () => {
    await open('dark'); await show('跟随系统切换');
    const socket = at('.islet/run/isletd.sock'), pid = () => Number(execFileSync('/usr/sbin/lsof', ['-t', socket], { encoding: 'utf8' }).trim().split('\n')[0]);
    process.kill(pid(), 'SIGKILL'); await see('后台连接中断');
    // 超过四次重连仍保留原页面和中断原因，不重开已停止的会话。
    await pause(1900); must(await page.evaluate(()=>!!document.querySelector('.islet-claude')),'后台长时间断开导致页面卸载');
    spawn(ROOT + '/target/debug/isletd', { env: { HOME, PATH: '/usr/bin:/bin', TMPDIR: '/private/tmp/', USER: 'tester', SHELL: '/bin/zsh', ISLET_TEST_API: 'http://api.islet.invalid', ISLET_TEST_CLAUDE: testClaude(), ISLET_TEST_OPEN: at('bin/open'), ISLET_TEST_LOGIN: at('bin/login') }, stdio: ['ignore', 'ignore', openSync(at('isletd.log'), 'a')], detached: true }).unref();
    await see('后台服务中断过，这个会话已停止'); await see('后台已自动恢复，聊天记录都在。');
    await click('button', '重新打开'); await show('跟随系统切换'); await gone('后台服务中断过');
  },
  '关闭运行中的会话先询问': async () => {
    await open('dark'); await show('跟随系统切换');
    await page.evaluate(() => { window.closed_ = []; window.isletBrowser.closeTab = kept => { window.closed_.push(kept); }; });
    const closed = () => page.evaluate(() => window.closed_.join()), ask = mayClose;
    must(await ask() === true, '没有运行时也询问');
    await say('RUN:python3 -c "import time; time.sleep(40)":END'); await allow(); await state('运行中');
    must(await ask() === false, '运行中没有询问'); await see('这个会话还没有结束'); await see('“给首页加暗色模式”正在执行命令。放到后台后，可以从会话列表重新打开。');
    await click('.islet-dialog button', '关闭确认窗口'); await gone('这个会话还没有结束'); must(await closed() === '', '取消后仍关闭');
    await ask(); await see('这个会话还没有结束'); await click('.islet-dialog button', '放到后台'); await until(async () => await closed() === 'true', '关闭'); must(await badge() === '运行中', '放到后台后停了');
    await ask(); await see('这个会话还没有结束'); await click('.islet-dialog button', '结束会话'); await until(async () => await closed() === 'true,false', '结束后关闭'); await state('可以继续');
  },
  '用鼠标点选、收起详情': async () => {
    await open('cart'); await show('已经修好'); await say('RUN:echo 点选 > picked.txt:END'); await state('等你确认'); await pause(1000);
    const spot = await page.evaluate(() => { const lines = window.isletTerminal.buffer.active, grid = document.querySelector('.xterm-screen').getBoundingClientRect(), term = window.isletTerminal;
      for (let row = 0; row < term.rows; row++) { const text = lines.getLine(lines.viewportY + row).translateToString(true), at = text.indexOf('1. Yes'); if (at >= 0) return { x: grid.x + (at + 4) * grid.width / term.cols, y: grid.y + (row + 0.5) * grid.height / term.rows }; } });
    must(spot, '找不到选项'); await page.mouse.click(spot.x, spot.y, { label: 'pick Yes' }); await until(() => existsSync(at('MyProject/shop-web/picked.txt')), '点选后执行'); await state('已完成');
    await click('button', '收起会话详情'); await until(() => page.evaluate(() => !document.querySelector('.nfc-file-workspace-inspector')), '收起详情'); await click('button', '会话详情'); await see('设备信息');
    await click('button', '收起会话列表'); await until(() => page.evaluate(() => !document.querySelector('.nfc-file-workspace-rail')), '收起列表'); await click('button', '显示会话列表');
  },
  '关闭会话的固定选择': async () => {
    await open('test'); await show('先列一个计划'); await page.evaluate(() => { window.closed_ = []; window.isletBrowser.closeTab = kept => { window.closed_.push(kept); }; });
    const closed = () => page.evaluate(() => window.closed_.join()), ask = mayClose;
    await say('RUN:sleep 30:END'); await state('运行中');
    await patch({ onClose: 'keep' }); await pause(200); must(await ask() === false, '关闭前没有告诉页面'); await until(async () => await closed() === 'true', '放到后台'); must(!(await text()).includes('这个会话还没有结束'), '放到后台时仍然询问'); await pause(300); must(await badge() === '运行中', '放到后台后停了');
    await patch({ onClose: 'end' }); await pause(200); await ask(); await state('可以继续'); await until(async () => await closed() === 'true,false', '结束后关闭'); must(!(await text()).includes('这个会话还没有结束'), '固定结束时仍然询问');
    await patch({ onClose: 'ask' });
  },
};
await runAll(tests);
