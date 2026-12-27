// 真实 xterm 与项目隔离后台。拖动时读取的预览、放手后的终端和收到的 resize 需要一致。
const viewport = (width, height = 710, deviceScaleFactor = 1) => page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
const screenshot = async name => { if ('{{SHOTS}}') await page.screenshot({ path: '{{SHOTS}}/' + name + '.png' }); };
const dimensions = () => page.evaluate(() => {
  const term = window.isletTerminal;
  const picker = document.querySelector('.islet-dimension');
  return { cols: term?.cols, rows: term?.rows, text: picker?.textContent, sends: window.sizes,
    width: document.querySelector('#islet-console')?.clientWidth, focus: document.activeElement.className };
});
const fitted = async cols => {
  try {
    await until(async () => { const d = await dimensions(); return (!cols || cols === d.cols) && d.text === `${d.cols} 列 × ${d.rows} 行`; }, '终端行列一致', 3500);
  } catch (error) { throw new Error(error.message + JSON.stringify(await dimensions())); }
};
const openConsole = async () => {
  await visit('claude/' + CHATS.page); await show('从 0 开始计算'); await fitted();
  must((await page.snapshot()).includes('选择终端列数'), '会话没有列宽菜单');
};
const menu = async () => {
  await page.click('button[aria-label="选择终端列数"]'); await see('恢复默认布局'); await page.snapshot();
};
const chooseCols = async cols => {
  await menu(); await page.click(`loc=role:button[name="${cols} 列"]`); await fitted(cols);
};
const grip = async side => page.evaluate(side => {
  const el = document.querySelector('.islet-divider.' + side), box = el.getBoundingClientRect();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  return { x, y, hit: el.contains(document.elementFromPoint(x, y)), locked: !!el.dataset.locked };
}, side);
const panels = () => page.evaluate(() => ['#islet-sessions', '#islet-details'].map(id => document.querySelector(id)?.clientWidth ?? 0));
const resetWidths = async () => {
  await menu(); await page.click('loc=role:button[name="恢复默认布局"]'); await gone('恢复默认布局');
};
await runAll({
  '三种预设匹配真实网格，键盘调整，菜单关闭后可接着输入': async () => {
    await viewport(1360); await openConsole();
    const start = (await dimensions()).cols;
    for (const n of [80, 120, 100]) await chooseCols(n);
    must((await dimensions()).focus.includes('xterm-helper'), '选择后未回到终端');
    await page.focus('.islet-divider.right'); await page.keyboard.press('ArrowLeft'); await fitted(99);
    await page.keyboard.press('Shift+ArrowRight'); await fitted(109);
    await page.keyboard.press('Enter'); await fitted(start);
    await menu(); await page.waitForFunction(() => !document.querySelector('.islet-widths').getAnimations().length);
    await screenshot('columns-menu'); await page.keyboard.press('Escape'); await gone('恢复默认布局');
    must((await screen()).includes('Claude Code'), '切换列宽清空终端');
  },
  '拖动只更新读数，松手只传一次尺寸，双击恢复，取消拖动不影响输入': async () => {
    await viewport(1360); await openConsole(); await focus();
    await page.evaluate(() => {
      const send = WebSocket.prototype.send;
      window.sizes = [];
      WebSocket.prototype.send = function(bytes) {
        if (bytes instanceof Uint8Array) {
          const message = JSON.parse(new TextDecoder().decode(bytes.subarray(4)));
          if (message.type === 'resize') window.sizes.push(message.cols);
        }
        return send.call(this, bytes);
      };
    });
    const start = (await dimensions()).cols;
    const {x,y,hit} = await grip('right'); must(hit, '手柄被终端遮挡');
    const target = await page.evaluate(() => {
      const screen = document.querySelector('.xterm-screen');
      const center = document.querySelector('#islet-console');
      return center.getBoundingClientRect().left + Math.round(screen.offsetWidth / window.isletTerminal.cols * 100.5 + 56);
    });
    await page.mouse.move(x, y, {label:'定位终端右侧分隔线'});
    await page.mouse.down({label:'按住终端分隔线'});
    try {
      for (const px of [target - 24,target - 7,target + 12]) await page.mouse.move(px, y, {label:'预览百列吸附'});
      await until(async () => (await dimensions()).text?.startsWith('100 列') && (await grip('right')).locked, '吸附到 100 列');
      await page.mouse.move(target + 18, y, {label:'拉出吸附范围'});
      await until(async () => !(await grip('right')).locked, '离开吸附点');
      await page.mouse.move(target, y, {label:'回到一百列'});
      await until(async () => (await grip('right')).locked, '再次吸附');
      await page.waitForFunction(() => !document.querySelector('.islet-divider.right').getAnimations({subtree:true}).length);
      must(!(await dimensions()).sends.length, '拖动过程中重复发送终端尺寸');
      await screenshot('columns-drag');
    } finally { await page.mouse.up({label:'确定拖动后尺寸'}); }
    await fitted(100);
    const final = await dimensions();
    must(final.sends.join() === (start === 100 ? '' : '100') && final.focus.includes('xterm-helper'), JSON.stringify(final));
    await page.dblclick('.islet-divider.right'); await fitted(start);
    await page.mouse.move(x, y, {label:'再次定位分隔线'}); await page.mouse.down({label:'尝试调整会话宽度'});
    try {
      await page.mouse.move(x - 50, y, {label:'拖到其他列宽'}); await page.keyboard.press('Escape');
    } finally { await page.mouse.up({label:'松开分隔线'}); }
    await fitted(start);
    must((await dimensions()).focus.includes('xterm-helper'), '取消拖动丢失输入焦点');
  },
  '高分屏和窄窗显示实际可用列数，左右栏切换正常': async () => {
    await viewport(1360, 740, 2); await openConsole();
    await chooseCols(100);
    await viewport(815,575,2); await page.snapshot(); await chooseCols(80);
    must(await page.evaluate(() => document.querySelector('#islet-sessions') && !document.querySelector('#islet-details') && document.documentElement.scrollWidth <= innerWidth), '窄窗布局错误');
    await menu(); must(await disabled('120 列'), '没有禁用过大列宽');
    await page.keyboard.press('Escape'); await page.snapshot(); await click('button', '会话详情'); await see('设备信息');
    await click('button', '显示会话列表'); await gone('设备信息'); await fitted();
    await click('button', '返回首页'); await see('GitHub');
    must(await place() === 'newtab', '字标返回首页失败');
  },
  '等待终端超过 180 毫秒才显示占位，真实帧到达马上让位': async () => {
    await viewport(1300); await visit('newtab'); await see('更多会话'); await page.snapshot();
    // 已运行的会话直接附着。只在开发页面暂缓 attach，放行后仍走本地会话通道。
    await page.evaluate(() => {
      const api = window.isletBrowser, open = api.openPipe;
      api.openPipe = events => {
        const pipe = open(events);
        return { ...pipe, send: bytes => {
          const req = JSON.parse(new TextDecoder().decode(bytes.subarray(4)));
          if (req.op !== 'attach') return pipe.send(bytes);
          window.release = () => pipe.send(bytes);
        } };
      };
      document.querySelector('.islet-recent button').click();
    });
    await page.waitForFunction(() => !!window.release && !!document.querySelector('.islet-mist[data-visible]'), undefined, {timeout:4000});
    must(await page.evaluate(() => getComputedStyle(document.querySelector('.islet-mist')).pointerEvents === 'none'), '占位挡住输入');
    await screenshot('columns-loading');
    await page.evaluate(() => window.release());
    await page.waitForFunction(() => !!document.querySelector('[data-phase=live]') && !document.querySelector('.islet-mist[data-visible]'));
    await fitted();
  },
  '审批中取消拖动不向终端发送 Esc，也不会确认命令': async () => {
    await viewport(1360); await openConsole();
    await say('RUN:echo should-not-run > columns-approval:END'); await state('等你确认');
    await page.snapshot(); await focus();
    const {x,y} = await grip('left');
    await page.mouse.move(x, y, { label: '定位左侧分隔线' }); await page.mouse.down({label:'按住左侧分隔线'});
    try {
      await page.mouse.move(x + 54, y, {label:'预览左侧宽度'}); await page.keyboard.press('Escape');
    } finally { await page.mouse.up({label:'松开分隔线'}); }
    await fitted(); await chooseCols(100); await state('等你确认');
    must(!existsSync(at('MyProject/my-blog/columns-approval')), '审批命令已执行');
  },
  '手动宽度跨会话保留，取消、临时收起和窗口收窄不会覆盖': async () => {
    await viewport(1360); await openConsole(); await resetWidths();
    const initial = await panels();
    await page.focus('.islet-divider.left'); await page.keyboard.press('Shift+ArrowRight');
    await until(async () => (await panels())[0] > initial[0], '键盘加宽左栏');
    await fitted();
    const right = await grip('right');
    await page.mouse.move(right.x, right.y, { label: '定位右侧分隔线' });
    await page.mouse.down({ label: '按住右侧分隔线' });
    try { await page.mouse.move(right.x - 44, right.y, { label: '加宽会话详情' }); }
    finally { await page.mouse.up({ label: '保存拖动结果' }); }
    const wanted = await panels();
    must(wanted[1] > initial[1], '没有调整右侧宽度');
    const same = async () => (await panels()).join() === wanted.join();
    const left = await grip('left');
    await page.mouse.move(left.x, left.y, { label: '定位左侧分隔线' });
    await page.mouse.down({ label: '按住左侧分隔线' });
    try {
      await page.mouse.move(left.x - 64, left.y, { label: '预览缩小左栏' });
      await page.keyboard.press('Escape');
    } finally { await page.mouse.up({ label: '松开左侧分隔线' }); }
    await until(same, '取消后恢复');
    await visit('claude/' + CHATS.vite); await show('构建通过'); await page.snapshot();
    await until(same, '另一会话读取偏好');
    await click('button', '收起会话详情'); await gone('设备信息');
    await click('button', '会话详情'); await until(same, '重新展开');
    await viewport(740); await until(async () => (await panels())[1] === 0, '窄窗暂时收起详情');
    await viewport(1360); await until(same, '窗口放宽后恢复原值');
    await page.dblclick('.islet-divider.left'); await openConsole();
    must((await panels()).join() === initial.join(), '双击未清除分栏记忆');
  },
  '预设在不同宽度下按真实列数恢复，存储损坏时回退默认值': async () => {
    await viewport(1360); await openConsole(); await chooseCols(100);
    await viewport(1490); await fitted(100);
    await viewport(815); await until(async () => !(await panels())[1], '收起');
    await openConsole(); must((await dimensions()).width >= 400, '窄窗被挤压');
    await viewport(1360); await fitted(100);
    const saved = await panels();
    await page.evaluate(() => localStorage.setItem('islet.ui.columns.v1', '{"widths":[-1,"900"],"cols":0}'));
    await openConsole();
    const actual = await panels();
    must(actual.join() !== saved.join() && actual[0] === 245 && actual[1] === 279, '损坏的宽度未回退');
    await resetWidths();
  },
});
