// 中英文、深浅色、宽窄窗口下，文字没有超出、截断或意外换行。截图存到 ISLET_SHOTS 指定的文件夹。运行：scripts/test-ui.sh layout
const SHOTS = '{{SHOTS}}', PAGES = {
  newtab: 'newtab', 'newtab-claude': 'newtab/claude', welcome: 'welcome', chat: 'claude/' + CHATS.page,
  ...Object.fromEntries(['network', 'locale', 'isolation', 'isolation/check', 'claude', 'terminal', 'orca', 'appearance', 'update'].map(name => ['set-' + name.replace('/', '-'), 'settings/' + name])),
};
/** 在页面里找出放不下的文字。 */
const inspect = () => page.evaluate(() => {
  const found = new Set(), name = element => `${element.tagName.toLowerCase()} “${element.textContent.trim().slice(0, 40)}”`;
  if (document.documentElement.scrollWidth > innerWidth) found.add(`页面横向超出 ${document.documentElement.scrollWidth - innerWidth}`);
  for (const element of document.querySelectorAll('#root *')) {
    const texts = [...element.childNodes].filter(node => node.nodeType === 3 && node.data.trim()), box = element.getBoundingClientRect(), style = getComputedStyle(element);
    if (!texts.length || !box.width || style.visibility === 'hidden' || element.closest('.xterm')) continue;
    if (box.right > innerWidth + 1 || box.left < -1) found.add(`超出窗口 ${name(element)}`);
    if (element.scrollWidth > element.clientWidth + 1 && element.clientWidth && style.overflowX !== 'visible') found.add(`${style.textOverflow === 'ellipsis' ? '省略' : '截断'} ${name(element)}`);
    // 一个词被拆到两行。
    for (const node of texts) for (const { index, 0: word } of node.data.matchAll(/[A-Za-z]{2,}/g)) {
      const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + word.length);
      if (new Set([...range.getClientRects()].filter(rect => rect.width > 1).map(rect => Math.round(rect.top))).size > 1 && !element.closest('code, .islet-path')) found.add(`拆词 ${name(element)}`);
    }
    if (texts.length === 1 && element.closest('button, .nfc-status-badge, .nfc-settings-status, h1, h2')) {
      const range = document.createRange(); texts.forEach(node => range.selectNode(node));
      const tops = [...range.getClientRects()].filter(rect => rect.width > 1).map(rect => rect.top);
      if (tops.length && Math.max(...tops) - Math.min(...tops) > 8 && !element.closest('.islet-halt')) found.add(`换行 ${name(element)}`);
    }
  }
  return [...found];
});

const tests = {};
for (const [language, words] of [['zh', '中文'], ['en', '英文']]) for (const [width, size] of [[1280, '宽'], [820, '窄']]) tests[`${words}，${size}窗口`] = async () => {
  await visit('newtab'); await patch({ uiLanguage: language, theme: 'light' });
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: width === 1280 ? 710 : 670, deviceScaleFactor: 1, mobile: false });
  const wrong = [];
  for (const [name, address] of Object.entries(PAGES)) {
    await visit(address); await until(() => page.evaluate(language => document.documentElement.lang.startsWith(language), language), '语言');
    if (name === 'chat') await show('从 0 开始计算'); else await pause(120);
    for (const problem of await inspect()) wrong.push(`${name}：${problem}`);
    if (language === 'en' && name !== 'chat') {
      const left = await page.evaluate(() => { const walker = document.createTreeWalker(document.getElementById('root'), 4), found = []; while (walker.nextNode()) if (/[\u4e00-\u9fff]/.test(walker.currentNode.data) && !walker.currentNode.parentElement.closest('.islet-recent, option')) found.push(walker.currentNode.data.slice(0, 30)); return found; });
      for (const item of left) wrong.push(`${name}：还是中文 “${item}”`);
    }
  }
  if (SHOTS) for (const theme of ['light', 'dark']) {
    await patch({ theme });
    for (const [name, address] of Object.entries(PAGES)) await capture(address, `${SHOTS}/${language}-${width}-${theme}-${name}.png`, name === 'chat' ? () => show('从 0 开始计算') : undefined);
  }
  must(!wrong.length, `\n  ${[...new Set(wrong)].join('\n  ')}`);
};
await runAll(tests);
