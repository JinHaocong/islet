// 只向临时样例项目写文件。用首帧观察器记录瞬态，后台页或并行执行时也不依赖截图时机。
const blog = at('MyProject/my-blog'), shop = at('MyProject/shop-web');
for (const name of ['api/posts.ts', 'pages/Posts.tsx', 'tests/posts.test.ts', 'ui/一个很长的组件目录/文章内容预览与评论区.module.css']) {
  mkdirSync(`${blog}/src/${name.slice(0, name.lastIndexOf('/'))}`, { recursive: true });
  writeFileSync(`${blog}/src/${name}`, 'sample');
}
const draft = '对照接口和列表页，找出第二页重复显示文章的原因。';
const openFiles = async () => {
  await click('button', '引用项目文件'); await see('Posts.tsx'); await page.snapshot();
};
const start = async (width = 1280, height = 710, reduced = false) => {
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
  await visit('newtab/claude'); await see('最近的会话'); await page.snapshot();
  await choose('项目', blog); await page.fill('.islet-compose textarea', draft); await openFiles();
};
const watchFlight = action => page.evaluate(({ action, shop }) => {
  window.flight = null;
  const observer = new MutationObserver(() => {
    const chips = [...document.querySelectorAll('.islet-ref-tray [data-arrival]')];
    if (!chips.length) return;
    observer.disconnect();
    const nodes = document.querySelectorAll('.islet-ref-flight'), badge = nodes[0];
    const motion = badge?.getAnimations()[0];
    const chip = chips[0].getBoundingClientRect();
    const last = chips.filter(el => Math.abs(el.getBoundingClientRect().top - chip.top) < 2).at(-1).getBoundingClientRect();
    window.flight = {
      count: nodes.length, text: badge?.textContent, duration: motion?.effect.getTiming().duration,
      decoration: badge?.ariaHidden === 'true' && getComputedStyle(badge).pointerEvents === 'none',
      focused: document.activeElement.matches('.islet-compose textarea'),
      mode: chips.map(el => el.dataset.arrival), names: chips.map(el => el.title),
      animations: chips.flatMap(el => el.getAnimations()).length,
      landed: badge && Math.abs(parseFloat(badge.style.left) - (chip.left + last.right) / 2) < 1 &&
        Math.abs(parseFloat(badge.style.top) - (chip.top + chip.bottom) / 2) < 1,
    };
    if (action === 'capture' && motion) {
      for (const anim of [motion, ...chips.flatMap(el => el.getAnimations())]) { anim.pause(); anim.currentTime = 112; }
    } else if (action === 'remove') chips[0].querySelector('.islet-ref-remove').click();
    else if (action === 'browse') document.querySelector('.islet-ref-open').click();
    else if (action === 'web') document.querySelector('.islet-modes button').click();
    else if (action === 'switch') {
      const select = document.querySelector('select[aria-label="项目"]');
      select.value = shop; select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  observer.observe(document.body, { subtree: true, childList: true });
}, { action, shop });
const done = async () => {
  await until(() => page.evaluate(() => !document.querySelector('.islet-ref-flight,.islet-ref-tray [data-arrival]')), '装饰和高亮清理');
};
const confirmFiles = async (action = '', keyboard = true) => {
  await watchFlight(action);
  if (keyboard) await page.keyboard.press('Enter'); else await click('.islet-ref-insert');
  await until(() => page.evaluate(() => !!window.flight), '插入时的落点');
  return page.evaluate(() => window.flight);
};
const refs = () => page.evaluate(() => Array.from(document.querySelectorAll('.islet-ref-tray .islet-ref-chip'), el => el.title));
const shot = async name => { if ('{{SHOTS}}') await page.screenshot({ path: '{{SHOTS}}/' + name + '.png' }); };
const selectPair = async () => {
  await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space');
  await see('插入 2 项'); await page.snapshot();
};
await runAll({
  '键盘连续选中两个文件，只飞一个数量图标，回车后立即继续输入': async () => {
    await start(); await selectPair();
    const f = await confirmFiles('{{SHOTS}}' ? 'capture' : '');
    must(f.count === 1 && f.text === '+2' && f.duration === 240 && f.focused && f.decoration && f.landed, JSON.stringify(f));
    await page.keyboard.insertText('保留现有接口。');
    await shot('flight'); await done();
    must(await page.evaluate(() => document.querySelector('textarea').value) === draft + '保留现有接口。', '输入被吞掉');
    must((await refs()).join() === 'src/api/posts.ts,src/pages/Posts.tsx' && await place() === 'newtab/claude', '引用有误或误提交');
    await shot('flight-landed');
  },
  '单项从候选行插入，立即移除或重开只保留这一次的引用': async () => {
    await start(); const f = await confirmFiles('remove', false); await done();
    must(f.count === 1 && !f.text && f.focused && !(await refs()).length, '单项数量或立即移除有误');
    await page.snapshot(); await openFiles(); await confirmFiles('browse'); await see('已引用'); await page.snapshot(); await done();
    const next = await confirmFiles();
    must(next.names.join() === 'src/pages/Posts.tsx' && next.count === 1 && (await refs()).length === 2, '旧引用重复收拢');
    await done();
  },
  '收拢时切到网页、再切回，原引用仍在且没有重播': async () => {
    await start(); await confirmFiles('web'); await see('文字来自 Claude 草稿'); await page.snapshot(); await done();
    await click('.islet-modes button', 'Claude'); await see('posts.ts');
    must((await refs()).length === 1 && !await page.evaluate(() => !!document.querySelector('.islet-ref-flight,.islet-ref-tray [data-arrival]')), '切回页面后引用丢失或重播');
  },
  '收拢时换项目不会留下引用或装饰': async () => {
    await start(); await selectPair(); await confirmFiles('switch'); await see('已切换项目'); await done();
    must(!(await refs()).length && await page.evaluate(() => document.querySelector('textarea').value) === draft, '项目切换后仍有旧引用或文字丢失');
  },
  '窄窗换行仍落在第一行，减少动态只高亮新标签': async () => {
    for (const reduced of [false, true]) {
      await start(430, 466, reduced);
      for (let i = 0; i < 4; ++i) { await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown'); }
      await see('插入 4 项'); await page.snapshot(); const f = await confirmFiles('', false);
      must(f.names.length === 4 && f.focused, '引用数量或焦点错误');
      if (reduced) {
        must(!f.count && !f.animations && f.mode.every(m => m === 'highlight'), '减少动态仍有位移或缺少高亮 ' + JSON.stringify(f));
        await shot('flight-reduced');
      } else must(f.landed && f.count === 1 && f.text === '+4', '换行落点错误 ' + JSON.stringify(f));
      await done();
      must(await page.evaluate(() => {
        const list = document.querySelector('.islet-ref-tray'), rect = list.getBoundingClientRect();
        return rect.width >= list.scrollWidth - 1 && rect.right <= innerWidth && list.firstElementChild.offsetTop < list.lastElementChild.offsetTop;
      }), '窄窗溢出或未覆盖换行');
    }
  },
});
