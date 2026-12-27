// 只在 sample 创建的临时项目下写入样本。测试使用真实的项目列表请求，不读用户目录或剪贴板。
const blog = at('MyProject/my-blog'), shop = at('MyProject/shop-web');
const fixture = (name, size = 100) => {
  const file = `${blog}/${name}`;
  mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
  writeFileSync(file, 'x'.repeat(size));
};
const mainFile = 'src/pages/Posts.tsx', archived = 'src/pages/archive/Posts.tsx';
fixture('src/api/posts.ts', 3891); fixture(mainFile, 6349); fixture(archived, 5018);
fixture('tests/posts.test.ts', 2458); fixture('src/components/Pagination.tsx', 3174);
fixture('docs/文章 分页.md', 1350); fixture('README.md'); fixture('.env'); fixture('node_modules/ignore.ts');
const editor = '.islet-compose textarea', picker = '.islet-ref-picker', search = '.islet-ref-search';
const resize = (width, height) => page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const shot = async name => {
  if (!'{{SHOTS}}') return;
  await page.evaluate(() => Promise.all(document.querySelector('.islet-ref-picker').getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))));
  await page.screenshot({ path: `{{SHOTS}}/${name}.png` });
};
const start = async () => {
  await visit('newtab/claude'); await see('最近的会话'); await page.snapshot();
  await choose('项目', blog);
};
const input = () => page.evaluate(() => document.querySelector('.islet-compose textarea').value);
const open = async () => { await click('button', '引用项目文件'); await page.waitForSelector(search); await page.snapshot(); };
const tray = () => page.evaluate(() => Array.from(document.querySelectorAll('.islet-ref-tray .islet-ref-chip'), b => b.title));
const results = () => page.evaluate(() => Array.from(document.querySelectorAll('.islet-ref-results [role=option]'), b => b.title));
const filter = async (query, count) => {
  await page.fill(search, query);
  await until(async () => (await results()).length === count, `${query} 有 ${count} 项`);
  await page.snapshot();
};
const tests = {
  '键入 @ 搜索、方向键和空格跨搜索多选，回车插入，重名文件可区分': async () => {
    await start(); await page.fill(editor, '对照接口和列表页，找出第二页重复显示文章的原因。');
    await page.keyboard.insertText('@'); await page.waitForSelector(search); await see('Posts.tsx'); await page.snapshot();
    must(await page.evaluate(() => document.activeElement.matches('.islet-ref-search')), '搜索未获焦');
    must((await results()).length === 7, '隐藏文件或依赖被列出'); await shot('files');
    await filter('POSTS.TSX', 2); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space');
    await filter('src/pages/P', 1); await page.keyboard.press('Space'); await see('插入 2 项');
    await page.keyboard.press('Enter'); await page.waitForSelector(picker, { state: 'hidden' });
    must((await tray()).join(',') === [archived, mainFile].join(','), '路径或多选顺序不一致');
    await see('archive/Posts.tsx'); await see('pages/Posts.tsx');
    must(await place() === 'newtab/claude' && await input() === '对照接口和列表页，找出第二页重复显示文章的原因。', '回车误发送或任务原文改变');
    must(await page.evaluate(() => document.activeElement.matches('.islet-compose textarea')), '未回到编辑框');
    await open(); await filter('posts.tsx', 2); await see('已引用');
    must(await page.evaluate(() => document.querySelectorAll('.islet-ref-results button:disabled').length === 2 && document.querySelector('.islet-ref-insert').disabled), '重复引用仍可插入');
    await page.keyboard.press('Escape'); await page.snapshot(); await click('button', '移除引用 ' + mainFile);
    must((await tray()).join() === archived, '移除时误删同名文件');
  },
  '邮箱、粘贴与输入法组字不触发引用，取消选择恢复光标': async () => {
    await start(); await page.fill(editor, 'name'); await page.keyboard.insertText('@'); await page.keyboard.insertText('site.test');
    must(await input() === 'name@site.test', '错误截获邮箱');
    await page.evaluate(() => {
      const el = document.querySelector('.islet-compose textarea');
      for (const inputType of ['insertFromPaste', 'insertCompositionText']) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, el.value + ' @');
        el.dispatchEvent(new InputEvent('input', { inputType, data: '@', isComposing: inputType === 'insertCompositionText', bubbles: true }));
      }
    });
    must(await input() === 'name@site.test @ @' && !await page.evaluate(() => !!document.querySelector('.islet-ref-picker')), '误截获粘贴或组字');
    await page.fill(editor, '读这两个文件'); await page.evaluate(() => document.querySelector('.islet-compose textarea').setSelectionRange(1, 1));
    await page.keyboard.insertText('@'); await see('Posts.tsx'); await page.snapshot(); await page.keyboard.press('Space');
    await page.keyboard.press('Escape'); await page.keyboard.insertText('完');
    must(await input() === '读完这两个文件' && !(await tray()).length, '取消后光标或原稿变化');
  },
  '清空无结果的搜索，切换到网页不带引用，换项目清除旧引用': async () => {
    await start(); await page.fill(editor, '检查文件'); await open(); await see('项目根目录');
    await page.fill(search, 'not-a-match'); await see('没有匹配的项目文件'); await page.snapshot();
    await click('button', '清空搜索'); await see('项目根目录'); await page.snapshot();
    await click('[role=option]', mainFile); await click('button', '插入 1 项'); await page.snapshot();
    await click('.islet-modes button', '网页'); await see('文字来自 Claude 草稿'); await page.snapshot();
    must(await page.evaluate(() => document.querySelector('.islet-web-row input').value === '检查文件' && !document.querySelector('.islet-ref-tray')), '网页搜索混入文件信息');
    await click('.islet-modes button', 'Claude'); await see('Posts.tsx'); await page.snapshot(); await choose('项目', shop);
    await until(async () => !(await tray()).length, '旧项目引用清空');
    await open(); await see('没有可引用的项目文件'); await page.keyboard.press('Escape');
    must(await input() === '检查文件', '切换项目后文字丢失');
  },
  '目录临时移走可重试，快速更改搜索只展示最后一项，短窗向上展开': async () => {
    await start(); await resize(830, 425); await page.snapshot();
    try {
      await page.fill(editor, '一\n二\n三\n四\n五'); renameSync(blog, blog + '.moved');
      try { await open(); await see('找不到这个文件夹，请重新选择'); }
      finally { renameSync(blog + '.moved', blog); }
      await page.snapshot(); await click('button', '重试'); await see('项目根目录'); await page.snapshot();
      must(await page.evaluate(() => document.querySelector('.islet-ref-picker').dataset.side === 'above'), '没有选择较宽裕的一侧');
      await page.fill(search, 'pages'); await page.fill(search, 'POSTS'); await page.fill(search, '文章 分页');
      await until(async () => (await results()).join() === 'docs/文章 分页.md', '搜中文和空格'); await page.snapshot();
      await page.keyboard.press('Enter');
      must((await tray()).join() === 'docs/文章 分页.md', '提交了上次的搜索结果');
    } finally { await resize(1280, 710); }
  },
  '窄窗深色、减少动态效果、长路径和数量上限': async () => {
    for (let i = 0; i < 68; i++) fixture(`src/library/目录很长的文件夹/${'component-'.repeat(6)}${i}.tsx`);
    await start(); await click('button', '切换深浅色'); await until(() => config().theme === 'dark', '深色主题');
    try {
      await resize(430, 466); await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await page.snapshot(); await open(); await see('仅显示部分文件'); await page.snapshot();
      must((await results()).length === 60, '单次结果数量失效');
      for (let i = 0; i < 8; i++) { await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown'); }
      await see('最多引用 8 个文件'); await see('插入 8 项');
      const layout = await page.evaluate(() => {
        const panel = document.querySelector('.islet-ref-picker'), rect = panel.getBoundingClientRect();
        return {
          active: !!panel.querySelector('[data-active]:enabled'),
          bounds: [rect.top, innerHeight - rect.bottom, rect.left, innerWidth - rect.right],
          overflow: [panel.scrollWidth - panel.clientWidth, panel.scrollHeight - panel.clientHeight],
          reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
          motion: panel.getAnimations({ subtree: true }).map(a => [a.animationName ?? a.transitionProperty, a.effect.getTiming().duration]),
        };
      });
      must(layout.active, '满选后方向键选中了不可用的行');
      must(layout.bounds.every(n => n >= 0) && layout.overflow.every(n => n === 0), '面板或内容越界 ' + JSON.stringify(layout));
      must(layout.reduced && !layout.motion.length, '减少动态效果未生效 ' + JSON.stringify(layout.motion.slice(0, 6)));
      await shot('files-narrow');
      await page.keyboard.press('Backspace'); await see('插入 7 项'); await page.keyboard.press('Enter');
      must((await tray()).length === 7, '退格未正确移除上次选择');
    } finally {
      await resize(1280, 710); await page.cdp('Emulation.setEmulatedMedia', { features: [] }); await patch({ theme: 'light' });
    }
  },
  '在最终提交前重新核对引用，文件消失时不创建，修复后能重新提交': async () => {
    await start(); await page.fill(editor, '核对归档'); await open(); await filter('archive/', 1); await page.keyboard.press('Enter');
    must((await tray()).join() === archived, '回车未选择首项'); await page.snapshot();
    const file = `${blog}/${archived}`; renameSync(file, file + '.moved');
    try {
      await click('button', '开始会话'); await see('项目文件不可用');
      must(await place() === 'newtab/claude' && await input() === '核对归档' && (await tray()).join() === archived, '失效时没有保留任务');
    } finally { renameSync(file + '.moved', file); }
    await click('button', '开始会话'); await show('FAKE_REPLY'); await show('核对归档'); await show(archived);
  },
};
await runAll(tests);
