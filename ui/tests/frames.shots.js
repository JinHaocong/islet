const { testClaude } = await import(ROOT + '/tests/fake.mjs');
// 按稿件的场景截图，文件名与 design/v7/frames 相同。
const shot = (name, address, ready) => capture(address, `{{SHOTS}}/${name}.png`, ready);
const chat = 'claude/' + CHATS.page, settled = words => async () => { await see(words); };
const skills = at('.islet/claude/skills'), link = at('.local/bin/islet-claude'), account = at('.islet/claude/.claude.json');
// 弹窗的出现动画会让截图半透明。
await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
const tests = {
  '新标签页和设置': async () => {
    for (const [name, address] of Object.entries({ newtab: 'newtab', 'claude-new': 'newtab/claude', 'set-network': 'settings/network', 'set-locale': 'settings/locale', isolation: 'settings/isolation', 'isolation-check': 'settings/isolation/check',
      'set-claude': 'settings/claude', 'set-terminal-on': 'settings/terminal', 'set-orca': 'settings/orca', 'set-look': 'settings/appearance', 'set-update': 'settings/update' })) await shot(name, address);
  },
  '会话': async () => {
    await visit(chat); await show('从 0 开始计算'); await shot('claude-done', chat, () => show('从 0 开始计算'));
    await say('RUN:python3 -c "import time; time.sleep(60)":END'); await state('等你确认'); await pause(1000); await shot('claude-ask', chat, () => show('Do you want to proceed'));
    await focus(); await page.keyboard.press('1'); await state('运行中'); await shot('claude-run', chat, () => show('time.sleep'));
    await shot('claude-close', chat, async () => { await show('time.sleep'); await mayClose(); await see('这个会话还没有结束'); });
    const { port } = config().proxy; await patch({ proxy: { port: 9 } });
    try { await shot('claude-offline', chat, async () => { await see('端口 9 断开'); await show('time.sleep'); }); await shot('set-network-off', 'settings/network', settled('网页和 Claude 已停止上网')); } finally { await patch({ proxy: { port } }); }
  },
  '在终端里使用': async () => {
    const { terminal } = await import(ROOT + '/tests/terminal.mjs');
    const outside = terminal([ROOT + '/target/debug/islet-claude', '--resume', CHATS.vite, '--permission-mode', 'default'], { cwd: at('MyProject/shop-web'), env: { HOME, PATH: '/usr/bin:/bin', TERM: 'xterm-256color', SHELL: '/bin/zsh', USER: 'tester', ISLET_TEST_API: 'http://api.islet.invalid', ISLET_TEST_CLAUDE: testClaude() } });
    try { await outside.until(() => outside.text().includes('构建通过'), '终端里打开'); await shot('claude-terminal', 'claude/' + CHATS.vite, settled('这个会话正在终端里使用')); } finally { outside.kill(); }
  },
  '没有登录、检查未通过': async () => {
    const saved = readFileSync(account, 'utf8'); rmSync(account);
    try { await visit('newtab/claude'); await see('先登录 Claude'); await shot('claude-login', 'newtab/claude', settled('先登录 Claude')); } finally { writeFileSync(account, saved); }
    rmSync(skills); mkdirSync(skills + '/other', { recursive: true });
    try {
      await visit('settings/isolation/check'); await click('.nfc-v2-sheet button', '重新检查'); await see('检查未通过');
      await shot('isolation-fail', 'settings/isolation/check', settled('检查未通过')); await shot('claude-blocked', 'newtab/claude', settled('隔离没有生效'));
    } finally { rmSync(skills, { recursive: true }); }
    await visit('settings/isolation/check'); await click('.nfc-v2-sheet button', '重新检查'); await gone('检查未通过');
  },
  '终端命令': async () => {
    const profile = readFileSync(at('.zshrc'), 'utf8'); writeFileSync(at('.zshrc'), '');
    try { await visit('settings/terminal'); await see('终端还找不到 islet-claude'); await shot('set-terminal-missing', 'settings/terminal', settled('终端还找不到')); } finally { writeFileSync(at('.zshrc'), profile); }
    rmSync(link); writeFileSync(link, '#!/bin/sh\n'); chmodSync(link, 0o755);
    await visit('settings/terminal'); await see('已有同名文件'); await shot('set-terminal-taken', 'settings/terminal', settled('已有同名文件'));
    rmSync(link); await visit('settings/terminal'); await see('常用写法'); await click("input[aria-label='在终端中使用 islet-claude']"); await gone('常用写法'); await shot('set-terminal', 'settings/terminal', settled('打开后，在任意终端'));
  },
};
await runAll(tests);
