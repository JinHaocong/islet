// 全新的用户第一次打开 Islet。各项按顺序进行。运行：scripts/test-ui.sh setup
const link = at('.local/bin/islet-claude'), heading = words => until(() => page.evaluate(words => document.querySelector('.nfc-data-panel')?.innerText.includes(words), words), words);
const input = "input[aria-label='端口']";
const connected = async () => { await heading('已连接'); await until(async () => await disabled('下一步') === false, '能进入下一步'); };
const next = async () => click('button', '下一步');
const savePort = async port => {
  await page.fill(input, String(port)); await page.keyboard.press('Enter');
  await until(() => config().proxy.port === port, '保存端口');
};

const tests = {
  '端口：无效、未保存或代理类型不对时不能沿用旧连接': async () => {
    // 先在没有应用脚本的本地页指定假代理，避免探测这台 Mac 的默认端口。
    await page.goto(BASE + 'package.json'); await patch({ proxy: { port: PROXY } });
    await visit('newtab'); await see('开始使用 Islet'); await see('四步就好，之后都能在设置里改。'); await heading('从哪个端口上网');
    must(!existsSync(link), '还没设置好就添加了终端命令');
    await connected();
    for (const draft of ['', '0', '65536', '70000']) {
      await page.fill(input, draft); await see('填写 1 到 65535 的数字，还没有保存'); await page.keyboard.press('Enter');
      must(await disabled('下一步') && config().proxy.port === PROXY, '无效输入沿用了旧连接或覆盖了端口');
    }
    await savePort(PROXY); await connected();
    await choose('代理类型', 'socks5'); await until(() => config().proxy.kind === 'socks5', '保存类型');
    await heading('连不上'); must(await disabled('下一步'), 'HTTP 端口当成 SOCKS5 还能进入下一步');
    await choose('代理类型', 'http'); await connected();
  },
  '端口：断开后重试，原端口恢复后继续': async () => {
    let usable = false, hold = false, release;
    const proxy = createServer(socket => socket.on('error', () => {}).once('data', () => {
      const reply = () => socket.end(usable ? 'HTTP/1.1 200 Connection Established\r\n\r\n' : 'HTTP/1.1 502 Bad Gateway\r\n\r\n');
      if (hold) release = reply; else reply();
    }));
    const listen = port => new Promise(done => proxy.listen(port, '127.0.0.1', done));
    await listen(0);
    const port = proxy.address().port;
    try {
      await page.fill(input, String(port));
      must(await disabled('下一步') && config().proxy.port === PROXY, '保存前还能继续');
      await page.keyboard.press('Enter'); await until(() => config().proxy.port === port, '保存新端口');
      await heading('连不上'); must(await disabled('下一步'), '代理拒绝连接却能继续');
      usable = true; await click('button', '重试'); await connected();
      usable = false; await next(); await heading('连不上'); must(await disabled('下一步'), '下一步沿用了前一次的连接结果');
      usable = true; await click('button', '重试'); await connected();
      // 点击下一步后继续编辑。在途的旧请求稍后成功也不能跳转。
      hold = true; await next(); await until(() => release, '代理收到复查请求');
      await page.fill(input, ''); hold = false; release();
      await new Promise(done => proxy.close(done)); await heading('未保存');
      must(await disabled('下一步'), '旧连接结果放行了新输入');
      await savePort(port);
      await heading('连不上这个端口，请确认代理软件正在运行，端口没有写错'); must(await disabled('下一步'), '断开后还能继续');
      await click('button', '重试'); await see(`端口 ${port} 连不上，请检查代理软件`); must(!(await text()).includes('直接上网'), '出现了直接上网');
      await listen(port); await click('button', '重试'); await connected();
    } finally { proxy.close(); }
    await savePort(PROXY); await connected(); await next();
  },
  '时区和语言': async () => {
    await heading('网站和 Claude 看到的时区和语言'); await see('Claude 仍按你说的语言回复'); await see('仍用 Mac 的时区和语言，git 提交时间不变');
    must(config().timezone === 'America/Los_Angeles' && config().language === 'en-US', '默认值不对');
    await choose('时区', 'Asia/Tokyo'); await until(() => config().timezone === 'Asia/Tokyo', '保存');
    await click('button', '下一步'); await heading('登录只保存在 Islet 里'); await click('button', '上一步'); await heading('网站和 Claude 看到的时区和语言');
    must(await page.evaluate(() => document.querySelector("select[aria-label='时区']").value) === 'Asia/Tokyo', '返回后没有保留'); await click('button', '下一步');
  },
  '登录：可以跳过，中断后重来': async () => {
    await see('可以先跳过，只用浏览器'); must(await disabled('先跳过') === false, '不能跳过');
    await waitForLogin();
    const failed = await clickOpen('登录'); await until(async () => (await failed.url()).includes('/newtab?login'), '登录页'); writeFileSync(at('deny'), ''); await see('登录没有完成，请再试一次');
    await pause(300); const popup = await clickOpen('登录'); await until(async () => (await popup.url()).includes('/newtab?login'), '登录页'); writeFileSync(at('allow'), '');
    await see('已登录'); await gone('可以先跳过'); must(readFileSync(at('.claude.json'), 'utf8').includes('MARK_OUTER_DEVICE'), '外部的登录文件变了');
    await click('button', '下一步');
  },
  '检查：实测通过后才能开始': async () => {
    await heading('检查隔离是否生效'); await see('全部通过后才能启动 Claude，以后每次启动都会检查。'); await until(async () => !await disabled('开始使用'), '检查通过');
    must(await page.evaluate(() => document.querySelectorAll('.islet-checks li').length) === 8, '不是 8 项'); await see('未开启');
    must(!config().setupDone && !existsSync(link), '还没点开始就算完成');
    await click('button', '开始使用'); await until(async () => await place() === 'newtab', '进入新标签页'); await see('继续 Claude 会话');
    await until(() => config().setupDone && existsSync(link), '添加终端命令');
    await visit('newtab'); await see('继续 Claude 会话');
  },
  '跳过登录后可以浏览，Claude 仍需要登录': async () => {
    await patch({ setupDone: false });
    const account = at('.islet/claude/.claude.json');
    renameSync(account, at('saved-account'));
    try {
      await visit('newtab'); await connected(); await next(); await next(); await click('button', '先跳过');
      await heading('检查隔离是否生效'); await click('button', '开始使用'); await see('继续 Claude 会话');
      await visit('newtab/claude'); await see('先登录 Claude');
    } finally { renameSync(at('saved-account'), account); }
  },
  '检查失败仍能浏览，不能启动 Claude': async () => {
    await patch({ setupDone: false });
    const skills = at('.islet/claude/skills');
    rmSync(skills); mkdirSync(skills + '/other', { recursive: true });
    try {
      await visit('newtab'); await connected(); await next(); await next(); await see('已登录'); await next();
      await heading('读不到 ~/.claude 里的内容');
      await click('button', '重新检查'); await click('button', '只用浏览器'); await see('继续 Claude 会话');
      await visit('newtab/claude'); await see('隔离没有生效，Claude 没有启动'); await gone('开始会话');
      await click('.nfc-file-workspace-segment button', '网页');
      await page.fill("input[aria-label='搜索或输入网址']", BASE + 'package.json'); await page.keyboard.press('Enter');
      await page.waitForURL(BASE + 'package.json'); await page.waitForLoadState(); await see('islet-ui');
    } finally { rmSync(skills, { recursive: true }); }
  },
};
await runAll(tests);
