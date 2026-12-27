// 新标签页：网页和 Claude 两种用法、新建会话、登录、检查未通过。运行：scripts/test-ui.sh newtab
const claude = async () => { await visit('newtab/claude'); await see('最近的会话'); };
const account = () => at('.islet/claude/.claude.json');
const pick = folder => page.evaluate(folder => { window.isletBrowser.pickFolder = () => Promise.resolve(folder); }, folder);
const ask = words => page.fill("textarea[aria-label='要做的事']", words);

const tests = {
  'V8 首页切换主题、展开会话和切回网页都保留草稿': async () => {
    await visit('newtab'); await see('更多会话');
    const count = () => page.evaluate(() => document.querySelectorAll('.islet-recent button').length);
    const input = () => page.evaluate(() => document.querySelector('.islet-ask input')?.value);
    must(await count() === 2, '首页会话条数');
    await page.waitForFunction(() => document.querySelector('.islet-island')?.naturalWidth > 0);
    await page.fill('.islet-ask input', '保留这句话');
    await click('button', '更多会话'); await see('最近的会话'); must(await count() === 4, '最近会话条数');
    await click('button', '展开全部'); must(await count() === 5, '更早会话未显示');
    await click('button', '收起'); must(await count() === 4, '收起失败');
    await click('button', '切换深浅色'); await until(() => config().theme === 'dark', '切换为深色');
    await until(() => page.evaluate(() => document.documentElement.dataset.theme === 'dark'), '深色界面');
    await click('button', '切换深浅色'); await until(() => config().theme === 'light', '切换为浅色');
    await click('.islet-modes button', '网页'); await see('GitHub');
    must(await input() === '保留这句话', '草稿丢失');
    must(await page.evaluate(() => document.activeElement === document.querySelector('.islet-ask input')), '焦点没有回到输入框');
  },
  '窄窗长标题保留状态和完整提示，输入框可以继续使用': async () => {
    await visit('newtab'); await see('更多会话');
    const resize = width => page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 670, deviceScaleFactor: 1, mobile: false });
    await resize(640);
    try {
      const result = await page.evaluate(() => {
        const row = document.querySelector('.islet-recent button'), title = row.querySelector('strong');
        const hasTitle = title.title === title.textContent;
        // 仅模拟超过可用宽度的报告标题，不改聊天记录。
        title.textContent = 'project_name_very_long_分页'.repeat(18);
        const status = row.querySelector('.nfc-status-badge').getBoundingClientRect();
        return hasTitle && title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis' &&
          status.width > 0 && status.right <= row.getBoundingClientRect().right && row.scrollWidth <= row.clientWidth;
      });
      must(result, '标题把状态挤出可视范围');
      await click('.islet-modes button', 'Claude'); await ask('继续输入');
    } finally { await resize(1280); }
  },
  '网页和 Claude 切换，最近的会话能继续': async () => {
    await visit('newtab'); await see('继续 Claude 会话'); await see('GitHub'); must(await page.evaluate(() => document.title) === '新标签页', '标签页标题');
    must(await page.evaluate(() => document.activeElement.getAttribute('aria-label')) === '搜索或输入网址', '打开后不能直接输入');
    await click('.nfc-file-workspace-segment button', 'Claude'); await see('最近的会话'); must(await place() === 'newtab/claude', '地址没变'); await gone('GitHub');
    await page.evaluate(() => [...document.querySelectorAll('.islet-recent button')].find(item => item.innerText.includes('修复文章列表分页')).click());
    await until(async () => await place() === 'claude/' + CHATS.page, '打开会话'); await show('从 0 开始计算');
    await page.evaluate(() => history.back()); await see('最近的会话');
  },
  '写好第一句话再开始，用选好的项目和权限': async () => {
    await claude();
    must(await page.evaluate(() => document.querySelector("select[aria-label='权限']").value) === 'default', '默认不是每次询问');
    await choose('项目', at('MyProject/api-server')); await choose('权限', 'plan'); await ask('-v 这句话以减号开头'); await page.keyboard.press('Enter');
    await until(async () => (await place()).startsWith('claude/'), '打开会话'); await show('FAKE_REPLY'); await show('-v 这句话以减号开头'); await see('只做计划'); await see('~/MyProject/api-server');
    const chat = (await place()).split('/')[1], folder = at('.claude/projects/' + at('MyProject/api-server').replace(/[^a-zA-Z0-9]/g, '-'));
    must(existsSync(`${folder}/${chat}.jsonl`), '聊天记录不在 ~/.claude');
  },
  '留空直接打开，按钮和选项都生效': async () => {
    await claude(); await click('button', '开始会话'); await until(async () => (await place()).startsWith('claude/'), '打开会话');
    await show('Claude Code'); await see('每次询问'); await state('已完成'); must(!(await screen()).includes('FAKE_REPLY'), '留空却发了内容');
  },
  '选择其他文件夹，取消和被移走': async () => {
    await claude(); const folder = at('MyProject/other');
    await pick(null); const before = await page.evaluate(() => document.querySelector("select[aria-label='项目']").value);
    await choose('项目', 'other'); await pause(100); must(await page.evaluate(() => document.querySelector("select[aria-label='项目']").value) === before, '取消后变了');
    mkdirSync(folder); await pick(folder); await choose('项目', 'other'); await until(() => page.evaluate(folder => document.querySelector("select[aria-label='项目']").value === folder, folder), '选好的文件夹');
    rmSync(folder, { recursive: true }); await click('button', '开始会话'); await see('找不到这个文件夹，请重新选择'); must(!existsSync(folder) && await place() === 'newtab/claude', '自动新建了文件夹');
  },
  '没有登录：登录后不用重新选择': async () => {
    await claude(); await choose('项目', at('MyProject/api-server')); await choose('权限', 'acceptEdits');
    rmSync(account()); await see('先登录 Claude'); await see('登录只用于 Islet。技能、说明、记忆和聊天记录沿用 Mac 上的。');
    await waitForLogin();
    const failed = await clickOpen('登录'); await until(async () => (await failed.url()).includes('/newtab?login'), '登录页');
    writeFileSync(at('deny'), ''); await see('登录没有完成，请再试一次'); await see('先登录 Claude');
    await pause(300); const popup = await clickOpen('登录'); await until(async () => (await popup.url()).includes('/newtab?login'), '登录页');
    writeFileSync(at('allow'), ''); await see('已登录，只用于 Islet'); await gone('先登录 Claude');
    must(await page.evaluate(folder => document.querySelector("select[aria-label='项目']").value === folder && document.querySelector("select[aria-label='权限']").value === 'acceptEdits', at('MyProject/api-server')), '登录后要重新选择');
    must(JSON.parse(readFileSync(at('.claude.json'), 'utf8')).userID === 'MARK_OUTER_DEVICE', '外部的登录文件变了');
  },
  '检查未通过：网页照常，查看原因，重新检查后恢复': async () => {
    await claude(); const skills = at('.islet/claude/skills');
    rmSync(skills); mkdirSync(skills + '/other', { recursive: true });
    try {
      await visit('settings/isolation/check'); await click('.nfc-v2-sheet button', '重新检查'); await see('检查未通过');
      await visit('newtab/claude'); await see('隔离没有生效，Claude 没有启动'); await see('检查通过前不能新建会话，避免直接用 Mac 的网络和设备信息。网页不受影响。');
      const reason = await clickOpen('查看原因'); await until(() => reason.evaluate(() => document.body.innerText.includes('检查未通过')), '原因'); await reason.close();
      await click('button', '重新检查'); await pause(600); await see('隔离没有生效');
      await visit('claude/' + CHATS.vite); await see('隔离没有生效，Claude 没有启动'); await visit('newtab/claude'); await see('隔离没有生效');
      await click('.nfc-file-workspace-segment button', '网页'); await see('GitHub'); await click('.nfc-file-workspace-segment button', 'Claude'); await see('隔离没有生效');
    } finally { rmSync(skills, { recursive: true }); }
    await click('button', '重新检查'); await gone('隔离没有生效'); await see('最近的会话');
    await click('button', '开始会话'); await show('Claude Code');
  },
};
await runAll(tests);
