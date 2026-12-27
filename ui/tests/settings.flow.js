// 逐项点击真实的设置页，核对后台确实生效。运行：scripts/test-ui.sh settings
const open = async section => { await visit('settings/' + section); await page.waitForSelector('.nfc-data-panel', { timeout: 6000 }); };
const original = config();
const updated = '网页可立即读取新设置，刷新页面可查看变化。Claude 会话需重新打开。';

const tests = {
  '网络：写错端口不保存，改好后保存，中间值不生效': async () => {
    await open('network');
    const seen = new Set(), watcher = setInterval(() => seen.add(config().proxy.port), 20);
    try {
      await page.fill("input[aria-label='端口']", '70000');
      await see('填写 1 到 65535 的数字，还没有保存');
      await new Promise(done => setTimeout(done, 1000));
      must(config().proxy.port === original.proxy.port, '写错的端口被保存');
      must(await disabled('测试连接'), '不应使用已保存的旧端口测试错误输入');
      await page.fill("input[aria-label='端口']", '');
      for (const key of '9123') { await page.keyboard.press(key); await new Promise(done => setTimeout(done, 120)); }
      await until(() => config().proxy.port === 9123, '保存 9123');
      must(!seen.has(9) && !seen.has(91) && !seen.has(912), '经过了中间值 ' + [...seen]);
    } finally { clearInterval(watcher); }
    await see('连不上'); await see('网页和 Claude 已停止上网');
    await click('button', '重试'); await see('端口 9123 连不上，请检查代理软件');
    await page.fill("input[aria-label='端口']", String(original.proxy.port)); await page.keyboard.press('Enter');
    await see('已连接'); await click('button', '测试连接'); await see(`端口 ${original.proxy.port} 可以使用`);
    await choose('代理类型', 'socks5'); await until(() => config().proxy.kind === 'socks5', '保存类型');
    await click('button', '测试连接'); await see('连不上，请检查代理软件');
    await choose('代理类型', 'http'); await until(() => config().proxy.kind === 'http', '恢复类型');
  },
  '语言和时区：保存并重开后保留': async () => {
    await open('locale'); await see(updated);
    await choose('时区', 'Asia/Tokyo'); await until(() => config().timezone === 'Asia/Tokyo', '时区');
    const tokyo = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Tokyo', dateStyle: 'full' }).format(new Date()); await see(tokyo);
    await choose('时区', 'system'); await until(() => config().timezone === 'system', '跟随 Mac');
    await choose('语言', 'ja-JP'); await until(() => config().language === 'ja-JP', '语言');
    await toggle('命令也用这里的时区和语言'); await until(() => config().commands.useLocale, '命令时区');
    await open('locale');
    must(await page.evaluate(() => document.querySelector("select[aria-label='时区']").value === 'system' && document.querySelector("input[role=switch]").checked), '重开后没有保留');
    await toggle('命令也用这里的时区和语言'); await choose('语言', 'en-US'); await choose('时区', 'America/Los_Angeles');
    await until(() => config().timezone === 'America/Los_Angeles' && !config().commands.useLocale, '恢复');
  },
  '隔离：开关生效，检查结果跟着变': async () => {
    await open('isolation'); await see('检查通过'); await see(updated);
    await click('button', '查看检查'); await see('每次启动 Claude 前都会自动检查');
    const badge = title => page.evaluate(title => [...document.querySelectorAll('.islet-checks li')].find(item => item.innerText.includes(title))?.querySelector('.nfc-status-badge').innerText.trim(), title);
    await until(async () => await badge('看不到 Git 用户名') === '未开启', '默认未开启');
    must(await badge('看不到系统版本') === '通过', '系统版本');
    await click('button', '关闭');
    await toggle('隐藏 Git 用户名'); await toggle('隐藏系统版本');
    await until(() => config().hide.gitUser && !config().hide.osVersion, '保存');
    await open('isolation/check');
    await until(async () => await badge('看不到 Git 用户名') === '通过' && await badge('看不到系统版本') === '未开启', '结果跟着变');
    await click('.nfc-v2-sheet button', '重新检查');
    await until(async () => await badge('看不到系统版本') === '未开启', '重新检查后一致');
    await click('button', '关闭'); await toggle('隐藏 Git 用户名'); await toggle('隐藏系统版本');
    for (const [label, read] of [['不发送使用统计和错误报告', () => config().hide.telemetry], ['隐藏显卡型号', () => config().hide.gpu], ['对命令也隐藏设备信息', () => config().commands.hideDevice]]) {
      // 后台先写文件，再把结果推给开关。等两处一致后才能点第二次。
      const before = read(), shown = () => page.evaluate(label => document.querySelector(`input[aria-label="${label}"]`).checked, label);
      await toggle(label); await until(async () => read() === !before && await shown() === !before, label);
      await toggle(label); await until(async () => read() === before && await shown() === before, label + '恢复');
    }
  },
  '隔离：重开页面和取消确认保留主机别名，手动确认才更换': async () => {
    await open('isolation'); await see('检查通过');
    const previous = config().hostAlias, dialog = '重新生成主机别名？';
    const display = () => page.evaluate(() => document.querySelector('.islet-settings-rows .islet-path')?.textContent);
    must(/^[A-Z][a-z]{2,15}$/.test(previous) && await display() === previous, '未显示持久化的主机别名');
    await see('电脑型号和 CPU 型号'); await see('正常读取'); await see('HOSTNAME'); await see('npm、pnpm 和 Xcode');
    await click('button', '重新生成'); await see(dialog);
    must(await page.evaluate(old => document.querySelector('.islet-dialog')?.innerText.includes(old), previous), '需要确认正在更换的别名');
    await click('.islet-dialog button', '取消'); await gone(dialog);
    await open('isolation'); await see(previous);
    must(config().hostAlias === previous && await display() === previous, '取消后别名发生变化');
    await click('button', '重新生成'); await see(dialog);
    await click('.islet-dialog button', '确认更换'); await gone(dialog);
    await until(async () => {
      const next = config().hostAlias;
      return next !== previous && /^[A-Z][a-z]{2,15}$/.test(next) && await display() === next;
    }, '新主机别名写入设置并显示');
    const saved = config().hostAlias;
    await see('检查通过');
    await open('isolation'); await see(saved);
    must(config().hostAlias === saved && await display() === saved, '重新进入页面时别名发生变化');
    await click('button', '查看检查'); await see('读不到真实主机名、序列号、硬件 UUID 和网卡');
    await click('.nfc-v2-sheet button', '关闭');
  },
  '隔离：没通过时说明是哪一项': async () => {
    await open('isolation'); await see('检查通过');
    rmSync(at('.islet/claude/skills')); mkdirSync(at('.islet/claude/skills/other'), { recursive: true });
    try {
      await click('button', '查看检查'); await click('.nfc-v2-sheet button', '重新检查');
      await see('检查未通过'); await see('限制没有生效，Claude 不会启动'); await see('读不到 ~/.claude 里的内容');
    } finally { rmSync(at('.islet/claude/skills'), { recursive: true }); }
    await click('.nfc-v2-sheet button', '重新检查'); await gone('检查未通过'); await see('检查通过');
  },
  '终端：关闭、打开、测试启动': async () => {
    const link = at('.local/bin/islet-claude');
    await open('terminal'); await see('常用写法，参数和 claude 一样'); await see('现在没有');
    must(existsSync(link), '默认没有添加');
    await toggle('在终端中使用 islet-claude'); await see('命令已移除，正在使用的会话不受影响'); await gone('常用写法'); must(!existsSync(link), '没有移除');
    await toggle('在终端中使用 islet-claude'); await see('现在可以在终端输入 islet-claude'); must(readlinkSync(link).endsWith('/islet-claude'), '没有重新添加');
    await click('button', '测试'); await see('可以启动');
  },
  '终端：同名文件，处理后恢复': async () => {
    const link = at('.local/bin/islet-claude');
    rmSync(link); writeFileSync(link, '#!/bin/sh\n'); chmodSync(link, 0o755);
    await open('terminal'); await see('已有同名文件，islet-claude 还不能用'); await see('处理好同名文件后才能用'); await gone('测试启动');
    rmSync(at('opened'), { force: true });
    await click('button', '在访达中显示'); await until(() => existsSync(at('opened')) && readFileSync(at('opened'), 'utf8').includes(`-R ${link}`), '访达');
    await click('button', '重新检查'); await pause(50); await until(async () => await disabled('重新检查') === false, '检查完'); await see('已有同名文件'); must(!lstatSync(link).isSymbolicLink(), '覆盖了别人的文件');
    rmSync(link); await click('button', '重新检查'); await see('现在可以在终端输入 islet-claude'); await see('常用写法');
  },
  '终端：找不到命令时给出一行': async () => {
    const profile = readFileSync(at('.zshrc'), 'utf8'); writeFileSync(at('.zshrc'), '');
    await open('terminal'); await see('终端还找不到 islet-claude'); await see('加到 ~/.zshrc 末尾'); await see(profile.trim());
    must(readFileSync(at('.zshrc'), 'utf8') === '', '自动改了终端配置');
    writeFileSync(at('.zshrc'), profile); await click('button', '重新检查'); await see('常用写法'); await gone('要添加的一行');
  },
  'Claude：默认权限、关闭会话、退出登录前确认': async () => {
    await open('claude');
    await choose('新会话的权限', 'plan'); await choose('关闭正在运行的会话时', 'keep');
    await until(() => config().permissionMode === 'plan' && config().onClose === 'keep', '保存');
    await choose('新会话的权限', 'bypassPermissions'); await see('新会话默认完全访问？');
    await click('.islet-dialog button', '取消'); await gone('新会话默认完全访问？');
    must(config().permissionMode === 'plan', '取消确认后默认权限已提升');
    await choose('新会话的权限', 'bypassPermissions'); await see('新会话默认完全访问？');
    await click('.islet-dialog button', '允许完全访问'); await until(() => config().permissionMode === 'bypassPermissions', '确认后保存完全访问');
    await gone('新会话默认完全访问？');
    await choose('新会话的权限', 'default'); await choose('关闭正在运行的会话时', 'ask');
    await until(() => config().permissionMode === 'default' && config().onClose === 'ask', '还原权限及关闭方式');
    const account = readFileSync(at('.islet/claude/.claude.json'), 'utf8');
    await click('button', '退出登录'); await see('退出 Claude 登录？'); await click('.islet-dialog button', '取消'); await gone('退出 Claude 登录？');
    must(await text().then(words => words.includes('已登录')), '取消后仍登录');
    await click('button', '退出登录'); await see('退出 Claude 登录？'); await click('.islet-dialog button', '退出登录');
    await see('未登录'); await see('已退出 Islet 里的 Claude 登录');
    writeFileSync(at('.islet/claude/.claude.json'), account); await see('已登录');
  },
  '海豚动画：默认开启，记住开关，系统减少动态效果时保留选择': async () => {
    await open('appearance');
    const enabled = () => page.evaluate(() => document.querySelector('input[aria-label="海豚动画"]').checked);
    const reduce = value => page.cdp('Emulation.setEmulatedMedia', { features: value ? [{ name: 'prefers-reduced-motion', value }] : [] });
    must(await enabled(), '动画默认应开启');
    try {
      await toggle('海豚动画'); await until(async () => !await enabled(), '关闭动画');
      await open('appearance'); must(!await enabled(), '重开设置后动画应保持关闭');
      await toggle('海豚动画'); await until(enabled, '开启动画');
      await open('appearance'); must(await enabled(), '重开设置后动画应保持开启');
      await reduce('reduce'); await see('新标签页动画已暂停'); must(await enabled(), '系统设置不应覆盖开关');
      await reduce('no-preference'); await gone('新标签页动画已暂停'); must(await enabled(), '恢复后应继续开启');
    } finally { await reduce(''); }
  },
  '界面显示：立即生效并保留': async () => {
    await open('appearance');
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    await click('button', '深色'); await until(async () => await theme() === 'dark', '深色');
    await open('appearance'); must(await theme() === 'dark', '重开后没有保留');
    await click('button', '浅色'); await until(async () => await theme() === 'light', '浅色');
  },
  '更新：能查阅构建和退回步骤，不替换运行中的应用': async () => {
    await open('update');
    await see(readFileSync(ROOT + '/chromium/version', 'utf8').trim());
    await click('button', '查看步骤'); await see('下载独立源码，合并补丁并编译');
    await see('核对候选应用的签名和文件'); await see('检查后显示可用版本和对应命令');
    await click('.nfc-v2-sheet button', '关闭详情抽屉'); await gone('核对候选应用的签名和文件');
    await click('button', '退回步骤'); await see('scripts/rollback.sh /Applications/Islet.app');
    await see('只替换应用，不撤销资料格式变更');
    await click('.nfc-v2-sheet button', '关闭详情抽屉'); await gone('scripts/rollback.sh');
  },
  '键盘切换分区，地址跟着变': async () => {
    await open('network');
    await page.evaluate(() => document.getElementById('settings-tab-network').focus());
    await page.keyboard.press('ArrowDown'); await see('只影响 Islet，不改 Mac 的系统设置。');
    must(await place() === 'settings/locale', '地址没变');
  },
};
await runAll(tests);
