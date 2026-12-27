// 仅在预览站点检查设置、焦点和排版。主进程投递见 tests/browser/reminders.mjs。
const reminderOpen = async chat => {
  await visit('claude/' + CHATS[chat]);
  await show(chat === 'vite' ? '构建通过' : '从 0 开始计算');
  must((await page.snapshot()).includes('本会话提醒'), '没有铃铛');
  await click('.islet-bell');
  await see('仅在后台提醒，隐藏项目名和命令。');
  await page.snapshot();
};
const chosenReminder = () => page.evaluate(() => document.querySelector('.islet-reminders [aria-checked=true] span')?.firstChild.textContent);
const sameReminder = async label => until(async () => await chosenReminder() === label, `选中“${label}”`);
await runAll({
  '本会话提醒按聊天编号保留，方向键切换，Esc 回到铃铛': async () => {
    await reminderOpen('vite');
    await sameReminder('需要我处理时');
    must(await page.evaluate(() => getComputedStyle(document.querySelector('.islet-reminders [aria-checked=true] svg:last-child')).visibility === 'visible'), '没有显示勾选状态');
    await page.keyboard.press('ArrowDown'); await sameReminder('完成时也提醒');
    await page.keyboard.press('ArrowDown'); await sameReminder('静音');
    await page.keyboard.press('Escape'); await gone('需要我处理时');
    must(await page.evaluate(() => document.activeElement === document.querySelector('.islet-bell') && !document.querySelector('.islet-reminders')), 'Esc 没有关闭或焦点丢失');
    await reminderOpen('page'); await sameReminder('需要我处理时');
    await reminderOpen('vite'); await sameReminder('静音');
    await click('.islet-reminders [role=radio]:nth-child(2)'); await sameReminder('完成时也提醒');
    await page.click('button[aria-label="会话详情"]'); await gone('需要处理或本轮完成时提醒');
  },
  '窄窗口下提醒菜单不被终端裁切': async () => {
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 815, height: 575, deviceScaleFactor: 1, mobile: false });
    await reminderOpen('page');
    await page.waitForFunction(() => !document.querySelector('.islet-reminders')?.getAnimations().length);
    const ok = await page.evaluate(() => {
      const pop = document.querySelector('.islet-reminders');
      const rect = pop.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
        [...pop.querySelectorAll('[role=radio]')].every(button => {
          const box = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
        });
    });
    must(ok, '提醒超出窗口或被终端遮挡');
    if ('{{SHOTS}}') console.log('截图',await page.screenshot({path:'{{SHOTS}}/notify.png'}));
    await page.click('loc=role:radio[name*="静音"]'); await sameReminder('静音');
    await page.click('button[aria-label="关闭提醒设置"]'); await gone('需要我处理时');
  },
});
